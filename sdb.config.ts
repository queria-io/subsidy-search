import { fdlSource } from "@queria-io/fdl-files/sdb";
import { describeSource, type SourcePlugin } from "static-db-builder/build";
import { query } from "static-db-builder/engine/parquet";
import { workersAssets } from "static-db-builder/host/workers-assets";
import { views } from "static-db-builder/source/views";

const fdl = fdlSource(describeSource);

const rounds = `
  select c.round_id, c.subsidy_id, s.title,
    -- 空の配列は「対象地域が書かれていない」なので、ほかの列の未記入と同じ NULL にする
    case when len(c.prefecture_codes) > 0 then c.prefecture_codes end as prefecture_codes,
    c.city_and_county as municipality_name, c.industry_codes, c.employees_max, c.employees_min,
    r.acceptance_start_at, r.acceptance_end_at,
    s.subsidy_rate, s.subsidy_max_limit, coalesce(s.use_purposes, []) as use_purposes,
    s.source_url as portal_url
  from conditions c join rounds r using (round_id) join subsidies s on s.subsidy_id = c.subsidy_id`;

/** 募集回ごとに、対象の条件・受付期間・補助金の名前を 1 行にまとめる */
export const withRounds = (source: SourcePlugin) =>
  views(source, {
    all_rounds: rounds,
    // 索引を作った時点で受付が終わっていない募集回。全体の 1 割に満たず、status=all 以外はこれだけを読む
    current_rounds: `from (${rounds}) where acceptance_end_at is null or acceptance_end_at >= now()`,
  });

const order = ["acceptance_end_at", "round_id"];

// 2 つの表の列の型 (src/sdb.generated.ts) は同じにしておく。受付中の募集回にたまたま未記入が無い日に作り直しても、
// 一度 nullable にした列は nullable のまま変わらない
export default {
  source: withRounds(fdl("https://data.queria.io/datasets/queria/jgrants/", { schema: "subsidy" })),
  indexes: {
    all_rounds: { query: query({ order }) },
    current_rounds: { query: query({ order }) },
  },
  host: workersAssets({ directory: "./public/data" }),
};
