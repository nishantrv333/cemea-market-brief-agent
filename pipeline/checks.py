"""Data quality checks. Each returns a dict: id, name, status, detail.

status: "pass"  - nothing found
        "flag"  - something found and handled (documented, nulled or labelled)
        "fail"  - stops the build
"""
import pandas as pd

SUBSET_RULES = [
    # (smaller, larger, meaning)
    ("merchant.pay", "g20.any", "digital merchant payers are a subset of digital payers"),
    ("g20.made", "g20.any", "people who made a digital payment are a subset of digital payers"),
    ("fiaccount.t.d", "account.t.d", "bank accounts are a subset of all accounts"),
    ("mobileaccount.t.d", "account.t.d", "mobile money accounts are a subset of all accounts"),
    ("dig.acc", "account.t.d", "digitally enabled accounts are a subset of all accounts"),
    ("fin32.acc", "fin32", "wages into an account are a subset of wages"),
    ("fin22g", "fin10", "people who used a credit card should own one"),
]
TOLERANCE_PTS = 0.5  # survey rounding


def _result(cid, name, status, detail):
    return {"id": cid, "name": name, "status": status, "detail": detail}


def run_findex_checks(con):
    out = []
    stg = con.sql("select * from stg_findex").df()
    latest = con.sql("select * from int_findex_latest order by iso3, indicator_id").df()
    waves = con.sql("select w.*, m.market from int_market_waves w join raw_markets m using (iso3) order by m.market").df()

    bad = stg[(stg.value_pct < 0) | (stg.value_pct > 100)]
    out.append(_result("F1", "Every Findex value is a percentage between 0 and 100",
                       "fail" if len(bad) else "pass",
                       f"{len(stg)} values checked; {len(bad)} outside 0-100."))

    wide = latest.pivot_table(index=["iso3", "market"], columns="indicator_id", values="value_pct")
    breaks = []
    for small, large, meaning in SUBSET_RULES:
        if small in wide and large in wide:
            pair = wide[[small, large]].dropna()
            hit = pair[pair[small] > pair[large] + TOLERANCE_PTS]
            for (iso3, market), r in hit.iterrows():
                breaks.append(f"{market}: {small} {r[small]:.1f} > {large} {r[large]:.1f} ({meaning})")
    out.append(_result("F2", "Subset rules hold (for example merchant payers <= digital payers)",
                       "flag" if breaks else "pass",
                       "; ".join(breaks) if breaks else f"{len(SUBSET_RULES)} rules checked on every market's latest wave."))

    nulled = latest[latest.dq_note.notna()]
    out.append(_result("F3", "Implausible zeros are treated as missing",
                       "flag" if len(nulled) else "pass",
                       "; ".join(f"{r.market}: {r.dq_note}" for r in nulled.itertuples()) or "None found."))

    stale = waves[waves.survey_year < 2024]
    out.append(_result("F4", "Every market has a 2024 survey wave",
                       "flag" if len(stale) else "pass",
                       "; ".join(f"{r.market}: latest wave is {r.survey_year}, so its brief is labelled as older data"
                                 for r in stale.itertuples()) or "All markets surveyed in 2024."))

    n_ind = con.sql("select count(distinct indicator_id) as n from stg_findex").fetchall()[0][0]
    partial = waves[(waves.survey_year == 2024) & (waves.n_indicators_2024 < 15)]
    out.append(_result("F5", "Markets have most indicators in their latest wave",
                       "flag" if len(partial) else "pass",
                       "; ".join(f"{r.market}: {r.n_indicators_2024} of {n_ind} indicators in 2024" for r in partial.itertuples())
                       + ". Missing metrics show as 'not surveyed', never as zero." if len(partial) else "All markets have 15+ indicators."))

    out.append(_result("F6", "Indicators without a published definition are not used",
                       "flag",
                       "fin13e ('Asked for mobile money PIN or password') has no definition in the World Bank catalogue, "
                       "so it is kept in the raw file but left out of every metric and score."))
    return out


def run_visa_checks(raw_visa: pd.DataFrame):
    out = []
    v = raw_visa.copy()

    v["tv_gap"] = (v.total_volume_bn - v.payments_volume_bn - v.cash_volume_bn).abs()
    bad = v[v.tv_gap > 1.5]
    out.append(_result("V1", "Total volume = payments volume + cash volume (to rounding)",
                       "fail" if len(bad) else "pass",
                       f"{len(v)} rows checked; largest gap ${v.tv_gap.max():.0f}bn (figures are rounded to $1bn)."))

    latest = v[v.release == "Q4FY26"]
    msgs, status = [], "pass"
    for (period_end, ptype), g in latest.groupby(["period_end", "period_type"]):
        regions = g[g.region != "Visa Inc."]
        if len(regions) < 6:
            continue
        total = g[g.region == "Visa Inc."].payments_volume_bn.iloc[0]
        diff = abs(regions.payments_volume_bn.sum() - total) / total * 100
        msgs.append(f"{ptype} to {period_end}: regions sum to {regions.payments_volume_bn.sum():,.0f} vs Visa Inc. {total:,.0f} ({diff:.2f}% apart)")
        if diff > 0.5:
            status = "fail"
    out.append(_result("V2", "Regions add up to the Visa Inc. total", status, "; ".join(msgs)))

    q = latest[(latest.period_type == "3M") & (latest.region == "CEMEA")].set_index("period_end")
    q3 = v[(v.release == "Q3FY26") & (v.period_type == "3M") & (v.region == "CEMEA")].set_index("period_end")
    pairs = [("2026-09-30", "2025-09-30"), ("2026-06-30", "2025-06-30")]  # Jun 2025 only exists in the Q3 release
    msgs, status = [], "pass"
    for cur, prev in pairs:
        cur_v = q.loc[cur].payments_volume_bn
        prev_v = q.loc[prev].payments_volume_bn if prev in q.index else q3.loc[prev].payments_volume_bn
        recomputed = (cur_v / prev_v - 1) * 100
        reported = q.loc[cur].pv_growth_nominal_pct
        gap = abs(recomputed - reported)
        msgs.append(f"quarter to {cur}: recomputed {recomputed:.1f}% vs reported {reported:.1f}%")
        if gap > 1.0:
            status = "fail"
    out.append(_result("V3", "Reported CEMEA growth matches growth recomputed from the volumes (within 1 point)",
                       status, "; ".join(msgs) + ". Small gaps come from Visa rounding volumes to $1bn."))

    fy = latest[(latest.period_type == "12M") & (latest.region == "CEMEA") & (latest.period_end == "2026-09-30")].payments_volume_bn.iloc[0]
    four_q = q.loc[["2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"]].payments_volume_bn.sum()
    gap = abs(four_q - fy) / fy * 100
    out.append(_result("V4", "Four quarters add up to the fiscal-year total",
                       "fail" if gap > 1 else "pass",
                       f"FY26 CEMEA payments volume ${fy:,.0f}bn; four quarters sum to ${four_q:,.0f}bn ({gap:.2f}% apart)."))

    revs = visa_revisions(v)
    out.append(_result("V5", "Restatements between Visa releases are logged",
                       "flag" if len(revs) else "pass",
                       f"{len(revs)} figures changed between the Q3 FY26 and Q4 FY26 releases for the same quarters. "
                       "The dashboard always uses the latest release; the full list is in data/processed/visa_revisions.csv."
                       if len(revs) else "No restatements."))
    return out


def visa_revisions(v: pd.DataFrame) -> pd.DataFrame:
    cols = ["total_volume_bn", "payments_volume_bn", "pv_growth_nominal_pct", "pv_growth_constant_pct",
            "payments_txns_m", "cash_volume_bn", "cash_txns_m", "accounts_m", "cards_m"]
    a = v[v.release == "Q3FY26"].set_index(["period_end", "period_type", "region"])
    b = v[v.release == "Q4FY26"].set_index(["period_end", "period_type", "region"])
    rows = []
    for key in a.index.intersection(b.index):
        for c in cols:
            old, new = a.loc[key, c], b.loc[key, c]
            if pd.notna(old) and pd.notna(new) and old != new:
                rows.append({"period_end": key[0], "period_type": key[1], "region": key[2], "metric": c,
                             "q3fy26_release": old, "q4fy26_release": new, "change": round(new - old, 2)})
    return pd.DataFrame(rows)


def run_sama_checks(s: pd.DataFrame):
    out = []
    months = pd.to_datetime(s.month)
    expected = pd.date_range(months.min(), months.max(), freq="MS")
    missing = sorted(set(expected) - set(months))
    out.append(_result("S1", "Saudi monthly series has no missing months",
                       "fail" if missing else "pass",
                       f"{len(s)} months from {months.min():%b %Y} to {months.max():%b %Y}" + (f"; missing {missing}" if missing else ".")))
    over = s[(s.nfc_card_sales_sar_bn + s.nfc_mobile_sales_sar_bn) > s.pos_sales_sar_bn * 1.001]
    out.append(_result("S2", "Contactless sales never exceed total point-of-sale sales",
                       "fail" if len(over) else "pass",
                       f"Contactless share of POS sales ranges {100 * ((s.nfc_card_sales_sar_bn + s.nfc_mobile_sales_sar_bn) / s.pos_sales_sar_bn).min():.0f}% "
                       f"to {100 * ((s.nfc_card_sales_sar_bn + s.nfc_mobile_sales_sar_bn) / s.pos_sales_sar_bn).max():.0f}%."))
    return out
