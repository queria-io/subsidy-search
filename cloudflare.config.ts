// 補助金の検索 API の Worker。--mode で出し先を選ぶ
// - 指定なし (cf deploy・cf build は production、vitest は test): 本番 (subsidy-search.queria.io)
// - stg: stg (subsidy-search.stg.queria.io)。pnpm run deploy:stg
// - development: 手元の開発 (pnpm dev)。セルフホストと同じ設定。cf dev は Wrangler でビルドするとき mode を指定しないと本番の設定を読むので、pnpm dev が --mode development を渡す
// - self-host: 自分の Cloudflare アカウントへのデプロイ (pnpm self-host)
import { bindings, defineConfig } from "cf/config";

const accountId = "57c6a116efc637fc3f21d0affea15508";
const compatibilityDate = "2025-12-01";
const entrypoint = "src/index.ts";
const DATA_URL = bindings.text("https://data.queria.io/");
const JGRANTS_SOURCE = bindings.text("datasets/queria/jgrants/");
// データセットは data.queria.io を名前で、data-gateway へのサービスバインディングで読む。entrypoint の Internal は
// Queria の API の Worker 用の入口で、トークンなしで公開データを読める。refs/heads/main が指すバージョンを読む (src/source.ts)
const GATEWAY = bindings.worker({ worker: "queria-data-gateway", exportName: "Internal" });
// 呼び出しのログ (URL に検索の条件が入る) は残さない
const observability = { enabled: true, headSamplingRate: 1, logs: { invocationLogs: false } };

export default defineConfig(({ mode }) => {
  switch (mode) {
    // キーの照合は queria-api-keys-stg、法人の属性は queria-profile-stg。
    // データは本番と同じ data.queria.io の公開データセットを読むだけ。workers.dev と preview URL は出さない (入口は stg のドメインだけ)
    case "stg":
      return {
        accountId,
        worker: {
          name: "queria-subsidy-search-stg",
          compatibilityDate,
          entrypoint,
          workersDev: false,
          previewUrls: false,
          observability,
          domains: ["subsidy-search.stg.queria.io"],
          env: {
            DATA_URL,
            JGRANTS_SOURCE,
            GATEWAY,
            PROFILE: bindings.worker({ worker: "queria-profile-stg", exportName: "Internal" }),
            KEYS: bindings.worker({ worker: "queria-api-keys-stg" }),
          },
        },
      };
    // データセットは data.queria.io を公開の URL から HTTP の Range で読む。上限は IP ごとに 1 分 300 回のファイルの読み。
    // secret の QUERIA_TOKEN に Queria の API トークンを入れると、トークンごとに 1 分 3,000 回になる。API キーの照合 (KEYS) は置かない
    case "development":
    case "self-host":
      return {
        worker: {
          name: "subsidy-search",
          compatibilityDate,
          entrypoint,
          workersDev: true,
          env: {
            DATA_URL,
            JGRANTS_SOURCE,
            // 法人番号 (corporate_number) は、同じアカウントにセルフホストした Queria のプロファイル API (Worker の名前は profile)
            // に問い合わせる。使うときはコメントを外す。無ければ corporate_number を受けず 400 を返す (src/index.ts)
            // PROFILE: bindings.worker({ worker: "profile", exportName: "Internal" }),
          },
        },
      };
    case undefined:
    case "production":
    case "test":
      return {
        accountId,
        worker: {
          name: "queria-subsidy-search",
          compatibilityDate,
          entrypoint,
          // subsidy-search.queria.io で出す。workers.dev は計測用に残す
          workersDev: true,
          previewUrls: false,
          observability,
          domains: ["subsidy-search.queria.io"],
          env: {
            DATA_URL,
            JGRANTS_SOURCE,
            GATEWAY,
            // 法人番号から所在地と従業員数を引く。キーはこの Worker の入口で照合するので、プロファイル API では照合しない
            PROFILE: bindings.worker({ worker: "queria-profile", exportName: "Internal" }),
            // API キーの照合と回数の上限 (@queria-io/api-kit)。queria.io の queria-api-keys
            KEYS: bindings.worker({ worker: "queria-api-keys" }),
          },
        },
      };
    // 知らない mode (打ち間違い) で本番の Worker を出さない
    default:
      throw new Error(`Unknown mode: ${mode}`);
  }
});
