"""Refresh data/raw/findex_2025_observations.csv from the World Bank API.

    python pipeline/fetch_findex.py

Findex is published every three years, so this is only needed when a new wave
(or a revision) comes out. Then run pipeline/build.py and read the check report.
"""
import csv
import json
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INDICATORS = [
    "account.t.d", "fiaccount.t.d", "mobileaccount.t.d", "dig.acc", "fin2.t.d", "fin10", "con1", "con9a",
    "g20.any", "g20.made", "merchant.pay", "fin25e2", "fin27a", "fin26a", "fin32", "fin32.acc", "fin22g",
    "fin25e4a", "fin25e4b", "fin25e4c", "fin25e4d", "fin27b", "con18", "con21", "con22", "fin13e",
]
YEARS = "2021:2024"


def main():
    markets = [r["iso3"] for r in csv.DictReader(open(ROOT / "data" / "markets.csv"))] + ["WLD"]
    url = (f"https://api.worldbank.org/v2/country/{';'.join(markets)}/indicator/{';'.join(INDICATORS)}"
           f"?source=28&format=json&per_page=20000&date={YEARS}")
    with urllib.request.urlopen(url, timeout=60) as r:
        meta, rows = json.load(r)
    print(f"World Bank API: {meta['total']} rows, database last updated {meta.get('lastupdated')}")
    out = ROOT / "data" / "raw" / "findex_2025_observations.csv"
    with open(out, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["iso3", "country", "indicator_id", "year", "value_pct"])
        for r in sorted(rows, key=lambda r: (r["countryiso3code"] or r["country"]["id"], r["indicator"]["id"], r["date"])):
            w.writerow([r["countryiso3code"] or r["country"]["id"], r["country"]["value"], r["indicator"]["id"],
                        r["date"], "" if r["value"] is None else r["value"]])
    print(f"Wrote {out}")


if __name__ == "__main__":
    main()
