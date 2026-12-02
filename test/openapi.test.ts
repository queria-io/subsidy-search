import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { openapi } from "../src/openapi";

it("仕様書のパスはどれも 404 にならない", async () => {
  for (const path of Object.keys(openapi.paths)) {
    const response = await exports.default.fetch(`https://subsidy-search.test${path}`);
    expect(response.status, path).not.toBe(404);
  }
});

it("/openapi.json と /docs を返す", async () => {
  const spec = await exports.default.fetch("https://subsidy-search.test/openapi.json");
  expect(((await spec.json()) as { openapi: string }).openapi).toBe("3.1.0");
  const docs = await exports.default.fetch("https://subsidy-search.test/docs");
  expect(docs.headers.get("content-type")).toContain("text/html");
});
