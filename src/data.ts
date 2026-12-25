// 補助金の募集回の索引を読む。索引は sdb build が jgrants から作り (sdb.config.ts)、Worker と一緒に静的アセットとしてデプロイする
import { createClient, httpFiles, loadManifest, type Transport } from "static-db-builder/client";

import { type Database, type Rows, search } from "./sdb.generated";

export type DataEnv = {
  /** 募集回の索引 (pnpm build:data が public/data/ に作る静的アセット) */
  ASSETS: Fetcher;
};

export type Round = Rows["all_rounds"];
export type Data = { version: string; db: Database };

/**
 * 読み終えたファイル。索引は Worker のデプロイごとに変わるので、isolate の中では古くならない。読んでいる途中の Promise は
 * 覚えない。Workers では、あるリクエストが作った Promise を別のリクエストで待つと、決着せず失敗し続けることがあるため
 */
const kept = new Map<string, ArrayBuffer>();

const keep =
  (files: Transport["files"]): Transport["files"] =>
  async (path) => {
    const found = kept.get(path) ?? (await files(path));
    if (found) kept.set(path, found);
    return found;
  };

export const openData = async (env: DataEnv): Promise<Data> => {
  const files = keep(httpFiles("https://assets.local/", (url) => env.ASSETS.fetch(url)));
  const manifest = await loadManifest(search.destination, files);
  return { version: manifest.version, db: await createClient(search, { files, manifest }) };
};
