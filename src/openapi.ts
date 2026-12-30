// 仕様書 (/openapi.json) と、それを人が読める形で出すページ (/docs)。応答の形を変えたら、ここも同じ PR で直す
// (test/openapi.test.ts が、経路と仕様書のパスがそろっていることを確認する)

/** API のバージョン。1.0.0 より前は互換性を約束しない */
export const API_VERSION = "0.1.0";

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const nullable = (type: string, description?: string) => ({
  type: [type, "null"],
  ...(description ? { description } : {}),
});
const json = (schema: object, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const error = (description: string) => json(ref("Error"), description);
const object = (properties: Record<string, object>, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
});
const query = (name: string, description: string, schema: object) => ({
  name,
  in: "query",
  required: false,
  description,
  schema,
});

const JUDGEMENT = {
  type: "string",
  enum: ["match", "unknown"],
  description:
    "match: 条件に一致する。unknown: 判定できない (法人の値か補助金の条件が分からない)。不一致の補助金は結果に含めない",
};

const SOURCE = object({
  dataset: { type: "string", description: "読んだデータセット (所有者/名前)" },
  version: { type: "string", description: "読んだデータセットのバージョン" },
  attribution: { type: "string", description: "出典の表示。結果を公開するときは一緒に表示する" },
});

export const openapi = {
  openapi: "3.1.0",
  info: {
    title: "Queria Subsidy Search API",
    version: API_VERSION,
    description:
      "法人番号か、所在地・業種・従業員数を渡すと、対象になりうる補助金の募集回を返します。データは Jグランツ（デジタル庁）に載っている補助金です。条件ごとに一致 (match) か判定できない (unknown) かを返し、条件に合わない補助金は返しません。法人番号を渡すと、所在地と従業員数を法人番号のデータから引きます。業種は法人番号から引けないので industry で渡してください。結果は申請できることを保証しません。申請の前に portal_url のページで公募要領を確認してください。API キーを Authorization: Bearer で渡してください (key のクエリは Origin を登録したブラウザ用のキーだけ)。キーは queria.io の設定 (https://queria.io/settings/developer-keys) でログインして発行します。無料のキーで結果を公開するときは source.attribution を一緒に表示してください。",
  },
  servers: [{ url: "https://subsidies.queria.io" }],
  paths: {
    "/v1/subsidies": {
      get: {
        summary: "対象になりうる補助金",
        parameters: [
          query(
            "legal_entity_number",
            "法人番号 (13 桁)。所在地と従業員数を法人番号のデータから引く。ほかの引数を渡したときは、そちらを優先する",
            { type: "string", pattern: "^\\d{13}$" },
          ),
          query("prefecture_code", "所在地の都道府県コード (JIS X 0401 の 2 桁、01〜47)", {
            type: "string",
            pattern: "^(0[1-9]|[1-3]\\d|4[0-7])$",
          }),
          query(
            "city",
            "所在地の市区町村名。都道府県名を含めない (つくば市、横浜市鶴見区 など)。市区町村の補助金の判定に使う",
            { type: "string" },
          ),
          query("industry", "業種。日本標準産業分類の大分類コード (A〜T、製造業は E)", {
            type: "string",
            pattern: "^[A-T]$",
          }),
          query("employees", "従業員数", { type: "integer", minimum: 0 }),
          query("purpose", "利用目的 (設備整備・IT導入をしたい など、Jグランツの区分の名前)", {
            type: "string",
          }),
          query(
            "status",
            "open: 受付中 (既定)、upcoming: 受付開始前、all: 受付が終わったものも含める",
            { type: "string", enum: ["open", "upcoming", "all"], default: "open" },
          ),
          query("limit", "返す件数", { type: "integer", minimum: 1, maximum: 20, default: 10 }),
        ],
        responses: {
          200: json(ref("SubsidySearch"), "比較した法人の値と、受付終了の近い順の募集回"),
          400: error(
            "未定義のクエリパラメータ、同じパラメータの繰り返し、または不正な値 (code: invalid_request)。message に該当する項目名を返します",
          ),
          401: error(
            "API キーが無いか正しくない (code: invalid_key) か、有効期限が切れている (code: key_expired)",
          ),
          403: error(
            "キーが止められている (code: key_suspended)、キーに登録していない Origin から呼んだ (code: origin_not_allowed)、キーでこの API を許可していない (code: api_not_allowed)",
          ),
          404: error("法人番号の法人が無い (code: not_found)"),
          429: error(
            "回数の上限を超えた (code: rate_limited)。無料のキーは 1 分に 300 回・1 日 5 万回、Pro のキーは 1 分に 3,000 回。アカウントの月間枠を使い切ったときは code: quota_exceeded。Retry-After に次に呼べるまでの秒数",
          ),
          500: error("サーバーの問題 (code: internal)"),
        },
      },
    },
  },
  components: {
    schemas: {
      Error: object({
        error: object({ code: { type: "string" }, message: { type: "string" } }),
      }),
      Source: SOURCE,
      SubsidySearch: object({
        applicant: object({
          prefecture_code: nullable("string"),
          city_name: nullable("string"),
          industry_code: nullable("string"),
          employees: nullable("integer"),
        }),
        company: {
          ...object({
            legal_entity_number: { type: "string" },
            name: { type: "string" },
            prefecture_code: nullable("string"),
            city_name: nullable("string"),
            employees: nullable("integer"),
            industry: nullable(
              "string",
              "業種の名前。出典ごとに分類が違うので比較には使わず、参考に返す",
            ),
            source: ref("Source"),
          }),
          type: ["object", "null"],
          description: "legal_entity_number で引いた法人。渡さなければ null",
        },
        total: { type: "integer", description: "条件に合う募集回の数 (limit で切る前)" },
        results: {
          type: "array",
          items: object({
            subsidy_id: { type: "string" },
            round_id: { type: "string" },
            title: { type: "string" },
            subsidy_rate: nullable("string", "原典の文字のまま"),
            subsidy_max_limit: nullable("integer", "円。0 は上限なしか未記入"),
            acceptance_start_at: nullable("string"),
            acceptance_end_at: nullable("string"),
            municipality_name: nullable("string", "市区町村の補助金のときの市区町村名"),
            use_purposes: { type: "array", items: { type: "string" } },
            portal_url: { type: "string", description: "Jグランツのページ" },
            conditions: object({ area: JUDGEMENT, industry: JUDGEMENT, employees: JUDGEMENT }),
          }),
        },
        source: ref("Source"),
      }),
    },
  },
};

export const DOCS_HTML = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Queria Subsidy Search API</title>
</head>
<body>
<script id="api-reference" data-url="/openapi.json"></script>
<script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.74.0"></script>
</body>
</html>`;
