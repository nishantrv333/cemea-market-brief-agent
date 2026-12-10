"""Build everything from the raw files.

    python pipeline/build.py

1. loads data/raw into DuckDB
2. runs the SQL models in pipeline/sql in order
3. runs the data quality checks (stops on a failure)
4. scores markets and writes the briefs
5. writes data/processed/*, docs/data.json, agent/catalog.json
6. assembles docs/index.html from site/ (one self-contained page)
"""
import json
import sys
from datetime import date
from pathlib import Path

import duckdb
import pandas as pd

sys.path.insert(0, str(Path(__file__).parent))
from briefs import BriefWriter, add_scores  # noqa: E402
from checks import run_findex_checks, run_sama_checks, run_visa_checks, visa_revisions  # noqa: E402
from metrics import (FINDEX, MARKET_METRICS, REGION_METRICS, SCORE_COMPONENTS,  # noqa: E402
                     VISA_SOURCE)

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data" / "processed"
SITE = ROOT / "site"
DOCS = ROOT / "docs"

SOURCES = {
    "findex": {
        "name": FINDEX,
        "url": "https://www.worldbank.org/en/publication/globalfindex",
        "api": "https://api.worldbank.org/v2/ (source 28, Global Findex database, last updated 2025-10-06)",
        "licence": "World Bank data, CC BY 4.0",
    },
    "sama": {
        "name": "Saudi Central Bank (SAMA) monthly payment statistics",
        "url": "https://www.sama.gov.sa/en-US/Statistics/Pages/MonthlyStatistics.aspx",
        "via": "KAPSARC open data portal (datasets pos-transactions and atm-stats), which republishes SAMA's monthly bulletin",
    },
    "visa": {
        "name": VISA_SOURCE,
        "urls": [
            "https://s1.q4cdn.com/050606653/files/content_files/4Q26-Visa-Operational-Performance-Data_vFINAL.pdf",
            "https://s1.q4cdn.com/050606653/files/doc_financials/2026/q3/Q3FY26-Visa-Operational-Performance-Data.pdf",
        ],
        "note": "Region-level figures. Visa's fiscal year ends 30 September.",
    },
}


def clean(x):
    """JSON-safe: NaN -> None, numpy -> python, floats rounded."""
    if isinstance(x, dict):
        return {k: clean(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [clean(v) for v in x]
    if hasattr(x, "item"):
        x = x.item()
    if isinstance(x, float):
        return None if x != x else round(x, 2)
    return x


def sama_summary(path):
    s = pd.read_csv(path, parse_dates=["month"]).sort_values("month")
    s["consumer_spend_sar_bn"] = s.atm_withdrawals_sar_bn + s.pos_sales_sar_bn + s.mada_ecom_sales_sar_bn
    s["cash_share"] = 100 * s.atm_withdrawals_sar_bn / s.consumer_spend_sar_bn
    s["mobile_share_of_contactless"] = 100 * s.nfc_mobile_sales_sar_bn / (s.nfc_mobile_sales_sar_bn + s.nfc_card_sales_sar_bn)
    last = s.iloc[-1]
    prev = s[s.month == last.month - pd.DateOffset(years=1)].iloc[0]
    return {
        "month": last.month.strftime("%Y-%m"),
        "month_label": last.month.strftime("%B %Y"),
        "cash_share": round(last.cash_share, 1),
        "cash_share_prev_year": round(prev.cash_share, 1),
        "mobile_share_of_contactless": round(last.mobile_share_of_contactless, 1),
        "mada_ecom_sar_bn": round(last.mada_ecom_sales_sar_bn, 1),
        "mada_ecom_yoy": round(100 * (last.mada_ecom_sales_sar_bn / prev.mada_ecom_sales_sar_bn - 1), 1),
        "pos_sales_sar_bn": round(last.pos_sales_sar_bn, 1),
        "atm_sar_bn": round(last.atm_withdrawals_sar_bn, 1),
        "pos_terminals_m": round(last.pos_terminals_k / 1000, 2),
        "series": [{"month": r.month.strftime("%Y-%m"), "cash_share": round(r.cash_share, 1),
                    "mobile_share": round(r.mobile_share_of_contactless, 1)} for r in s.itertuples()],
        "source": "Saudi Central Bank (SAMA) monthly statistics, via the KAPSARC open data portal",
    }, s


def eval_summaries():
    out = []
    for f in sorted((ROOT / "evals" / "results").glob("*.json")):
        r = json.loads(f.read_text())
        row = {k: r.get(k) for k in ["name", "kind", "planner", "date", "n", "run", "skipped", "correct", "valid",
                                     "refused_correctly", "out_of_scope_total", "false_refusals", "wrong", "abstained"]}
        if row["run"] is None:  # results written before "not run" was tracked
            row["run"], row["skipped"] = row["n"], 0
        row["not_run_reason"] = (r.get("not_run") or [{}])[0].get("why") if row["skipped"] else None
        out.append(row)
    out.sort(key=lambda e: (e["kind"] != "planner", e.get("planner") == "rules"))
    return out


def run_sql(con):
    for f in sorted((ROOT / "pipeline" / "sql").glob("*.sql")):
        con.execute(f.read_text())  # DuckDB runs every statement in the file
        print(f"  ran {f.name}")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    con.execute(f"create table raw_findex as select * from read_csv_auto('{RAW / 'findex_2025_observations.csv'}')")
    con.execute(f"create table raw_markets as select * from read_csv_auto('{ROOT / 'data' / 'markets.csv'}', all_varchar=true)")
    con.execute(f"create table raw_visa as select * from read_csv_auto('{RAW / 'visa_operational_performance.csv'}', types={{'period_end': 'VARCHAR'}})")
    print("SQL models")
    run_sql(con)

    print("Checks")
    raw_visa = con.sql("select * from raw_visa").df()
    sama, sama_df = sama_summary(RAW / "sama_saudi_monthly.csv")
    checks = run_findex_checks(con) + run_visa_checks(raw_visa) + run_sama_checks(sama_df)
    for c in checks:
        print(f"  [{c['status'].upper():4}] {c['id']} {c['name']}")
    if any(c["status"] == "fail" for c in checks):
        sys.exit("A data check failed; nothing was written.")

    mm = add_scores(con.sql("select * from mart_market_metrics order by market").df())
    bench_df = con.sql("select * from mart_benchmarks order by peer_group, metric_id").df()  # stable order, so rebuilds do not churn the file
    for s in SCORE_COMPONENTS:  # score medians, computed the same way as the SQL medians
        bench_df = pd.concat([bench_df, pd.DataFrame(
            [{"metric_id": s, "peer_group": g, "median_value": v[s].median(), "n_markets": v[s].notna().sum()}
             for g, v in list(mm.groupby("subregion")) + [("CEMEA panel", mm)]])])
    bench = {(r.metric_id, r.peer_group): r.median_value for r in bench_df.itertuples()}

    vc = con.sql("select * from mart_visa_cemea order by period_type, period_end").df()
    regions = con.sql("""select region, period_end, period_type, payments_volume_bn, pv_growth_nominal_pct,
                                pv_growth_constant_pct, cash_share_pct, avg_ticket_usd
                         from mart_visa_latest
                         where release = 'Q4FY26' and region <> 'Visa Inc.'
                           and ((period_type = '3M' and period_end = '2026-09-30') or (period_type = '12M' and period_end = '2026-09-30'))
                         order by period_type, payments_volume_bn desc""").df()
    quarters = vc[vc.period_type == "3M"]
    fy26 = vc[(vc.period_type == "12M") & (vc.period_end == "2026-09-30")].iloc[0]
    fy25 = vc[(vc.period_type == "12M") & (vc.period_end == "2025-09-30")].iloc[0]
    lastq = quarters.iloc[-1]
    visa_head = {
        "q_growth_constant": lastq.pv_growth_constant_pct,
        "q_visa_growth_constant": lastq.visa_pv_growth_constant_pct,
        "fy_cash_share": fy26.cash_share_pct,
        "fy_visa_cash_share": fy26.visa_cash_share_pct,
    }

    context = pd.read_csv(ROOT / "data" / "market_context.csv", dtype=str)
    writer = BriefWriter(mm, bench, visa_head, context, sama)
    briefs = {iso3: writer.write(iso3) for iso3 in mm.iso3}

    # ---- processed outputs (for review in GitHub and for BigQuery loads) ----
    mm.to_csv(OUT / "market_metrics.csv", index=False)
    bench_df.to_csv(OUT / "benchmarks.csv", index=False)
    vc.to_csv(OUT / "visa_cemea.csv", index=False)
    visa_revisions(raw_visa).to_csv(OUT / "visa_revisions.csv", index=False)
    (OUT / "checks.json").write_text(json.dumps(clean(checks), indent=2))
    (OUT / "briefs.json").write_text(json.dumps(clean(briefs), indent=2, ensure_ascii=False))

    markets = pd.read_csv(ROOT / "data" / "markets.csv").fillna("")
    metric_list = [{"id": k, "label": v[0], "unit": v[1], "source": v[2], "group": v[3], "synonyms": v[4]}
                   for k, v in MARKET_METRICS.items()]
    region_list = [{"id": k, "label": v[0], "unit": v[1], "synonyms": v[2]} for k, v in REGION_METRICS.items()]
    market_list = [{"iso3": r.iso3, "market": r.market, "subregion": r.subregion,
                    "aliases": [a for a in r.aliases.split("|") if a]} for r in markets.itertuples()]

    data = {
        "meta": {
            "title": "CEMEA Market Brief Agent",
            "built": date.today().isoformat(),
            "n_markets": int(len(mm)),
            "findex_release": "Global Findex 2025 (2024 survey wave; database updated 2025-10-06)",
            "findex_sample": 1000,
            "visa_release": "Visa Operational Performance Data, Q4 FY26 (quarter to 30 Sep 2026)",
            "sources": SOURCES,
            "score_components": {k: [c for c, _ in v] for k, v in SCORE_COMPONENTS.items()},
            "score_directions": {k: [d for _, d in v] for k, v in SCORE_COMPONENTS.items()},
        },
        "metrics": metric_list,
        "region_metrics": region_list,
        "markets": market_list,
        "values": {r["iso3"]: {k: r.get(k) for k in list(MARKET_METRICS) + ["survey_year", "prev_year", "market", "subregion"]
                               + [f"{s}_rank_{x}" for s in SCORE_COMPONENTS for x in ("min", "max")]}
                   for r in mm.to_dict("records")},
        "benchmarks": [{"metric": m, "group": g, "median": v} for (m, g), v in bench.items()],
        "visa": {
            "quarters": quarters.to_dict("records"),
            "fy26": fy26.to_dict(),
            "fy25": fy25.to_dict(),
            "regions": regions.to_dict("records"),
            "revisions": visa_revisions(raw_visa).to_dict("records"),
        },
        "checks": checks,
        "briefs": briefs,
        "sama": sama,
        "context": context.to_dict("records"),
        "evals": eval_summaries(),
    }
    data = clean(data)
    DOCS.mkdir(exist_ok=True)
    (DOCS / "data.json").write_text(json.dumps(data, ensure_ascii=False))

    catalog = {"metrics": metric_list, "region_metrics": region_list, "markets": market_list,
               "subregions": sorted(markets.subregion.unique().tolist()),
               "periods": ["latest_quarter", "fy26", "fy25"]}
    (ROOT / "agent" / "catalog.json").write_text(json.dumps(catalog, indent=1, ensure_ascii=False))

    # ---- one-file worker for pasting into the Cloudflare dashboard ----
    prompt = (ROOT / "agent" / "prompt.mjs").read_text().replace("export async function", "async function").replace("export function", "function")
    worker = "\n".join(l for l in (ROOT / "agent" / "worker.js").read_text().splitlines() if not l.startswith("import "))
    (ROOT / "agent" / "worker-dashboard.js").write_text(
        "// CEMEA Market Brief Agent: the planner worker as ONE FILE, for pasting into the Cloudflare dashboard.\n"
        "// Generated by pipeline/build.py from agent/worker.js + agent/prompt.mjs + agent/catalog.json. Do not edit by hand.\n"
        "// Needs the secret GROQ_API_KEY. Optional text variables: ALLOWED_ORIGINS, MODEL.\n\n"
        f"const catalog = {json.dumps(catalog, ensure_ascii=False)};\n\n{prompt}\n{worker}\n")

    # ---- one self-contained page ----
    page = (SITE / "index.template.html").read_text()
    page = page.replace("/*__CSS__*/", (SITE / "styles.css").read_text())
    page = page.replace("/*__AGENT_CORE__*/", (SITE / "agent-core.js").read_text())
    page = page.replace("/*__CHARTS__*/", (SITE / "charts.js").read_text())
    page = page.replace("/*__APP__*/", (SITE / "app.js").read_text())
    page = page.replace("/*__DATA__*/null", json.dumps(data, ensure_ascii=False).replace("</", "<\\/"))
    (DOCS / "index.html").write_text(page)
    if not (DOCS / "config.js").exists():
        (DOCS / "config.js").write_text((SITE / "config.example.js").read_text())

    flags = sum(c["status"] == "flag" for c in checks)
    print(f"Built {len(briefs)} briefs; {len(checks)} checks ({flags} flagged and handled). Page: docs/index.html "
          f"({(DOCS / 'index.html').stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
