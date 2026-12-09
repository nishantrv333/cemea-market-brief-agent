"""Scores and one-page briefs.

Every number in a brief is read from the marts; this file only picks which
numbers to show and words them. No language model is involved, so each line
can be traced back to a Findex, Visa or SAMA figure.
"""
import itertools
import math

import pandas as pd

from metrics import MARKET_METRICS, SCORE_COMPONENTS

FINDEX_SAMPLE = 1000  # Findex interviews about 1,000 adults per economy (145,000 across 141 economies)


def ok(x):
    return x is not None and not (isinstance(x, float) and math.isnan(x))


def fmt(x, dp=0):
    if not ok(x):
        return "n/a"
    if dp == 0 and 0 < x < 0.5:
        return "under 1"
    return f"{x:.{dp}f}"


def moe(p_pct):
    """95% margin of error in points for a simple random sample of FINDEX_SAMPLE adults.
    The real survey design adds to this, so treat it as a floor."""
    if not ok(p_pct):
        return None
    p = min(max(p_pct / 100, 0.0), 1.0)
    return round(1.96 * math.sqrt(p * (1 - p) / FINDEX_SAMPLE) * 100, 1)


# ---------------------------------------------------------------- scores
def _percentiles(mm, metric, direction):
    pct = mm[metric].rank(pct=True, method="average")
    return pct if direction > 0 else 1 - pct + 1 / max(1, mm[metric].notna().sum())


def score_with_weights(mm, comps, weights):
    parts, ws = [], []
    for (metric, direction), w in zip(comps, weights):
        if w:
            parts.append(_percentiles(mm, metric, direction) * w)
            ws.append(mm[metric].notna() * w)
    num = pd.concat(parts, axis=1).sum(axis=1, min_count=1)
    den = pd.concat(ws, axis=1).sum(axis=1)
    avail = pd.concat([mm[m].notna() for (m, _), w in zip(comps, weights) if w], axis=1).sum(axis=1)
    return (num / den.replace(0, float("nan")) * 100).where(avail >= min(2, sum(1 for w in weights if w)))


def add_scores(mm: pd.DataFrame) -> pd.DataFrame:
    """Equal-weight score, plus the range of ranks each market takes across every
    weighting with weights 0, 1 or 2 per component (the 'does the ranking hold?' test)."""
    mm = mm.copy()
    for score, comps in SCORE_COMPONENTS.items():
        mm[score] = score_with_weights(mm, comps, [1] * len(comps)).round(0)
        ranks = []
        for weights in itertools.product([0, 1, 2], repeat=len(comps)):
            if sum(1 for w in weights if w) < 2:
                continue
            s = score_with_weights(mm, comps, weights)
            ranks.append(s.rank(ascending=False, method="min"))
        r = pd.concat(ranks, axis=1)
        mm[score + "_rank_min"] = r.min(axis=1).where(mm[score].notna())
        mm[score + "_rank_max"] = r.max(axis=1).where(mm[score].notna())
        mm[score + "_n_weightings"] = r.shape[1]
    return mm


# ---------------------------------------------------------------- brief
SHORT = {
    "activation_gap": "Have an account but no digital shop payment",
    "cash_habit": "Pay cash in store out of habit",
    "wage_gap": "Paid wages outside an account",
    "cash_on_delivery": "Paid cash on delivery online",
    "unbanked": "No account at all",
    "cash_only_merchant": "Paid cash because the shop only took cash",
    "scam_contact": "Got a scam call or SMS last year",
    "scam_paid": "Sent money to a scam request",
    "distrust_digital": "Pay cash because they distrust cards or phones",
    "phone_locked": "Phone has a PIN or fingerprint lock",
}


class BriefWriter:
    def __init__(self, mm, bench, visa, context, sama):
        self.mm = mm.set_index("iso3")
        self.bench = bench
        self.visa = visa
        self.context = context  # DataFrame of verified in-market facts
        self.sama = sama        # dict for Saudi Arabia, or None
        self.pct = {m: mm.set_index("iso3")[m].rank(pct=True) for m in MARKET_METRICS if m in mm}

    def med(self, metric, group):
        v = self.bench.get((metric, group))
        return None if not ok(v) else v

    def p(self, iso3, metric):
        s = self.pct.get(metric)
        if s is None or iso3 not in s or not ok(s[iso3]):
            return None
        return float(s[iso3])

    def row(self, iso3, r, metric, unit="%"):
        return {"metric": metric, "label": SHORT.get(metric, MARKET_METRICS[metric][0]), "value": r.get(metric),
                "unit": unit, "panel_median": self.med(metric, "CEMEA panel"), "subregion_median": self.med(metric, r["subregion"])}

    def kpis(self, r):
        out = []
        for m in ["account", "merchant_payment", "debit_card", "mobile_money"]:
            change = r.get("account_change") if m == "account" else r.get("merchant_payment_change") if m == "merchant_payment" else None
            v = r.get(m)
            out.append({
                "metric": m, "label": MARKET_METRICS[m][0], "value": v if ok(v) else None, "moe": moe(v),
                "subregion_median": self.med(m, r["subregion"]), "panel_median": self.med(m, "CEMEA panel"),
                "change": change if ok(change) else None,
                "prev_year": int(r["prev_year"]) if ok(r.get("prev_year")) else None,
            })
        return out

    def opportunities(self, iso3, r):
        items = []
        for m, unit, floor in [("activation_gap", "pts", None), ("cash_habit", "%", None), ("wage_gap", "%", None),
                               ("cash_on_delivery", "%", 5), ("unbanked", "%", 25), ("cash_only_merchant", "%", 5)]:
            v = r.get(m)
            if ok(v) and (floor is None or v >= floor):
                items.append((self.p(iso3, m) or 0, self.row(iso3, r, m, unit)))
        items.sort(key=lambda t: -t[0])
        keep = [i for i in items if i[0] >= 0.4] or items[:2]
        if len(keep) < 2:
            keep = items[:2]
        return [x for _, x in keep[:4]]

    def risks(self, iso3, r):
        out = [self.row(iso3, r, m) for m in ["scam_contact", "scam_paid", "distrust_digital", "phone_locked"] if ok(r.get(m))]
        return out

    def talking_points(self, iso3, r):
        plays = []

        def add(metric, title, evidence, ask, min_value=None, also=None, boost=0.0):
            v = r.get(metric)
            if not ok(v) or (min_value is not None and v < min_value):
                return
            if also and not (ok(r.get(also[0])) and r[also[0]] >= also[1]):
                return
            plays.append((min(1.5, (self.p(iso3, metric) or 0) + boost), metric, title, evidence, ask))

        add("activation_gap", "Activate existing accounts",
            f"{fmt(r.get('activation_gap'))} points of adults have an account but don't pay shops digitally.",
            "Which of your customers hold cards they never use at shops, and what would trigger the first tap?", 10)
        add("cash_habit", "Shift cash-by-habit shoppers",
            f"{fmt(r.get('cash_habit'))}% pay in store with cash out of habit.",
            "Where could rewards or merchant offers change the default at checkout?", 5)
        add("wage_gap", "Digitise wages",
            f"{fmt(r.get('wage_gap'))}% of adults are paid wages outside an account.",
            "Which large employers could you move to payroll or prepaid cards?", 5)
        add("cod_share", "Replace cash on delivery",
            f"{fmt(r.get('cash_on_delivery'))}% paid cash on delivery online; {fmt(r.get('online_digital_payment'))}% paid digitally.",
            "Which online merchants would move to card or pay-by-link checkout?", 20, also=("cash_on_delivery", 5))
        add("unbanked", "Reach adults with no account",
            f"{fmt(r.get('unbanked'))}% of adults have no account.",
            "Which onboarding routes do you offer: simple KYC, agents, wallet-linked cards?", 40)
        add("wallet_card_gap", "Link wallets to cards",
            f"{fmt(r.get('mobile_money'))}% have mobile money; {fmt(r.get('debit_card'))}% own a debit card.",
            "How many of your wallet customers have a card credential for online and shop payments?", 15)
        add("cash_only_merchant", "Widen acceptance",
            f"{fmt(r.get('cash_only_merchant'))}% paid cash because the shop only took cash.",
            "Which small-merchant segments still lack acceptance, and would tap-to-phone fit?", 5)
        add("scam_contact", "Lead with security",
            f"{fmt(r.get('scam_contact'))}% got a scam call or SMS last year.",
            "How do you handle scam-driven disputes, and what would make customers feel safe paying digitally?", 20)
        add("credit_gap", "Grow credit carefully",
            f"{fmt(r.get('debit_card'))}% own a debit card; {fmt(r.get('credit_card'))}% a credit card.",
            "Is there appetite for entry-level credit or instalments, and what would your risk team need to see?", 25)

        if iso3 == "SAU" and self.sama:
            s = self.sama
            plays.append((1.4, "phone_wallets", "Win the phone wallet",
                          f"Phones made {fmt(s['mobile_share_of_contactless'])}% of contactless shop sales in {s['month_label']} (SAMA).",
                          "How many of your cards are in phone wallets, and what's your share of wallet spend?"))
            plays.append((1.3, "mada_ecom", "Grow online spend",
                          f"mada e-commerce sales grew {fmt(s['mada_ecom_yoy'])}% year on year in {s['month_label']} (SAMA).",
                          "Which online categories are growing fastest for your cardholders, and where do you lose the payment?"))

        plays.sort(key=lambda t: -t[0])
        ctx = self.context[self.context.iso3 == iso3]
        points = []
        for _, m, t, e, q in plays[:3]:
            c = ctx[ctx.play == m]
            note = None
            if len(c):
                c = c.iloc[0]
                note = {"owner": c.owner, "date": c.date, "fact": c.fact, "source": c.source_name, "url": c.source_url}
                q = c.ask
            points.append({"metric": m, "title": t, "evidence": e, "ask": q, "context": note})
        if len(points) < 3:
            n = sum(1 for m in MARKET_METRICS if ok(r.get(m)))
            points.append({"metric": None, "title": "Start from the bank's data",
                           "evidence": f"Findex has only {n} of {len(MARKET_METRICS)} measures for {r['market']}.",
                           "ask": "Can you share card activity by segment (active vs dormant cards, cash share) before we meet?",
                           "context": None})
        return points

    def write(self, iso3):
        r = self.mm.loc[iso3].to_dict()
        year = int(r["survey_year"])
        n_metrics = sum(1 for m in MARKET_METRICS if ok(r.get(m)))
        notes = []
        if year < 2024:
            notes.append(f"Latest survey for {r['market']} is {year} (not in the 2024 wave).")
        if n_metrics < 20:
            notes.append(f"Only {n_metrics} of {len(MARKET_METRICS)} measures reported; gaps show as 'not surveyed'.")
        ctx = self.context[self.context.iso3 == iso3]
        v = self.visa
        scores = {}
        for s in SCORE_COMPONENTS:
            if ok(r.get(s)):
                n = int(self.mm[s].notna().sum())
                rank = int((self.mm[s] > r[s]).sum() + 1)
                scores[s] = {"value": int(r[s]), "rank": rank, "n": n,
                             "rank_min": int(r[s + "_rank_min"]), "rank_max": int(r[s + "_rank_max"]),
                             "n_weightings": int(r[s + "_n_weightings"])}
            else:
                scores[s] = None
        return {
            "iso3": iso3, "market": r["market"], "subregion": r["subregion"], "survey_year": year,
            "fresh": year >= 2024, "notes": notes,
            "kpis": self.kpis(r),
            "opportunities": self.opportunities(iso3, r),
            "risks": self.risks(iso3, r),
            "talking_points": self.talking_points(iso3, r),
            "context": [{"owner": c.owner, "date": c.date, "fact": c.fact, "source": c.source_name, "url": c.source_url}
                        for c in ctx.itertuples()],
            "local_data": self.sama if iso3 == "SAU" else None,
            "scores": scores,
            "region_line": f"CEMEA region (Visa, not {r['market']} alone): payments volume +{fmt(v['q_growth_constant'], 1)}% "
                           f"in the quarter to Sep 2026 vs +{fmt(v['q_visa_growth_constant'], 1)}% for Visa overall. "
                           f"Cash is {fmt(v['fy_cash_share'])}% of CEMEA Visa volume vs {fmt(v['fy_visa_cash_share'])}% Visa-wide.",
        }
