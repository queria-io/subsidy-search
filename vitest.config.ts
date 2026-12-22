import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig, type Plugin } from "vitest/config";

const FIXTURE_DIR = join(import.meta.dirname, "test/fixture");
const MODULE_ID = "virtual:fixture";

/** テストのデータ (test/fixture/ の Parquet と目録) を { 相対パス: ArrayBuffer } として import できるようにする */
const fixture: Plugin = {
  name: "fixture",
  resolveId: (id) => (id === MODULE_ID ? `\0${MODULE_ID}` : null),
  load(id) {
    if (id !== `\0${MODULE_ID}`) return null;
    const entries = readdirSync(FIXTURE_DIR, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".parquet") || f.endsWith(".json"))
      .map(
        (f) =>
          `${JSON.stringify(relative(FIXTURE_DIR, join(FIXTURE_DIR, f)))}: Uint8Array.from(atob("${readFileSync(join(FIXTURE_DIR, f)).toString("base64")}"), (c) => c.charCodeAt(0)).buffer`,
      )
      .join(",\n");
    return `export default {${entries}};`;
  },
};

/** テストのプロファイル API。test/make-fixture.py の法人だけを返す */
const PROFILE = `import { WorkerEntrypoint } from "cloudflare:workers";
const companies = {
  "1234567890123": {
    company: { legal_entity_number: "1234567890123", name: "テスト株式会社", prefecture_code: "08", city_name: "つくば市" },
    indicators: { employee_number: { value: 50 }, industry: { value: "製造業" } },
    source: { dataset: "queria/company_profile", version: "fixture", attribution: ["出典"] },
  },
};
export class Internal extends WorkerEntrypoint {
  fetch(request) {
    const n = new URL(request.url).pathname.split("/").pop();
    const body = companies[n];
    return body
      ? Response.json(body)
      : Response.json({ error: { code: "not_found", message: "" } }, { status: 404 });
  }
}
export default { fetch: () => new Response(null, { status: 404 }) };`;

export default defineConfig({
  plugins: [
    fixture,
    cloudflareTest({
      // cloudflare.config.ts を mode test で読む (本番と同じ互換日付とバインディング)
      config: true,
      // test/fixture/ (test/make-fixture.py) を R2 の fixture/ に置いて、目録から読む
      // 本番は data.queria.io を GATEWAY で読む。テストは DATA_URL を空にして R2 の DATA を読む
      miniflare: {
        r2Buckets: ["DATA"],
        serviceBindings: { GATEWAY: () => new Response(null, { status: 404 }) },
        workers: [
          // 本番は queria.io の照合の Worker。テストはすべての呼び出しを通す
          {
            name: "queria-api-keys",
            modules: true,
            script: `import { WorkerEntrypoint } from "cloudflare:workers";
export default class extends WorkerEntrypoint {
  check() { return { ok: true, tier: "free" }; }
}`,
          },
          { name: "queria-profile", modules: true, script: PROFILE },
        ],
        bindings: { DATA_URL: "", JGRANTS_SOURCE: "fixture/jgrants.json" },
      },
    }),
  ],
});
