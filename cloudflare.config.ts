// 補助金の検索 API の Worker。--mode で出し先を選ぶ
// - 指定なし (cf deploy・cf build は production、vitest は test): 本番 (subsidies.queria.io)
// - stg: stg (subsidies.stg.queria.io)。pnpm run deploy:stg
// - development: 手元の開発 (pnpm dev)。cf dev の既定。セルフホストと同じ設定
// - self-host: 自分の Cloudflare アカウントへのデプロイ (pnpm self-host)
// 募集回の索引は pnpm build:data で public/data/ に置き、静的アセットとして一緒に出す。Worker が ASSETS から読む
import { bindings, defineConfig } from "cf/config";

const accountId = "57c6a116efc637fc3f21d0affea15508";
const compatibilityDate = "2025-12-01";
const entrypoint = "src/index.ts";
const ASSETS = bindings.assets();
// 静的アセットはまず Worker が受ける。外からは返さない
const assets = { runWorkerFirst: true };
// 呼び出しのログ (URL に検索の条件が入る) は残さない
const observability = {
  enabled: true,
  headSamplingRate: 1,
  redactQueryString: true,
  logs: { invocationLogs: false },
};

export default defineConfig(({ mode }) => {
  switch (mode) {
    // キーの照合は queria-api-keys-stg、法人の属性は queria-profile-stg。
    // workers.dev と preview URL は出さない (入口は stg のドメインだけ)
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
          domains: ["subsidies.stg.queria.io"],
          assets,
          env: {
            ASSETS,
            PROFILE: bindings.worker({ worker: "queria-profile-stg", exportName: "Internal" }),
            KEYS: bindings.worker({ worker: "queria-api-keys-stg" }),
          },
        },
      };
    // API キーの照合 (KEYS) は置かない
    case "development":
    case "self-host":
      return {
        worker: {
          name: "subsidies",
          compatibilityDate,
          entrypoint,
          workersDev: true,
          assets,
          env: {
            ASSETS,
            // 法人番号 (legal_entity_number) は、同じアカウントにセルフホストした Queria のプロファイル API (Worker の名前は profile)
            // に問い合わせる。使うときはコメントを外す。無ければ legal_entity_number を受けず 400 を返す (src/index.ts)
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
          // subsidies.queria.io で出す。workers.dev は計測用に残す
          workersDev: true,
          previewUrls: false,
          observability,
          domains: ["subsidies.queria.io"],
          assets,
          env: {
            ASSETS,
            // 法人番号から所在地と従業員数を引く。キーはこの Worker の入口で照合するので、プロファイル API では照合しない
            PROFILE: bindings.worker({ worker: "queria-profile", exportName: "Internal" }),
            // API キーの照合と回数の上限 (src/api)。queria.io の queria-api-keys
            KEYS: bindings.worker({ worker: "queria-api-keys" }),
          },
        },
      };
    // 知らない mode (打ち間違い) で本番の Worker を出さない
    default:
      throw new Error(`Unknown mode: ${mode}`);
  }
});
