"""テストのデータ (test/fixture/) を作る。

jgrants の subsidy.conditions (市区町村名は空白と都道府県名を除いた形)・subsidy.rounds・subsidy.subsidies と同じ列を持つ、手で書いた数行の Parquet と、
目録 (jgrants.json、src/source.ts が読む形) を書く。受付期間は、試験を流す日によらず受付中・受付終了・受付開始前が
決まるように、遠い過去と遠い未来にしてある。

    uv run --with duckdb python test/make-fixture.py
"""

import json
import shutil
from pathlib import Path

import duckdb

OUT = Path(__file__).parent / "fixture"
ALL_PREFECTURES = [f"{i:02d}" for i in range(1, 48)]
ALL_INDUSTRIES = [chr(c) for c in range(ord("A"), ord("T") + 1)]
OPEN = ("2020-01-01 00:00:00+00", "2099-12-31 00:00:00+00")
CLOSED = ("2020-01-01 00:00:00+00", "2021-01-01 00:00:00+00")
UPCOMING = ("2098-01-01 00:00:00+00", "2099-12-31 00:00:00+00")

# (round_id, 名前, 都道府県, 市区町村, 業種, 従業員の上限, 下限, 受付期間, 利用目的)
ROUNDS = [
    ("r01", "全国・全業種", ALL_PREFECTURES, None, ALL_INDUSTRIES, None, None, OPEN, ["設備整備・IT導入をしたい"]),
    ("r02", "茨城県・製造業・300名以下", ["08"], None, ["E"], 300, None, OPEN, ["販路拡大・海外展開をしたい"]),
    ("r03", "東京都", ["13"], None, ALL_INDUSTRIES, None, None, OPEN, []),
    ("r04", "つくば市", ["08"], "つくば市", ALL_INDUSTRIES, None, None, OPEN, []),
    ("r05", "水戸市", ["08"], "水戸市", ALL_INDUSTRIES, None, None, OPEN, []),
    ("r06", "全国・農業", ALL_PREFECTURES, None, ["A"], None, None, OPEN, []),
    ("r07", "全国・受付終了", ALL_PREFECTURES, None, ALL_INDUSTRIES, None, None, CLOSED, []),
    ("r08", "全国・受付開始前", ALL_PREFECTURES, None, ALL_INDUSTRIES, None, None, UPCOMING, []),
    ("r09", "茨城県・901名以上", ["08"], None, ALL_INDUSTRIES, None, 901, OPEN, []),
    ("r10", "横浜市", ["14"], "横浜市", ALL_INDUSTRIES, None, None, OPEN, []),
    ("r11", "対象地域と業種なし", [], None, None, None, None, OPEN, []),
    ("r12", "鈴鹿市", ["24"], "鈴鹿市", ALL_INDUSTRIES, None, None, OPEN, []),
]

if OUT.exists():
    shutil.rmtree(OUT)
con = duckdb.connect()
con.execute("SET TimeZone = 'UTC'")
con.execute(
    """CREATE TABLE conditions (round_id VARCHAR, subsidy_id VARCHAR, is_national BOOLEAN,
    prefecture_codes VARCHAR[], municipality_name VARCHAR, industry_codes VARCHAR[],
    employees_max INTEGER, employees_min INTEGER)"""
)
con.execute(
    """CREATE TABLE rounds (round_id VARCHAR, subsidy_id VARCHAR,
    acceptance_start_at TIMESTAMPTZ, acceptance_end_at TIMESTAMPTZ)"""
)
con.execute(
    """CREATE TABLE subsidies (subsidy_id VARCHAR, title VARCHAR, subsidy_rate VARCHAR,
    subsidy_max_limit BIGINT, use_purposes VARCHAR[], portal_url VARCHAR, detail_html VARCHAR)"""
)
for rid, title, prefs, muni, inds, emax, emin, (start, end), purposes in ROUNDS:
    sid = "s" + rid[1:]
    con.execute(
        "INSERT INTO conditions VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [rid, sid, len(prefs) == 47, prefs, muni, inds, emax, emin],
    )
    con.execute("INSERT INTO rounds VALUES (?, ?, ?, ?)", [rid, sid, start, end])
    con.execute(
        "INSERT INTO subsidies VALUES (?, ?, '1/2', 1000000, ?, ?, '<p>本文</p>')",
        [sid, title, purposes, f"https://www.jgrants-portal.go.jp/subsidy/{sid}"],
    )

tables = {}
for name in ["conditions", "rounds", "subsidies"]:
    path = f"subsidy/{name}/a.parquet"
    (OUT / path).parent.mkdir(parents=True, exist_ok=True)
    con.execute(f"COPY (FROM {name} ORDER BY ALL) TO '{OUT / path}' (FORMAT parquet)")
    tables[f"subsidy.{name}"] = [path]
(OUT / "jgrants.json").write_text(json.dumps({"version": "fixture", "tables": tables}, indent=2) + "\n")
