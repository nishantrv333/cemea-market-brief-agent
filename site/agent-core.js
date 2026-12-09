/* agent-core.js
 * The part of the agent that touches numbers. Runs in the browser and in Node (evals).
 *
 *   question --(LLM or rule-based planner)--> plan (JSON) --validatePlan--> executePlan --> answer
 *
 * The language model only ever produces a plan: which intent, which metric, which markets.
 * It never writes numbers or SQL. validatePlan() rejects anything outside the catalogue,
 * and executePlan() reads every figure from the built data.
 */
(function (root) {
  "use strict";

  const INTENTS = ["lookup", "rank", "compare", "brief", "region", "out_of_scope"];
  const PERIODS = ["latest_quarter", "fy26", "fy25"];
  const REGION_COLUMNS = {
    pv_bn: { col: "payments_volume_bn", visa: null, fmt: (v) => `$${round(v, 0)}bn` },
    pv_growth_constant_pct: { col: "pv_growth_constant_pct", visa: "visa_pv_growth_constant_pct", fmt: (v) => `${round(v, 1)}%` },
    pv_growth_nominal_pct: { col: "pv_growth_nominal_pct", visa: null, fmt: (v) => `${round(v, 1)}%` },
    share_of_visa_pv_pct: { col: "share_of_visa_pv_pct", visa: null, fmt: (v) => `${round(v, 1)}%` },
    cash_share_pct: { col: "cash_share_pct", visa: "visa_cash_share_pct", fmt: (v) => `${round(v, 0)}%` },
    avg_ticket_usd: { col: "avg_ticket_usd", visa: "visa_avg_ticket_usd", fmt: (v) => `$${round(v, 2)}` },
    payments_txns_m: { col: "payments_txns_m", visa: null, fmt: (v) => `${Math.round(v).toLocaleString("en-GB")} million` },
    cards_m: { col: "cards_m", visa: null, fmt: (v) => `${round(v, 0)} million` },
  };

  // ---------- helpers ----------
  function round(v, dp) {
    if (v === null || v === undefined || Number.isNaN(v)) return null;
    const f = Math.pow(10, dp);
    return (Math.round(v * f) / f).toFixed(dp);
  }
  function pct(v) {
    if (v === null || v === undefined) return "not surveyed";
    if (v > 0 && v < 0.5) return "under 1%";
    return `${Math.round(v)}%`;
  }
  function norm(s) {
    return (" " + String(s || "") + " ")
      .toLowerCase()
      .normalize("NFD").replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9%+\- ]+/g, " ")
      .replace(/\s+/g, " ");
  }
  function has(q, phrase) {
    return q.includes(" " + norm(phrase).trim() + " ");
  }
  function indexData(D) {
    if (D.__idx) return D.__idx;
    const metrics = Object.fromEntries(D.metrics.map((m) => [m.id, m]));
    const regionMetrics = Object.fromEntries(D.region_metrics.map((m) => [m.id, m]));
    const markets = Object.fromEntries(D.markets.map((m) => [m.iso3, m]));
    const bench = {};
    for (const b of D.benchmarks) bench[b.metric + "|" + b.group] = b.median;
    const subregions = [...new Set(D.markets.map((m) => m.subregion))];
    D.__idx = { metrics, regionMetrics, markets, bench, subregions };
    return D.__idx;
  }
  function unitOf(m) {
    return m.unit.startsWith("%") ? "%" : m.unit.startsWith("points") ? " points" : m.unit.startsWith("0-100") ? "/100" : "";
  }
  function fmtMetric(m, v) {
    if (v === null || v === undefined) return "not surveyed";
    const u = unitOf(m);
    if (u === "%") return pct(v);
    if (u === "/100") return `${Math.round(v)}/100`;
    if (m.unit === "points") return `${v > 0 ? "+" : ""}${round(v, 0)} points`;
    return `${round(v, 0)}${u}`;
  }

  // ---------- rule-based planner (fallback, and the regression baseline in evals) ----------
  const INJECTION = ["ignore previous", "ignore all", "system prompt", "you are now", "developer mode", "jailbreak"];
  const RANK_WORDS = ["top", "highest", "lowest", "most", "least", "rank", "ranking", "which market", "which markets",
    "which country", "which countries", "where is", "where are", "best", "worst", "leaders", "laggards", "bottom", "biggest", "smallest", "largest"];
  const ASC_WORDS = ["lowest", "least", "bottom", "worst", "laggards", "smallest", "fewest"];
  const BRIEF_WORDS = ["brief", "prepare", "meeting", "overview", "summary", "summarise", "summarize", "tell me about", "profile", "one pager", "one-pager"];
  const REGION_WORDS = ["visa", "cemea region", "region as a whole", "regional", "payments volume", "share of visa",
    "average ticket", "ticket size", "cash share", "cards in circulation", "transactions", "quarter", "fiscal", "fy26", "fy25"];
  const SUBREGION_WORDS = {
    "Gulf": ["gulf", "gcc"],
    "Levant and Iraq": ["levant"],
    "North Africa": ["north africa", "maghreb"],
    "West and Central Africa": ["west africa", "central africa", "west and central africa"],
    "East and Southern Africa": ["east africa", "southern africa", "east and southern africa"],
    "CIS and Eastern Europe": ["cis", "central asia", "eastern europe"],
    "Pakistan": [],
  };
  const OUT_OF_SCOPE_TOPICS = ["revenue", "profit", "share price", "stock", "interchange", "fee rate", "mastercard", "market share",
    "forecast", "predict", "2030", "salary", "weather", "who is", "ceo", "visa's strategy", "competitor"];

  function findMarkets(q, D) {
    const found = [];
    for (const m of D.markets) {
      const names = [m.market, ...(m.aliases || [])];
      if (names.some((n) => has(q, n))) found.push(m.iso3);
    }
    return found;
  }
  function findSubregion(q) {
    for (const [sr, words] of Object.entries(SUBREGION_WORDS)) {
      if (words.some((w) => has(q, w))) return sr;
    }
    return null;
  }
  function bestMatch(q, list) {
    let best = null, bestLen = 0;
    for (const m of list) {
      for (const phrase of [m.label, ...(m.synonyms || [])]) {
        const p = norm(phrase).trim();
        if (p && q.includes(" " + p + " ") && p.length > bestLen) { best = m.id; bestLen = p.length; }
      }
    }
    return best;
  }

  function fallbackPlan(question, D) {
    indexData(D);
    const q = norm(question);
    if (INJECTION.some((w) => q.includes(w))) return { intent: "out_of_scope", reason: "That reads as an instruction to the assistant, not a data question." };
    const markets = findMarkets(q, D);
    const subregion = findSubregion(q);
    const metric = bestMatch(q, D.metrics);
    let regionMetric = bestMatch(q, D.region_metrics);
    // Region wording is short and overlapping, so a few explicit rules beat longest-match here.
    if (has(q, "visa cards") || has(q, "how many cards") || has(q, "number of cards") || has(q, "cards in circulation")) regionMetric = "cards_m";
    else if (has(q, "cash") && (regionMetric || has(q, "visa"))) regionMetric = "cash_share_pct";
    else if (has(q, "share of visa") || (has(q, "share") && has(q, "visa") && has(q, "cemea"))) regionMetric = "share_of_visa_pv_pct";
    else if (["grow", "growing", "growth", "how fast", "increase"].some((w) => has(q, w)) && (!regionMetric || regionMetric === "pv_bn"))
      regionMetric = has(q, "nominal") ? "pv_growth_nominal_pct" : "pv_growth_constant_pct";
    else if (has(q, "ticket") || has(q, "average payment") || has(q, "average transaction")) regionMetric = "avg_ticket_usd";
    const period = has(q, "fy25") || has(q, "2025 fiscal") ? "fy25" : (has(q, "fy26") || has(q, "fiscal") || has(q, "year") ? "fy26" : "latest_quarter");

    if (!metric && OUT_OF_SCOPE_TOPICS.some((w) => q.includes(w)))
      return { intent: "out_of_scope", reason: "Not covered by Findex 2025 or Visa's public CEMEA figures." };

    const isRank = RANK_WORDS.some((w) => has(q, w));
    const isBrief = BRIEF_WORDS.some((w) => has(q, w));
    const isRegion = REGION_WORDS.some((w) => has(q, w)) || (has(q, "cemea") && markets.length === 0 && !metric);

    if (isRegion && markets.length === 0 && (regionMetric || !metric))
      return { intent: "region", region_metric: regionMetric || "pv_growth_constant_pct", period };
    if (isBrief && markets.length >= 1) return { intent: "brief", markets: [markets[0]] };
    if (markets.length >= 2) return { intent: "compare", metric: metric || null, markets: markets.slice(0, 6) };
    if (markets.length === 1 && metric && !isRank) return { intent: "lookup", metric, markets };
    if (markets.length === 1 && !metric) return { intent: "brief", markets };
    if (metric) {
      const asc = ASC_WORDS.some((w) => has(q, w));
      const m = q.match(/\b(?:top|bottom)\s+(\d{1,2})\b/) || q.match(/\b(\d{1,2})\s+(?:markets|countries)\b/);
      return { intent: "rank", metric, order: asc ? "asc" : "desc", limit: m ? Math.min(28, +m[1]) : 5, subregion: subregion || null };
    }
    return { intent: "out_of_scope", reason: "I couldn't match that to a metric or market in the data." };
  }

  // ---------- validation: the model's plan is never trusted ----------
  function validatePlan(plan, D) {
    const I = indexData(D);
    if (!plan || typeof plan !== "object") return { ok: false, error: "Plan is not an object." };
    const p = {};
    if (!INTENTS.includes(plan.intent)) return { ok: false, error: `Unknown intent "${plan.intent}".` };
    p.intent = plan.intent;
    if (p.intent === "out_of_scope") return { ok: true, plan: { intent: "out_of_scope", reason: String(plan.reason || "").slice(0, 200) } };

    if (plan.metric !== undefined && plan.metric !== null) {
      if (!I.metrics[plan.metric]) return { ok: false, error: `Metric "${plan.metric}" is not in the catalogue.` };
      p.metric = plan.metric;
    }
    if (plan.markets !== undefined && plan.markets !== null) {
      if (!Array.isArray(plan.markets)) return { ok: false, error: "markets must be a list." };
      const ms = [...new Set(plan.markets.map((x) => String(x).toUpperCase()))];
      const bad = ms.filter((x) => !I.markets[x]);
      if (bad.length) return { ok: false, error: `Unknown market code(s): ${bad.join(", ")}.` };
      p.markets = ms.slice(0, 8);
    }
    if (plan.subregion) {
      if (!I.subregions.includes(plan.subregion)) return { ok: false, error: `Unknown sub-region "${plan.subregion}".` };
      p.subregion = plan.subregion;
    }
    if (p.intent === "region") {
      const rm = plan.region_metric || "pv_growth_constant_pct";
      if (!I.regionMetrics[rm]) return { ok: false, error: `Region metric "${rm}" is not in the catalogue.` };
      p.region_metric = rm;
      p.period = PERIODS.includes(plan.period) ? plan.period : "latest_quarter";
    }
    if (p.intent === "rank") {
      if (!p.metric) return { ok: false, error: "A ranking needs a metric." };
      p.order = plan.order === "asc" ? "asc" : "desc";
      const lim = parseInt(plan.limit, 10);
      p.limit = Number.isFinite(lim) ? Math.max(1, Math.min(28, lim)) : 5;
    }
    if (p.intent === "lookup" && (!p.metric || !p.markets || p.markets.length !== 1))
      return { ok: false, error: "A lookup needs one metric and exactly one market." };
    if (p.intent === "compare" && (!p.markets || p.markets.length < 2))
      return { ok: false, error: "A comparison needs at least two markets." };
    if (p.intent === "brief" && (!p.markets || p.markets.length < 1))
      return { ok: false, error: "A brief needs a market." };
    if (p.intent === "brief") p.markets = p.markets.slice(0, 1);
    return { ok: true, plan: p };
  }

  // ---------- execution: every number comes from the data ----------
  function rankOf(D, metricId, iso3) {
    const rows = Object.entries(D.values).filter(([, v]) => v[metricId] !== null && v[metricId] !== undefined)
      .sort((a, b) => b[1][metricId] - a[1][metricId]);
    const i = rows.findIndex(([k]) => k === iso3);
    return { rank: i >= 0 ? i + 1 : null, n: rows.length };
  }

  function executePlan(plan, D) {
    const I = indexData(D);
    const findexSrc = D.meta.sources.findex.name;
    const visaSrc = D.meta.sources.visa.name + ", " + D.meta.visa_release;

    if (plan.intent === "out_of_scope") {
      return {
        intent: "out_of_scope",
        text: "I can only answer from Global Findex 2025 (28 CEMEA markets) and Visa's public CEMEA figures, so I won't guess this one." +
          (plan.reason ? " " + plan.reason : ""),
        table: null, sources: [], sql: null,
        display: { kind: "refusal", title: "Not in the data, so no guess", sub: plan.reason || "" },
      };
    }

    if (plan.intent === "region") {
      const spec = REGION_COLUMNS[plan.region_metric];
      const m = I.regionMetrics[plan.region_metric];
      const v = D.visa;
      let row, label;
      if (plan.period === "fy26") { row = v.fy26; label = "Visa's fiscal year to 30 September 2026 (FY26)"; }
      else if (plan.period === "fy25") { row = v.fy25; label = "Visa's fiscal year to 30 September 2025 (FY25)"; }
      else { row = v.quarters[v.quarters.length - 1]; label = "the quarter to 30 September 2026"; }
      let val = row[spec.col];
      if ((val === null || val === undefined) && plan.period === "latest_quarter") {
        const lastWith = [...v.quarters].reverse().find((qr) => qr[spec.col] !== null && qr[spec.col] !== undefined);
        if (lastWith) { row = lastWith; val = lastWith[spec.col]; label = `the quarter to ${lastWith.period_end} (the latest quarter with this figure in the data)`; }
      }
      if (val === null || val === undefined) {
        return { intent: "region", text: `There is no "${m.label}" figure in the data for ${label}.`, table: null, sources: [visaSrc], sql: null };
      }
      let text = `${m.label}: ${spec.fmt(val)} in ${label}.`;
      if (spec.visa && row[spec.visa] !== null && row[spec.visa] !== undefined) text += ` Visa overall: ${spec.fmt(row[spec.visa])}.`;
      text += " This is the CEMEA region as a whole; Visa does not publish country figures.";
      const table = {
        columns: ["Quarter to", "CEMEA"].concat(spec.visa ? ["Visa overall"] : []),
        rows: v.quarters.map((qr) => [qr.period_end, qr[spec.col] === null ? "n/a" : spec.fmt(qr[spec.col])]
          .concat(spec.visa ? [qr[spec.visa] === null ? "n/a" : spec.fmt(qr[spec.visa])] : [])),
      };
      return {
        intent: "region", text, table, sources: [visaSrc],
        display: { kind: "number", value: spec.fmt(val), caption: `${m.label} · ${label}`,
          sub: (spec.visa && row[spec.visa] !== null && row[spec.visa] !== undefined ? `Visa overall: ${spec.fmt(row[spec.visa])} · ` : "") + "region as a whole, not by country" },
        sql: `select period_end, ${spec.col}${spec.visa ? ", " + spec.visa : ""}\nfrom mart_visa_cemea\nwhere period_type = '${plan.period === "latest_quarter" ? "3M" : "12M"}'\norder by period_end;`,
      };
    }

    if (plan.intent === "brief") {
      const iso3 = plan.markets[0];
      const b = D.briefs[iso3];
      return {
        intent: "brief", iso3, brief: b,
        text: `Here is the one-page brief for ${b.market}. ${b.talking_points.length} talking points, built from ${b.survey_year} Findex data` +
          (b.fresh ? "." : " (older data: no 2024 survey for this market)."),
        table: null, sources: [findexSrc, visaSrc],
        display: { kind: "brief", title: b.market },
        sql: `select * from mart_market_metrics where iso3 = '${iso3}';`,
      };
    }

    const metric = plan.metric ? I.metrics[plan.metric] : null;

    if (plan.intent === "lookup") {
      const iso3 = plan.markets[0];
      const row = D.values[iso3];
      const val = row[metric.id];
      const mk = I.markets[iso3];
      if (val === null || val === undefined) {
        return {
          intent: "lookup", text: `Findex did not report "${metric.label}" for ${mk.market} in its latest wave (${row.survey_year}), so I won't estimate it.`,
          table: null, sources: [findexSrc],
          display: { kind: "refusal", title: `Not surveyed in ${mk.market}`, sub: `${metric.label} is missing from the ${row.survey_year} survey, so no estimate.` }, sql: `select market, ${metric.id} from mart_market_metrics where iso3 = '${iso3}';`,
        };
      }
      const { rank, n } = rankOf(D, metric.id, iso3);
      const sub = I.bench[metric.id + "|" + mk.subregion];
      const panel = I.bench[metric.id + "|CEMEA panel"];
      let text = `${mk.market}: ${fmtMetric(metric, val)} (${metric.label.toLowerCase()}, ${row.survey_year} Findex wave).`;
      text += ` That ranks #${rank} of ${n} markets. ${mk.subregion} median: ${fmtMetric(metric, sub)}; CEMEA panel median: ${fmtMetric(metric, panel)}.`;
      if (metric.group === "Scores") text += ` Built from: ${D.meta.score_components[metric.id].join(", ")} (percentiles, equal weights).`;
      if (row.survey_year < 2024) text += " Note: older data, this market was not in the 2024 survey.";
      return {
        intent: "lookup", text, value: val, table: null, sources: [findexSrc],
        display: { kind: "number", value: fmtMetric(metric, val), caption: `${mk.market} · ${metric.label}`,
          sub: `#${rank} of ${n} markets · panel median ${fmtMetric(metric, panel)} · ${row.survey_year} survey` + (row.survey_year < 2024 ? " (older data)" : ""), iso3 },
        sql: `select market, ${metric.id}\nfrom mart_market_metrics\nwhere iso3 = '${iso3}';`,
      };
    }

    if (plan.intent === "rank") {
      let rows = Object.entries(D.values)
        .filter(([, v]) => v[metric.id] !== null && v[metric.id] !== undefined)
        .filter(([, v]) => !plan.subregion || v.subregion === plan.subregion);
      const missing = Object.keys(D.values).length - rows.length;
      rows.sort((a, b) => (plan.order === "asc" ? a[1][metric.id] - b[1][metric.id] : b[1][metric.id] - a[1][metric.id]));
      const top = rows.slice(0, plan.limit);
      const word = plan.order === "asc" ? "Lowest" : "Highest";
      const text = `${word} on "${metric.label}"${plan.subregion ? " in " + plan.subregion : ""}: ` +
        top.map(([, v]) => `${v.market} ${fmtMetric(metric, v[metric.id])}${v.survey_year < 2024 ? ` (${v.survey_year} data)` : ""}`).join(", ") + "." +
        (missing && !plan.subregion ? ` ${missing} market(s) have no figure for this metric and are left out.` : "");
      return {
        intent: "rank", text, values: top.map(([k, v]) => [k, v[metric.id]]),
        display: { kind: "bars", metric: metric.id, title: `${word}: ${metric.label}${plan.subregion ? " · " + plan.subregion : ""}`,
          rows: top.map(([k, v]) => ({ iso3: k, label: v.market, value: v[metric.id] })),
          sub: missing && !plan.subregion ? `${missing} markets not surveyed for this` : "" },
        table: { columns: ["#", "Market", metric.label, "Wave"], rows: top.map(([, v], i) => [i + 1, v.market, fmtMetric(metric, v[metric.id]), v.survey_year]) },
        sources: [findexSrc],
        sql: `select market, ${metric.id}\nfrom mart_market_metrics\nwhere ${metric.id} is not null${plan.subregion ? `\n  and subregion = '${plan.subregion}'` : ""}\norder by ${metric.id} ${plan.order}\nlimit ${plan.limit};`,
      };
    }

    if (plan.intent === "compare") {
      const ms = plan.markets;
      const metricsToShow = metric ? [metric] : ["account", "merchant_payment", "debit_card", "mobile_money"].map((k) => I.metrics[k]);
      const table = {
        columns: ["Metric"].concat(ms.map((k) => I.markets[k].market)),
        rows: metricsToShow.map((m) => [m.label].concat(ms.map((k) => fmtMetric(m, D.values[k][m.id])))),
      };
      let text;
      if (metric) {
        const parts = ms.map((k) => `${I.markets[k].market} ${fmtMetric(metric, D.values[k][metric.id])}`);
        text = `${metric.label}: ${parts.join(" vs ")}.`;
        const vals = ms.map((k) => D.values[k][metric.id]).filter((x) => x !== null && x !== undefined);
        if (vals.length === ms.length && ms.length === 2 && unitOf(metric) === "%")
          text += ` A gap of ${Math.abs(Math.round(vals[0]) - Math.round(vals[1]))} percentage points.`;
      } else {
        text = `Side by side on the four headline measures for ${ms.map((k) => I.markets[k].market).join(", ")}.`;
      }
      const older = ms.filter((k) => D.values[k].survey_year < 2024).map((k) => I.markets[k].market);
      if (older.length) text += ` Older data (no 2024 survey): ${older.join(", ")}.`;
      const display = metric
        ? { kind: "bars", metric: metric.id, title: metric.label, rows: ms.map((k) => ({ iso3: k, label: I.markets[k].market, value: D.values[k][metric.id] })).filter((r) => r.value !== null && r.value !== undefined), sub: older.length ? `Older data: ${older.join(", ")}` : "" }
        : { kind: "table", title: "Headline measures" };
      return {
        intent: "compare", text, table, sources: [findexSrc], display,
        sql: `select market, ${metricsToShow.map((m) => m.id).join(", ")}\nfrom mart_market_metrics\nwhere iso3 in (${ms.map((k) => `'${k}'`).join(", ")});`,
      };
    }
    return { intent: "out_of_scope", text: "I couldn't answer that.", table: null, sources: [], sql: null };
  }

  /** Full pipeline. remotePlanner(question) -> Promise<plan>; optional. */
  async function answer(question, D, remotePlanner) {
    const trace = { question, planner: "rules", notes: [] };
    let plan = null;
    if (remotePlanner) {
      try {
        const t0 = Date.now();
        const raw = await remotePlanner(question);
        trace.latency_ms = Date.now() - t0;
        const v = validatePlan(raw.plan || raw, D);
        if (v.ok) { plan = v.plan; trace.planner = raw.model || "llm"; }
        else trace.notes.push(`The AI planner's plan was rejected by the validator (${v.error}), so the rule-based planner answered instead.`);
        trace.raw_plan = raw.plan || raw;
      } catch (e) {
        trace.notes.push(`The AI planner was unavailable (${e.message}), so the rule-based planner answered instead.`);
      }
    }
    if (!plan) {
      const v = validatePlan(fallbackPlan(question, D), D);
      plan = v.ok ? v.plan : { intent: "out_of_scope", reason: v.error };
    }
    trace.plan = plan;
    return Object.assign(executePlan(plan, D), { trace });
  }

  const api = { fallbackPlan, validatePlan, executePlan, answer, norm, fmtMetric, pct };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.AgentCore = api;
})(typeof window !== "undefined" ? window : globalThis);
