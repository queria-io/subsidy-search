// 補助金の検索 API (subsidies.queria.io)。法人番号か、所在地・業種・従業員数から、対象になりうる補助金の募集回を返す。
// 補助金の条件は jgrants の subsidy.conditions、法人の属性はプロファイル API から引く。
// エラーの形・CORS・API キーの照合 (/v1/*) は src/api/app.ts
import { type ApiBindings, apiApp, fail } from "./api/app";
import { ApiError, errorResponse } from "./api/errors";
import { rejectUnknown } from "./api/parameters";

import { sourceOf } from "./attribution";
import { type Applicant, type Company, findCompany } from "./company";
import { type DataEnv, openData } from "./data";
import { DOCS_HTML, openapi } from "./openapi";
import { search, type Status } from "./subsidies";

export type Env = DataEnv &
  ApiBindings & {
    /** プロファイル API (entrypoint は Internal)。法人番号から所在地と従業員数を引く。無ければ legal_entity_number を受けない (セルフホスト・手元) */
    PROFILE?: Fetcher;
  };

const QUERY_NAMES = openapi.paths["/v1/subsidies"].get.parameters.map((param) => param.name);
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 20;
const STATUSES: readonly Status[] = ["open", "upcoming", "all"];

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
  return pattern.test(value) ? ok(value) : invalid(`${name} ${message}`);
};

const integer = (
  params: URLSearchParams,
  name: string,
  min: number,
  max: number,
): Parsed<number | null> => {
  const value = params.get(name);
  if (value === null || value === "") return ok(null);
  if (!/^\d+$/.test(value)) return invalid(`${name} must be an integer of 0 or more`);
  const n = Number(value);
  return n < min || n > max ? invalid(`${name} must be from ${min} to ${max}`) : ok(n);
};

/** 検査を通った値。parse の中で、エラーを先に返したあとに使う */
const valueOf = <T>(p: Parsed<T>): T | null => (p.ok ? p.value : null);

type Params = {
  legalEntityNumber: string | null;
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
  rejectUnknown(params, QUERY_NAMES);
  // どの値を使うか決められないので、先頭の値で答えずに断る
  const repeated = QUERY_NAMES.find((name) => params.getAll(name).length > 1);
  if (repeated !== undefined) return invalid(`Pass ${repeated} only once`);
  const status = params.get("status") || "open";
  if (!isStatus(status)) return invalid("status must be open, upcoming or all");
  const legalEntityNumber = optional(
    params,
    "legal_entity_number",
    /^\d{13}$/,
    "must be 13 digits",
  );
  const prefectureCode = optional(
    params,
    "prefecture_code",
    /^(0[1-9]|[1-3]\d|4[0-7])$/,
    "must be two digits from 01 to 47",
  );
  const industry = optional(params, "industry", /^[A-T]$/, "must be one letter from A to T");
  const employees = integer(params, "employees", 0, 10_000_000);
  const limit = integer(params, "limit", 1, MAX_LIMIT);
  for (const p of [legalEntityNumber, prefectureCode, industry, employees, limit]) {
    if (!p.ok) return p;
  }
  return ok({
    legalEntityNumber: valueOf(legalEntityNumber),
    prefectureCode: valueOf(prefectureCode),
    city: params.get("city") || null,
    industry: valueOf(industry),
    employees: valueOf(employees),
    purpose: params.get("purpose") || null,
    status,
    limit: valueOf(limit) ?? DEFAULT_LIMIT,
  });
};

/**
 * 引数で渡した値を、法人番号で引いた値より優先する。引数の都道府県が法人の所在地と違うときは、法人の市区町村名を使わない
 * (別の都道府県の市区町村名と比べると、その都道府県の市区町村の補助金がすべて不一致になる)
 */
const applicantOf = (p: Params, company: Company | null): Applicant => {
  const prefectureCode = p.prefectureCode ?? company?.prefecture_code ?? null;
  const companyCity = company?.prefecture_code === prefectureCode ? company.city_name : null;
  return {
    prefecture_code: prefectureCode,
    city_name: p.city ?? companyCity,
    industry_code: p.industry,
    employees: p.employees ?? company?.employees ?? null,
  };
};

const app = apiApp<{ Bindings: Env }>("subsidies");

app.get("/v1/subsidies", async (c) => {
  const env = c.env;
  const parsed = parse(new URL(c.req.url).searchParams);
  if (!parsed.ok) return fail("invalid_request", parsed.message);
  const p = parsed.value;
  if (p.legalEntityNumber && !env.PROFILE) {
    return fail(
      "invalid_request",
      "This API cannot look up corporate numbers. Pass the location, industry and employees",
    );
  }
  const company =
    p.legalEntityNumber && env.PROFILE ? await findCompany(env.PROFILE, p.legalEntityNumber) : null;
  if (p.legalEntityNumber && company === null) {
    return fail("not_found", `No company has the corporate number ${p.legalEntityNumber}`);
  }
  const applicant = applicantOf(p, company);
  const started = Date.now();
  const data = await openData(env);
  const matches = await search(data, {
    applicant,
    status: p.status,
    purpose: p.purpose,
    now: new Date(),
  });
  // 時間だけを残す (問い合わせの中身は残さない)
  console.log(JSON.stringify({ path: "/v1/subsidies", ms: Date.now() - started }));
  return c.json({
    applicant,
    company,
    total: matches.length,
    results: matches.slice(0, p.limit).map(({ round: r, conditions }) => ({
      subsidy_id: r.subsidy_id,
      round_id: r.round_id,
      title: r.title,
      subsidy_rate: r.subsidy_rate,
      subsidy_max_limit: r.subsidy_max_limit === null ? null : Number(r.subsidy_max_limit),
      acceptance_start_at: r.acceptance_start_at,
      acceptance_end_at: r.acceptance_end_at,
      municipality_name: r.municipality_name,
      use_purposes: r.use_purposes,
      portal_url: r.portal_url,
      conditions,
    })),
    source: sourceOf(data.version),
  });
});

app.all("/v1/subsidies", () =>
  errorResponse(new ApiError("method_not_allowed", "Use GET", 405, { Allow: "GET" })),
);

const DOCS_CACHE = { "Cache-Control": "public, max-age=3600" };
app.get("/openapi.json", (c) => c.json(openapi, 200, DOCS_CACHE));
app.get("/docs", (c) => c.html(DOCS_HTML, 200, DOCS_CACHE));
app.get("/", (c) => c.redirect("/docs", 302));

export default app;
