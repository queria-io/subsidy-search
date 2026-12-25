// 補助金の募集回を、法人の所在地・業種・従業員数で絞る。比較に使う値は jgrants の subsidy.conditions が
// ビルドで列にしてあり (地方は都道府県に展開、業種は産業分類の大分類コード、従業員数は上限と下限)、ここでは比較だけをする。
// 条件に合わない募集回を外し、残した募集回には条件ごとに一致 (match) か判定できない (unknown) かを付ける
import type { Where } from "static-db-builder/engine/parquet/client";

import type { Applicant } from "./company";
import type { Data, Round } from "./data";
import type { search as index } from "./sdb.generated";

export type Judgement = "match" | "unknown";

/** open: 受付中、upcoming: 受付開始前、all: 受付が終わったものも含める */
export type Status = "open" | "upcoming" | "all";

export type Query = { applicant: Applicant; status: Status; purpose: string | null; now: Date };

export type Match = {
  round: Round;
  conditions: { area: Judgement; industry: Judgement; employees: Judgement };
};

type Conditions = Where<(typeof index)["indexes"]["all_rounds"]["logical"]>;

const during: Record<Status, (now: Date) => Conditions> = {
  open: (now) => ({
    acceptance_start_at: { lte: now },
    acceptance_end_at: { gt: now, orNull: true },
  }),
  upcoming: (now) => ({ acceptance_start_at: { gt: now } }),
  all: () => ({}),
};

/** 「横浜市鶴見区」から「横」「横浜」…「横浜市鶴見区」を作る */
const prefixes = (name: string) =>
  Array.from({ length: name.length }, (_, i) => name.slice(0, i + 1));

/**
 * 法人の値が分かる条件だけで絞る。補助金の側が未記入 (NULL) の条件は、外す理由にしない (orNull)。
 * 政令市の補助金は区の法人にも当てはまるので、市区町村名は前方一致で比べる (「横浜市」と「横浜市鶴見区」)
 */
const eligible = (a: Applicant): Conditions => ({
  ...(a.prefecture_code !== null && {
    prefecture_codes: { has: a.prefecture_code, orNull: true },
  }),
  // 市区町村名だけでは、同じ名前の別の都道府県の市区町村と区別できない
  ...(a.prefecture_code !== null &&
    a.city_name !== null && {
      municipality_name: { in: prefixes(a.city_name), orNull: true },
    }),
  ...(a.industry_code !== null && { industry_codes: { has: a.industry_code, orNull: true } }),
  ...(a.employees !== null && {
    employees_max: { gte: a.employees, orNull: true },
    employees_min: { lte: a.employees, orNull: true },
  }),
});

const known = (condition: boolean): Judgement => (condition ? "match" : "unknown");

/** eligible で残った募集回の、条件ごとの判定。従業員数の上限・下限が無い募集回は、従業員数が分かれば一致にする */
const judge = (round: Round, a: Applicant): Match["conditions"] => ({
  area: known(
    a.prefecture_code !== null &&
      round.prefecture_codes !== null &&
      (round.municipality_name === null || a.city_name !== null),
  ),
  industry: known(a.industry_code !== null && round.industry_codes !== null),
  employees: known(a.employees !== null),
});

/** 受付終了の近い順。終了日時の無いものは最後 */
export const search = async ({ db }: Data, q: Query): Promise<Match[]> => {
  const { query } = q.status === "all" ? db.all_rounds : db.current_rounds;
  const rounds = await query({
    where: {
      ...during[q.status](q.now),
      ...eligible(q.applicant),
      ...(q.purpose !== null && { use_purposes: { has: q.purpose } }),
    },
    orderBy: [{ acceptance_end_at: "asc" }, { round_id: "asc" }],
  });
  return rounds.map((round) => ({ round, conditions: judge(round, q.applicant) }));
};
