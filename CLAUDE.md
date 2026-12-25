# CLAUDE.md

Queria の補助金の検索 API (subsidies.queria.io)。法人番号か所在地・業種・従業員数から、対象になりうる補助金の募集回を返す Cloudflare Worker。照合の規則と応答の形は [DESIGN.md](DESIGN.md) が正。

- API で値を作らない。比較に使う値は `queria/jgrants` の `subsidy.conditions` が列にしている。解釈を変えるときはデータセット (queria-io/dataset-jgrants) の列を変える
- 募集回は、`sdb.config.ts` がデータセットから作る索引 (静的アセット) から読む。列や絞り込みを変えるときは `sdb.config.ts` と `src/subsidies.ts` を一緒に直し、`pnpm build:data` で `src/sdb.generated.ts` を作り直す。法人の属性はプロファイル API を service binding (Internal) で呼ぶ
- 応答の形を変えたら `src/openapi.ts` も同じ PR で直す
- API キーの照合・エラーの形・CORS は `src/api/` にある。[queria-io/geocoder](https://github.com/queria-io/geocoder) の認証処理は別に管理する
- `pnpm test`・`pnpm typecheck`・`pnpm check` を通してから PR を出す
- `main` への直接コミットはしない。PR にして出し、マージは人間が行う。コミットメッセージは Conventional Commits

```bash
pnpm install
pnpm test && pnpm typecheck && pnpm check
uv run --with duckdb python test/make-fixture.py   # テストのデータを作り直す
```
