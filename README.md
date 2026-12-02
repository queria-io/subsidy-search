# Queria Subsidy Search API

法人番号か、所在地・業種・従業員数を渡すと、対象になりうる補助金の募集回を返す API です。補助金は Jグランツ（デジタル庁）に載っているもので、Queria の公開データセット `queria/jgrants` から読みます。

このリポジトリは、Queria が運用する API（subsidy-search.queria.io）のソースです。

## 使い方

```bash
# 法人番号 (13 桁)。所在地と従業員数は法人番号のデータから引く。業種は industry で渡す
curl -H "Authorization: Bearer $QUERIA_API_KEY" "https://subsidy-search.queria.io/v1/subsidies?corporate_number=1180301018771&industry=E"
# 所在地・業種・従業員数を直接渡す
curl -H "Authorization: Bearer $QUERIA_API_KEY" "https://subsidy-search.queria.io/v1/subsidies?prefecture_code=08&city=つくば市&industry=E&employees=50"
```

| 引数 | 内容 |
| --- | --- |
| `corporate_number` | 法人番号。所在地と従業員数を引く。ほかの引数を渡したときはそちらを優先する |
| `prefecture_code` | 都道府県コード（2 桁） |
| `city` | 市区町村名。都道府県名を含めない（つくば市、横浜市鶴見区 など）。市区町村の補助金の判定に使う |
| `industry` | 日本標準産業分類の大分類コード（A〜T、製造業は E） |
| `employees` | 従業員数 |
| `purpose` | 利用目的（Jグランツの区分の名前） |
| `status` | `open`（受付中、既定）・`upcoming`（受付開始前）・`all` |
| `limit` | 返す件数（1〜100、既定 20） |

応答の `results` は受付終了の近い順の募集回です。各募集回の `conditions` に、対象地域・業種・従業員数のそれぞれが一致 (`match`) か判定できない (`unknown`) かを書きます。条件に合わない募集回は返しません。法人の値か補助金の条件が分からないときは `unknown` にして、結果に残します。

結果は申請できることを保証しません。申請の前に、各募集回の `portal_url`（Jグランツのページ）で公募要領を確認してください。

API キーは `key` のクエリか `Authorization: Bearer` で渡します。キーは [queria.io](https://queria.io/settings/developer-keys) でログインして発行します。ブラウザから呼ぶときは、呼び出し元の Origin をキーに登録します。呼び出しの回数の上限は、無料のキーが 1 分に 300 回・1 日 5 万回、Pro のキーが 1 分に 3,000 回です。キーなしでも IP アドレスごとに 1 分に 10 回・1 日 100 回まで試せます。無料のキーで結果を公開するときは、応答の `source.attribution` も表示してください。

企業名から法人番号を引くには、法人名寄せ API (company-resolver.queria.io) を使います。照合の規則とデータの読み方は [DESIGN.md](DESIGN.md) にあります。仕様書は https://subsidy-search.queria.io/docs にあります。

## 開発

```bash
pnpm install
pnpm test        # vitest (Workers ランタイム)
pnpm typecheck
pnpm check       # oxlint + oxfmt --check
```

テストのデータは `test/make-fixture.py` が作ります（`uv run --with duckdb python test/make-fixture.py`）。

## ライセンス

[MIT](LICENSE)
