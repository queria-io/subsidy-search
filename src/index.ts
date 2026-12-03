// 補助金の検索 API (subsidy-search.queria.io)。法人番号か、所在地・業種・従業員数から、対象になりうる補助金の募集回を返す。
// 補助金の条件は jgrants の subsidy.conditions、法人の属性はプロファイル API から引く。/v1/* は API キーを照合してから処理する
import { sourceOf } from "./attribution";
import { type Applicant, type Company, findCompany } from "./company";
import { checkKey, type KeyService } from "./keys";
import { DOCS_HTML, openapi } from "./openapi";
import type { ReadLog } from "./parquet";
import { type DataEnv, loadIndex, storeAt } from "./source";
import { loadRounds, search, type Status } from "./subsidies";

export type Env = DataEnv & {
  /** jgrants の FDL のリポジトリ (「…/」) か目録 (「….json」)。src/source.ts */
  JGRANTS_SOURCE: string;
  /** プロファイル API (entrypoint は Internal)。法人番号から所在地と従業員数を引く。無ければ corporate_number を受けない (セルフホスト・手元) */
  PROFILE?: Fetcher;
  /** API キーの照合と回数の上限 (src/keys.ts)。無ければ照合しない (セルフホスト・手元) */
  KEYS?: KeyService;
};

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const STATUSES: readonly Status[] = ["open", "upcoming", "all"];

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "Authorization, Content-Type",
};
const DOCS_CACHE = { "cache-control": "public, max-age=3600" };

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...headers } });

const error = (status: number, code: string, message: string) =>
  json({ error: { code, message } }, status);

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const invalid = (message: string): Parsed<never> => ({ ok: false, message });

const optional = (
  params: URLSearchParams,
  name: string,
  pattern: RegExp,
  message: string,
): Parsed<string | null> => {
  const value = params.get(name);
  if (value === null || value === "") return ok(null);
  return pattern.test(value) ? ok(value) : invalid(`${name} は${message}`);
};

const integer = (
  params: URLSearchParams,
  name: string,
  min: number,
  max: number,
): Parsed<number | null> => {
  const value = params.get(name);
  if (value === null || value === "") return ok(null);
  if (!/^\d+$/.test(value)) return invalid(`${name} は 0 以上の整数にしてください`);
  const n = Number(value);
  return n < min || n > max ? invalid(`${name} は ${min} から ${max} にしてください`) : ok(n);
};

/** 検査を通った値。parse の中で、エラーを先に返したあとに使う */
const valueOf = <T>(p: Parsed<T>): T | null => (p.ok ? p.value : null);

type Params = {
  corporateNumber: string | null;
  prefectureCode: string | null;
  city: string | null;
  industry: string | null;
  employees: number | null;
  purpose: string | null;
  status: Status;
  limit: number;
};

const isStatus = (s: string): s is Status => (STATUSES as readonly string[]).includes(s);

const parse = (params: URLSearchParams): Parsed<Params> => {
  const status = params.get("status") || "open";
  if (!isStatus(status)) return invalid("status は open・upcoming・all のどれかにしてください");
  const corporateNumber = optional(
    params,
    "corporate_number",
    /^\d{13}$/,
    "13 桁の数字にしてください",
  );
  const prefectureCode = optional(
    params,
    "prefecture_code",
    /^(0[1-9]|[1-3]\d|4[0-7])$/,
    "01 から 47 の 2 桁にしてください",
  );
  const industry = optional(params, "industry", /^[A-T]$/, "A から T の 1 文字にしてください");
  const employees = integer(params, "employees", 0, 10_000_000);
  const limit = integer(params, "limit", 1, MAX_LIMIT);
  for (const p of [corporateNumber, prefectureCode, industry, employees, limit]) {
    if (!p.ok) return p;
  }
  return ok({
    corporateNumber: valueOf(corporateNumber),
    prefectureCode: valueOf(prefectureCode),
    city: params.get("city") || null,
    industry: valueOf(industry),
    employees: valueOf(employees),
    purpose: params.get("purpose") || null,
    status,
    limit: valueOf(limit) ?? DEFAULT_LIMIT,
  });
};

/** 引数で渡した値を、法人番号で引いた値より優先する */
const applicantOf = (p: Params, company: Company | null): Applicant => ({
  prefecture_code: p.prefectureCode ?? company?.prefecture_code ?? null,
  city_name: p.city ?? company?.city_name ?? null,
  industry_code: p.industry,
  employees: p.employees ?? company?.employees ?? null,
});

const subsidies = async (request: Request, env: Env, log: ReadLog): Promise<Response> => {
  if (request.method !== "GET") return error(405, "method_not_allowed", "GET で呼んでください");
  const parsed = parse(new URL(request.url).searchParams);
  if (!parsed.ok) return error(400, "invalid_request", parsed.message);
  const p = parsed.value;
  if (p.corporateNumber && !env.PROFILE) {
    return error(
      400,
      "invalid_request",
      "この API は法人番号を引けません。所在地・業種・従業員数を渡してください",
    );
  }
  const company =
    p.corporateNumber && env.PROFILE ? await findCompany(env.PROFILE, p.corporateNumber) : null;
  if (p.corporateNumber && company === null) {
    return error(404, "not_found", `法人番号 ${p.corporateNumber} の法人がありません`);
  }
  const applicant = applicantOf(p, company);
  const index = await loadIndex(storeAt(env), env.JGRANTS_SOURCE, env.waitUntil);
  const matches = search(await loadRounds(index, log), {
    applicant,
    status: p.status,
    purpose: p.purpose,
    now: new Date(),
  });
  return json({
    applicant,
    company,
    total: matches.length,
    results: matches.slice(0, p.limit).map(({ round: r, conditions }) => ({
      subsidy_id: r.subsidy_id,
      round_id: r.round_id,
      title: r.title,
      subsidy_rate: r.subsidy_rate,
      subsidy_max_limit: r.subsidy_max_limit,
      acceptance_start_at: r.acceptance_start_at,
      acceptance_end_at: r.acceptance_end_at,
      municipality_name: r.municipality_name,
      use_purposes: r.use_purposes,
      portal_url: r.portal_url,
      conditions,
    })),
    source: sourceOf(index.version),
  });
};

const route = async (request: Request, env: Env, log: ReadLog): Promise<Response> => {
  const { pathname } = new URL(request.url);
  if (pathname === "/openapi.json") return json(openapi, 200, DOCS_CACHE);
  if (pathname === "/docs") {
    return new Response(DOCS_HTML, {
      headers: { "content-type": "text/html; charset=utf-8", ...DOCS_CACHE },
    });
  }
  if (pathname === "/") return Response.redirect(new URL("/docs", request.url).toString(), 302);
  if (pathname === "/v1/subsidies") return subsidies(request, env, log);
  return error(404, "not_found", "そのパスはありません");
};

export default {
  async fetch(request, rawEnv, ctx): Promise<Response> {
    const env = { ...rawEnv, waitUntil: (p: Promise<unknown>) => ctx.waitUntil(p) };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: HEADERS });
    const log: ReadLog = { reads: 0, bytes: 0 };
    const started = Date.now();
    try {
      // API キーと Origin を照合し、回数の上限を数える。データを読む前に断る
      const checked = new URL(request.url).pathname.startsWith("/v1/")
        ? await checkKey(env.KEYS, "subsidy-search", request)
        : null;
      const response =
        checked && !checked.ok
          ? json({ error: { code: checked.code, message: checked.message } }, checked.status, {
              "cache-control": "no-store",
            })
          : await route(request, env, log);
      console.log(
        JSON.stringify({
          path: new URL(request.url).pathname,
          status: response.status,
          ms: Date.now() - started,
          ...log,
        }),
      );
      return response;
    } catch (e) {
      console.error(e);
      return error(500, "internal", "サーバーで問題が起きました");
    }
  },
} satisfies ExportedHandler<Env>;
