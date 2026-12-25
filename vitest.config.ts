import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { buildProject, type SourcePlugin } from "static-db-builder/build";
import { parquet } from "static-db-builder/source/parquet";
import { defineConfig } from "vitest/config";

import config, { withRounds } from "./sdb.config";

const FIXTURE_DIR = join(import.meta.dirname, "test/fixture");
const OUT = mkdtempSync(join(tmpdir(), "subsidies-"));

/** テストの表 (test/make-fixture.py)。バージョンは fixture */
const fixture: SourcePlugin = {
  async snapshot(context) {
    const source = parquet(
      {
        conditions: join(FIXTURE_DIR, "conditions.parquet"),
        rounds: join(FIXTURE_DIR, "rounds.parquet"),
        subsidies: join(FIXTURE_DIR, "subsidies.parquet"),
      },
      { snapshotDir: join(OUT, "sources") },
    );
    return { ...(await source.snapshot(context)), version: "fixture" };
  },
};

// 本番と同じ設定と列の型で、テストの表から索引を作る。未記入のある列は、テストの表に未記入が無くても nullable になる
copyFileSync(join(import.meta.dirname, "src/sdb.generated.ts"), join(OUT, "sdb.generated.ts"));
await buildProject({
  ...config,
  source: withRounds(fixture),
  host: { ...config.host, directory: join(OUT, "public/data") },
  output: join(OUT, "sdb.generated.ts"),
});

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
    cloudflareTest({
      // cloudflare.config.ts を mode test で読む (本番と同じ互換日付とバインディング)
      config: true,
      miniflare: {
        assets: { directory: join(OUT, "public"), binding: "ASSETS" },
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
      },
    }),
  ],
});
