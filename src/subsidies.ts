// 補助金の募集回を、法人の所在地・業種・従業員数で絞る。比較に使う値は jgrants の subsidy.conditions が
// ビルドで列にしてあり (地方は都道府県に展開、業種は産業分類の大分類コード、従業員数は上限と下限)、ここでは比較だけをする。
// 条件ごとに一致 (match)・不一致 (mismatch)・判定できない (unknown) を返し、不一致の条件が 1 つでもある募集回を外す

import type { Applicant } from "./company";
import { type ReadLog, readAll } from "./parquet";
import { filesOf, type Index } from "./source";

export type Judgement = "match" | "mismatch" | "unknown";

/** 応答の条件の部分。市区町村名は municipality_name のまま返す */
type Conditions = {
  round_id: string;
  subsidy_id: string;
  prefecture_codes: string[];
  municipality_name: string | null;
  industry_codes: string[] | null;
  employees_max: number | null;
  employees_min: number | null;
};

/** subsidy.conditions の 1 行。市区町村名の列は city_and_county (jgrants の公開名の変更から) */
type ConditionRow = Omit<Conditions, "municipality_name"> & {
  city_and_county: string | null;
};

type RoundRow = {
  round_id: string;
  acceptance_start_at: unknown;
  acceptance_end_at: unknown;
};

type SubsidyRow = {
  subsidy_id: string;
  title: string;
  subsidy_rate: string | null;
  subsidy_max_limit: number | bigint | null;
  use_purposes: string[] | null;
  /** Jグランツのページ。応答では portal_url として返す */
  source_url: string;
};

/** 1 募集回。conditions に rounds の受付期間と subsidies の名前などを付けたもの */
export type Round = Conditions & {
  acceptance_start_at: string | null;
  acceptance_end_at: string | null;
  title: string;
  subsidy_rate: string | null;
  subsidy_max_limit: number | null;
  use_purposes: string[];
  portal_url: string;
};

/** Parquet の日時 (Date か、エポックからのマイクロ秒) を ISO 8601 の文字列にする */
const isoOrNull = (v: unknown): string | null => {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "bigint") return new Date(Number(v / 1000n)).toISOString();
  if (typeof v === "string") return v;
  return null;
};

const readTable = async <T>(index: Index, table: string, columns: string[], log: ReadLog) =>
  (await Promise.all(filesOf(index, table).map((f) => readAll<T>(index, f, log, columns)))).flat();

/** 3 つのテーブルを読んで募集回の一覧にする。全部で数千行なので、バージョンごとに isolate の中で覚えておく */
const load = async (index: Index, log: ReadLog): Promise<Round[]> => {
  const [conditions, rounds, subsidies] = await Promise.all([
    readTable<ConditionRow>(
      index,
      "subsidy.conditions",
      [
        "round_id",
        "subsidy_id",
        "prefecture_codes",
        "city_and_county",
        "industry_codes",
        "employees_max",
        "employees_min",
      ],
      log,
    ),
    readTable<RoundRow>(
      index,
      "subsidy.rounds",
      ["round_id", "acceptance_start_at", "acceptance_end_at"],
      log,
    ),
    readTable<SubsidyRow>(
      index,
      "subsidy.subsidies",
      ["subsidy_id", "title", "subsidy_rate", "subsidy_max_limit", "use_purposes", "source_url"],
      log,
    ),
  ]);
  const roundById = new Map(rounds.map((r) => [r.round_id, r]));
  const subsidyById = new Map(subsidies.map((s) => [s.subsidy_id, s]));
  return conditions.flatMap((c) => {
    const r = roundById.get(c.round_id);
    const s = subsidyById.get(c.subsidy_id);
    if (!r || !s) return [];
    return [
      {
        // hyparquet は NULL を undefined で返すことがあるので null にそろえる
        round_id: c.round_id,
        subsidy_id: c.subsidy_id,
        prefecture_codes: c.prefecture_codes ?? [],
        municipality_name: c.city_and_county ?? null,
        industry_codes: c.industry_codes ?? null,
        employees_max: c.employees_max ?? null,
        employees_min: c.employees_min ?? null,
        acceptance_start_at: isoOrNull(r.acceptance_start_at),
        acceptance_end_at: isoOrNull(r.acceptance_end_at),
        title: s.title,
        subsidy_rate: s.subsidy_rate ?? null,
        subsidy_max_limit: s.subsidy_max_limit == null ? null : Number(s.subsidy_max_limit),
        use_purposes: s.use_purposes ?? [],
        portal_url: s.source_url,
      },
    ];
  });
};

const loaded = new Map<string, Promise<Round[]>>();

export const loadRounds = (index: Index, log: ReadLog): Promise<Round[]> => {
  let found = loaded.get(index.version);
  if (!found) {
    const read = load(index, log);
    read.catch(() => loaded.delete(index.version));
    // 古いバージョンの一覧は捨てる
    loaded.clear();
    loaded.set(index.version, read);
    found = read;
  }
  return found;
};

/**
 * 対象地域。都道府県が配列に無ければ不一致。市区町村の補助金 (タイトルの【】に市区町村名がある) は市区町村名も比較する。
 * 政令市の補助金は区の法人にも当てはまるので、法人の市区町村名がその名前で始まれば一致にする (「横浜市」と「横浜市鶴見区」)。
 * 補助金の市区町村名は、データセットが空白と先頭の都道府県名を除いている
 */
export const judgeArea = (round: Round, applicant: Applicant): Judgement => {
  if (applicant.prefecture_code === null || round.prefecture_codes.length === 0) return "unknown";
  if (!round.prefecture_codes.includes(applicant.prefecture_code)) return "mismatch";
  if (round.municipality_name === null) return "match";
  if (applicant.city_name === null) return "unknown";
  return applicant.city_name.startsWith(round.municipality_name) ? "match" : "mismatch";
};

export const judgeIndustry = (round: Round, applicant: Applicant): Judgement => {
  if (applicant.industry_code === null || round.industry_codes === null) return "unknown";
  return round.industry_codes.includes(applicant.industry_code) ? "match" : "mismatch";
};

/** 上限・下限が無い募集回 (制約なしか未記入) は、従業員数が分かれば一致にする */
export const judgeEmployees = (round: Round, applicant: Applicant): Judgement => {
  const n = applicant.employees;
  if (n === null) return "unknown";
  if (round.employees_max !== null && n > round.employees_max) return "mismatch";
  if (round.employees_min !== null && n < round.employees_min) return "mismatch";
  return "match";
};

/** open: 受付中、upcoming: 受付開始前、all: 受付が終わったものも含める */
export type Status = "open" | "upcoming" | "all";

const inStatus = (round: Round, status: Status, now: string): boolean => {
  const start = round.acceptance_start_at;
  const end = round.acceptance_end_at;
  if (status === "all") return true;
  if (status === "upcoming") return start !== null && now < start;
  return start !== null && start <= now && (end === null || now < end);
};

export type Query = { applicant: Applicant; status: Status; purpose: string | null; now: Date };

export type Match = {
  round: Round;
  conditions: { area: Judgement; industry: Judgement; employees: Judgement };
};

/** 受付終了の近い順。終了日時の無いものは最後 */
const byEnd = (a: Match, b: Match) =>
  (a.round.acceptance_end_at ?? "￿").localeCompare(b.round.acceptance_end_at ?? "￿") ||
  a.round.round_id.localeCompare(b.round.round_id);

export const search = (rounds: readonly Round[], q: Query): Match[] => {
  const now = q.now.toISOString();
  return rounds
    .filter((r) => inStatus(r, q.status, now))
    .filter((r) => q.purpose === null || r.use_purposes.includes(q.purpose))
    .map((round) => ({
      round,
      conditions: {
        area: judgeArea(round, q.applicant),
        industry: judgeIndustry(round, q.applicant),
        employees: judgeEmployees(round, q.applicant),
      },
    }))
    .filter((m) => !Object.values(m.conditions).includes("mismatch"))
    .toSorted(byEnd);
};
