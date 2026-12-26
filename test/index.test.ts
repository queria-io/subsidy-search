import { env, exports } from "cloudflare:workers";
import { createExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import worker from "../src/index";

// 表は test/make-fixture.py が書いた 12 の募集回 (r01〜r12)。索引は vitest.config.ts が作る

type Body = {
  applicant: Record<string, unknown>;
  company: Record<string, unknown> | null;
  total: number;
  results: { round_id: string; title: string; conditions: Record<string, string> }[];
  source: { dataset: string; version: string; attribution: string };
  error?: { code: string };
};

const get = async (query: string) => {
  const response = await exports.default.fetch(`https://subsidies.test/v1/subsidies?${query}`);
  return { status: response.status, body: (await response.json()) as Body };
};

const ids = (body: Body) => body.results.map((r) => r.round_id).toSorted();

describe("所在地・業種・従業員数で絞る", () => {
  it("条件に合わない募集回を外し、受付中だけを返す", async () => {
    const { status, body } = await get("prefecture_code=08&city=つくば市&industry=E&employees=50");
    expect(status).toBe(200);
    // r03 東京都・r05 水戸市・r06 農業・r09 901名以上・r10 横浜市は不一致、r07・r08 は受付中でない
    expect(ids(body)).toEqual(["r01", "r02", "r04", "r11"]);
    expect(body.source).toMatchObject({ dataset: "queria/jgrants", version: "fixture" });
    expect(body.source.attribution).toContain("Jグランツ");
  });

  it("条件ごとに一致か判定できないかを返す", async () => {
    const { body } = await get("prefecture_code=08&city=つくば市&industry=E&employees=50");
    const byId = Object.fromEntries(body.results.map((r) => [r.round_id, r.conditions]));
    expect(byId.r02).toEqual({ area: "match", industry: "match", employees: "match" });
    expect(byId.r11).toEqual({ area: "unknown", industry: "unknown", employees: "match" });
  });

  it("分からない値は外す理由にしない", async () => {
    const { body } = await get("prefecture_code=08");
    // 市区町村が分からないので r04・r05 は判定できない。業種・従業員数も判定できない
    expect(ids(body)).toEqual(["r01", "r02", "r04", "r05", "r06", "r09", "r11"]);
    const r04 = body.results.find((r) => r.round_id === "r04");
    expect(r04?.conditions.area).toBe("unknown");
  });

  it("市区町村の補助金は市区町村名で比較する", async () => {
    expect(ids((await get("prefecture_code=24&city=鈴鹿市")).body)).toContain("r12");
    expect(ids((await get("prefecture_code=24&city=津市")).body)).not.toContain("r12");
  });

  it("都道府県が分からなければ、市区町村名だけでは外さない", async () => {
    const { body } = await get("city=津市");
    expect(ids(body)).toContain("r12");
    expect(body.results.find((r) => r.round_id === "r12")?.conditions.area).toBe("unknown");
  });

  it("索引のファイルは外から読めない", async () => {
    const response = await exports.default.fetch("https://subsidies.test/data/manifest.json");
    expect(response.status).toBe(404);
  });

  it("政令市の補助金は区の法人にも当てはまる", async () => {
    const { body } = await get("prefecture_code=14&city=横浜市鶴見区");
    expect(ids(body)).toContain("r10");
  });

  it("従業員数の上限を超えると外す", async () => {
    const { body } = await get("prefecture_code=08&employees=500");
    expect(ids(body)).not.toContain("r02");
    expect(ids(body)).not.toContain("r09");
  });

  it("status で受付終了・受付開始前を含める", async () => {
    expect(ids((await get("status=upcoming")).body)).toEqual(["r08"]);
    expect(ids((await get("status=all")).body)).toContain("r07");
  });

  it("利用目的で絞る", async () => {
    const { body } = await get(`purpose=${encodeURIComponent("設備整備・IT導入をしたい")}`);
    expect(ids(body)).toEqual(["r01"]);
  });

  it("limit で件数を切り、total は切る前の数", async () => {
    const { body } = await get("limit=2");
    expect(body.results).toHaveLength(2);
    expect(body.total).toBe(10);
  });
});

describe("法人番号", () => {
  it("所在地と従業員数をプロファイル API から引く", async () => {
    const { status, body } = await get("legal_entity_number=1234567890123&industry=E");
    expect(status).toBe(200);
    expect(body.company).toMatchObject({
      name: "テスト株式会社",
      employees: 50,
      industry: "製造業",
    });
    expect(body.applicant).toEqual({
      prefecture_code: "08",
      city_name: "つくば市",
      industry_code: "E",
      employees: 50,
    });
    expect(ids(body)).toEqual(["r01", "r02", "r04", "r11"]);
  });

  it("引数で渡した値を優先する", async () => {
    const { body } = await get("legal_entity_number=1234567890123&employees=1000");
    expect(body.applicant.employees).toBe(1000);
    expect(ids(body)).toContain("r09");
  });

  it("引数の都道府県が法人の所在地と違うときは、法人の市区町村名を使わない", async () => {
    const other = await get("legal_entity_number=1234567890123&prefecture_code=14");
    expect(other.body.applicant).toMatchObject({ prefecture_code: "14", city_name: null });
    // 横浜市の補助金は、市区町村が分からないので外さない
    expect(other.body.results.find((r) => r.round_id === "r10")?.conditions.area).toBe("unknown");
    const same = await get("legal_entity_number=1234567890123&prefecture_code=08");
    expect(same.body.applicant).toMatchObject({ prefecture_code: "08", city_name: "つくば市" });
  });

  it("無い法人は 404", async () => {
    const { status, body } = await get("legal_entity_number=9999999999999");
    expect(status).toBe(404);
    expect(body.error?.code).toBe("not_found");
  });

  it("プロファイル API が無いとき (セルフホスト) は法人番号を受けず 400", async () => {
    const response = await worker.fetch(
      new Request("https://subsidies.test/v1/subsidies?legal_entity_number=1234567890123"),
      { ...env, PROFILE: undefined },
      createExecutionContext(),
    );
    const body: Body = await response.json();
    expect(response.status).toBe(400);
    expect(body.error?.code).toBe("invalid_request");
  });
});

describe("入力の検査", () => {
  it("未定義のクエリパラメータがあると 400 とその名前を返す", async () => {
    const { status, body } = await get("industry=E&limt=5");
    expect(status).toBe(400);
    expect(body.error).toEqual({ code: "invalid_request", message: "Unknown parameter: limt" });
  });

  it("同じパラメータを 2 回渡すと 400 とその名前を返す", async () => {
    const { status, body } = await get("prefecture_code=08&prefecture_code=13");
    expect(status).toBe(400);
    expect(body.error).toEqual({
      code: "invalid_request",
      message: "Pass prefecture_code only once",
    });
  });

  it("認証用の key を受け付ける", async () => {
    expect((await get("key=test&limit=1")).status).toBe(200);
  });

  it("POST は JSON の内容にかかわらず 405 を返す", async () => {
    const response = await exports.default.fetch("https://subsidies.test/v1/subsidies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ limt: 5 }),
    });
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET");
  });

  it.each([
    "legal_entity_number=123",
    "prefecture_code=48",
    "industry=Z",
    "employees=-1",
    "status=closed",
    "limit=0",
    "limit=21",
  ])("%s は 400", async (query) => {
    const { status, body } = await get(query);
    expect(status).toBe(400);
    expect(body.error?.code).toBe("invalid_request");
  });
});
