/* app.js: renders the page from window.__DATA__ (built by pipeline/build.py). */
(function () {
  "use strict";
  const D = window.__DATA__;
  const CFG = window.AGENT_CONFIG || { url: "" };
  const REPO = "https://github.com/nishantrv333/cemea-market-brief-agent";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const M = Object.fromEntries(D.metrics.map((m) => [m.id, m]));
  const MK = Object.fromEntries(D.markets.map((m) => [m.iso3, m]));
  const bench = {};
  D.benchmarks.forEach((b) => { bench[b.metric + "|" + b.group] = b.median; });
  const pct = AgentCore.pct;
  const fmtM = (id, v) => AgentCore.fmtMetric(M[id], v);
  const SUBS = [...new Set(D.markets.map((m) => m.subregion))];
  const KEY_METRICS = ["merchant_payment", "account", "debit_card", "mobile_money", "cash_habit", "activation_gap", "wage_gap", "scam_contact", "smartphone", "headroom_score"];
  const CHIP = {
    merchant_payment: "Digital shop payments", account: "Account ownership", debit_card: "Debit cards", mobile_money: "Mobile money",
    cash_habit: "Cash out of habit", activation_gap: "Accounts not used at shops", wage_gap: "Wages outside accounts",
    scam_contact: "Scam calls or SMS", smartphone: "Smartphones", headroom_score: "Headroom score",
  };
  const SCORE_LABEL = { headroom_score: "Headroom", readiness_score: "Digital readiness", risk_score: "Fraud and trust exposure" };
  const COMP_LABEL = {
    activation_gap: "Accounts not used at shops", cash_habit: "Cash out of habit", wage_gap: "Wages outside accounts",
    smartphone: "Smartphone ownership", digital_account: "Digitally enabled accounts", made_digital_payment: "Made a digital payment",
    scam_contact: "Scam calls or SMS", scam_paid: "Sent money to scams", distrust_digital: "Distrust of digital payments", phone_locked: "Phones without a lock",
  };
  const state = { tab: "brief", iso3: "KEN", metric: "merchant_payment", sub: "All", moe: false, weights: {} };

  function toast(msg) { const t = $("toast"); t.textContent = msg; t.classList.add("on"); setTimeout(() => t.classList.remove("on"), 1800); }
  const isPct = (id) => M[id] && M[id].unit === "% of adults";
  const moeOf = (v) => (v === null || v === undefined ? null : Math.round(1.96 * Math.sqrt((v / 100) * (1 - v / 100) / D.meta.findex_sample) * 1000) / 10);

  // ---------------- routing ----------------
  function go(tab, arg, push = true) {
    state.tab = tab;
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("hidden", v.id !== "view-" + tab));
    document.querySelectorAll(".tab").forEach((t) => t.setAttribute("aria-selected", t.dataset.tab === tab ? "true" : "false"));
    if (tab === "brief") renderBrief(arg && MK[arg] ? arg : state.iso3);
    if (tab === "compare") { if (arg && M[arg]) state.metric = arg; renderCompare(); }
    if (tab === "region") renderRegion();
    const hash = "#" + tab + (tab === "brief" ? "/" + state.iso3 : tab === "compare" ? "/" + state.metric : "");
    if (push && location.hash !== hash) history.replaceState(null, "", hash);
  }
  function fromHash() {
    const [tab, arg] = location.hash.replace("#", "").split("/");
    return ["brief", "ask", "compare", "region", "how"].includes(tab) ? [tab, arg] : ["brief", "KEN"];
  }

  // ---------------- brief ----------------
  function renderPicker() {
    $("subregions").innerHTML = ["All"].concat(SUBS).map((s) => `<button type="button" class="pill quiet" data-sub="${esc(s)}" aria-pressed="${s === state.sub}">${esc(s)}</button>`).join("");
    $("subregions").querySelectorAll("button").forEach((b) => b.onclick = () => { state.sub = b.dataset.sub; renderPicker(); });
    const ms = D.markets.filter((m) => state.sub === "All" || m.subregion === state.sub);
    $("markets").innerHTML = ms.map((m) => {
      const old = D.values[m.iso3].survey_year < 2024;
      return `<button type="button" class="pill" data-iso="${m.iso3}" aria-pressed="${m.iso3 === state.iso3}" title="${old ? "Older survey data (" + D.values[m.iso3].survey_year + ")" : esc(m.subregion)}">${old ? '<span class="old"></span>' : ""}${esc(m.market)}</button>`;
    }).join("");
    $("markets").querySelectorAll("button").forEach((b) => b.onclick = () => go("brief", b.dataset.iso));
  }

  function dotStrip(v, peer, panel) {
    const x = (p) => 4 + (Math.max(0, Math.min(100, p)) / 100) * 192;
    let s = `<svg viewBox="0 0 200 18" role="img" aria-label="Compared with peers" style="width:100%;height:18px;margin-top:8px;display:block">
      <rect x="4" y="7" width="192" height="4" rx="2" fill="var(--grid)"></rect>`;
    if (peer !== null && peer !== undefined) s += `<rect x="${x(peer) - 1}" y="2" width="2" height="14" fill="var(--faint)"><title>Sub-region median ${pct(peer)}</title></rect>`;
    if (panel !== null && panel !== undefined) s += `<rect x="${x(panel) - 1}" y="2" width="2" height="14" fill="var(--navy)"><title>Panel median ${pct(panel)}</title></rect>`;
    if (v !== null && v !== undefined) s += `<circle cx="${x(v)}" cy="9" r="6" fill="var(--s1)" stroke="#fff" stroke-width="2"><title>This market ${pct(v)}</title></circle>`;
    return s + "</svg>";
  }

  function rowsHtml(rows, kind) {
    return rows.map((r) => {
      const v = r.value, unit = r.unit === "pts" ? " pts" : "%";
      const inverted = r.metric === "phone_locked";
      const tick = r.panel_median !== null && r.panel_median !== undefined ? `<span class="tick" style="left:${Math.min(100, r.panel_median)}%" title="Panel median"></span>` : "";
      return `<div class="r" title="Panel median ${Math.round(r.panel_median)}${unit.trim() === "pts" ? " points" : "%"}">
        <span class="t">${esc(r.label)}${inverted ? ' <span class="small">(higher is safer)</span>' : ""}</span><span class="val">${v > 0 && v < 0.5 ? "<1" : Math.round(v)}${unit}</span>
        <span class="track"><span class="fill ${kind === "risk" ? "risk" : ""}" style="width:${Math.min(100, Math.max(0, v))}%"></span>${tick}</span></div>`;
    }).join("");
  }

  function renderBrief(iso3) {
    state.iso3 = iso3;
    renderPicker();
    const b = D.briefs[iso3];
    const kpis = b.kpis.map((k) => `<div class="kpi"><div class="label">${esc(k.label)}</div>
      ${k.value === null ? `<div class="v"><span class="na">Not surveyed</span></div>` : `<div class="v">${pct(k.value)} <small>±${Math.round(k.moe)}</small></div>`}
      ${k.change !== null ? `<div class="chg">${k.change >= 0 ? "▲" : "▼"} ${Math.abs(Math.round(k.change))} pts since ${k.prev_year}</div>` : `<div class="chg">&nbsp;</div>`}
      ${dotStrip(k.value, k.subregion_median, k.panel_median)}</div>`).join("");
    const scores = Object.keys(SCORE_LABEL).map((id) => {
      const s = b.scores[id];
      if (!s) return `<div class="score"><div class="label">${SCORE_LABEL[id]}</div><div class="v"><small>Not enough data</small></div></div>`;
      const stable = s.rank_min === s.rank_max ? `Stays #${s.rank} under every weighting` : `#${s.rank_min}–${s.rank_max} if weights change`;
      return `<div class="score" title="Average percentile of: ${D.meta.score_components[id].map((c) => COMP_LABEL[c]).join(", ")}. Tested across ${s.n_weightings} weightings.">
        <div class="label">${SCORE_LABEL[id]}</div><div class="v">${s.value}<small>/100 · #${s.rank} of ${s.n}</small></div>
        <div class="meter"><span style="width:${s.value}%"></span></div><div class="small">${stable}</div></div>`;
    }).join("");
    const qs = b.talking_points.map((t, i) => `<div class="q"><div class="n">${i + 1}</div><div class="tt">${esc(t.title)}</div><div class="ev">${esc(t.evidence)}</div>
      ${t.context ? `<div class="ctx">${esc(t.context.owner === "Mastercard" ? "Competitor live" : "Already live")} since ${esc(t.context.date)} · <a href="${esc(t.context.url)}" target="_blank" rel="noopener">source</a></div>` : ""}
      <div class="ask"><b>Ask:</b> ${esc(t.ask)}</div></div>`).join("");
    const facts = b.context.length
      ? `<ul class="facts">${b.context.map((c) => `<li><span class="when">${esc(c.date)}</span><span>${esc(c.fact)} <a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.source)}</a>${c.owner === "Mastercard" ? " · competitor" : ""}</span></li>`).join("")}</ul>`
      : `<p class="small" style="margin:0">Not tracked here for ${esc(b.market)}. Check recent card and wallet launches before the meeting.</p>`;
    const local = b.local_data ? `<div class="card soft mt"><h3>Central bank data · ${esc(b.local_data.month_label)}</h3>
      <div class="grid g3">
        <div class="stat"><div class="label">Cash share of consumer spending</div><div class="v">${Math.round(b.local_data.cash_share)}%</div><div class="n2">ATM withdrawals vs card payments in shops and online. ${Math.round(b.local_data.cash_share_prev_year)}% a year earlier</div></div>
        <div class="stat"><div class="label">Phones' share of contactless sales</div><div class="v">${Math.round(b.local_data.mobile_share_of_contactless)}%</div><div class="n2">Phone wallets now beat tapped cards</div></div>
        <div class="stat"><div class="label">mada online sales</div><div class="v">SAR ${b.local_data.mada_ecom_sar_bn}bn</div><div class="n2">+${Math.round(b.local_data.mada_ecom_yoy)}% year on year</div></div>
      </div><div class="chart mt" id="sama-chart"></div><p class="sources" style="margin-top:4px">${esc(b.local_data.source)}.</p></div>` : "";

    $("brief").innerHTML = `
      <div class="b-head">
        <div><h2>${esc(b.market)}</h2><div class="small">${esc(b.subregion)} · ranked against ${D.meta.n_markets} CEMEA markets</div></div>
        <div class="pills no-print" style="align-items:center">
          <span class="badge ${b.fresh ? "" : "old"}">${b.fresh ? "Findex 2024 survey" : "Older data · " + b.survey_year}</span>
          <button class="btn sm" type="button" id="copy">Copy</button><button class="btn sm" type="button" id="print">Print / PDF</button>
        </div>
      </div>
      ${b.notes.map((n) => `<p class="note">${esc(n)}</p>`).join("")}
      <div class="grid g4">${kpis}</div>
      <div class="dots-legend"><span><i class="i-dot"></i>${esc(b.market)}</span><span><i class="i-peer"></i>Sub-region median</span><span><i class="i-panel"></i>Panel median</span><span>± survey margin (about 1,000 adults surveyed)</span></div>

      <h3 class="mt">Questions for the bank</h3>
      <div class="qs">${qs}</div>

      <div class="grid g2 mt">
        <div><h3>Where the headroom is</h3><p class="rows-legend">Grey tick = panel median</p><div class="rows">${b.opportunities.length ? rowsHtml(b.opportunities, "opp") : '<p class="small">Not enough survey data.</p>'}</div></div>
        <div><h3>Risk lens</h3><p class="rows-legend">Grey tick = panel median</p><div class="rows">${b.risks.length ? rowsHtml(b.risks, "risk") : '<p class="small">Scam and phone-safety questions were not asked here. Use the bank\'s own fraud data.</p>'}</div></div>
      </div>

      <div class="grid g3 mt">${scores}</div>
      ${local}
      <div class="grid g2 mt">
        <div><h3>Already in market</h3>${facts}</div>
        <div class="locked"><div class="label">Internal data · not connected in this public demo</div>
          <div class="ph"><div><b>— —</b>Active Visa cards</div><div><b>— —</b>Visa share of card spend</div><div><b>— —</b>Cash share, this market</div><div><b>— —</b>Cards in phone wallets</div></div></div>
      </div>
      <p class="regionline mt">${esc(b.region_line)}</p>
      <p class="sources">Sources: World Bank Global Findex 2025 (${b.survey_year} survey); Visa Operational Performance Data Q4 FY26${b.local_data ? "; SAMA" : ""}. Scores rank markets within this panel; they are not forecasts. Code computed every figure; no AI wrote these numbers.</p>`;

    $("copy").onclick = async () => { try { await navigator.clipboard.writeText(briefText(iso3)); toast("Brief copied"); } catch { toast("Copy blocked by the browser"); } };
    $("print").onclick = () => window.print();
    if (b.local_data) {
      const s = b.local_data.series;
      Charts.line($("sama-chart"), {
        labels: s.map((r) => { const [y, m] = r.month.split("-"); return ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+m - 1] + " " + y.slice(2); }),
        series: [{ name: "Cash share", color: "var(--s1)", values: s.map((r) => r.cash_share) }],
        fmt: (v, axis) => (axis ? Math.round(v) + "%" : v.toFixed(1) + "%"), height: 170, labelEvery: 4,
      });
    }
    if (state.tab === "brief" && location.hash !== "#brief/" + iso3) history.replaceState(null, "", "#brief/" + iso3);
  }

  function briefText(iso3) {
    const b = D.briefs[iso3];
    const L = [`${b.market}: payments brief (${b.subregion})`, `Global Findex ${b.survey_year} survey; Visa CEMEA figures to Sep 2026`, ""];
    b.notes.forEach((n) => L.push("Note: " + n));
    b.kpis.forEach((k) => L.push(`- ${k.label}: ${pct(k.value)}${k.moe ? " (±" + Math.round(k.moe) + ")" : ""}, panel median ${pct(k.panel_median)}`));
    L.push("", "Questions for the bank");
    b.talking_points.forEach((t, i) => L.push(`${i + 1}. ${t.title}. ${t.evidence} Ask: ${t.ask}`));
    L.push("", "Headroom");
    b.opportunities.forEach((r) => L.push(`- ${r.label}: ${Math.round(r.value)}${r.unit === "pts" ? " pts" : "%"}`));
    if (b.risks.length) { L.push("", "Risk"); b.risks.forEach((r) => L.push(`- ${r.label}: ${Math.round(r.value)}%`)); }
    L.push("", b.region_line, "", location.href.split("#")[0] + "#brief/" + iso3);
    return L.join("\n");
  }

  // ---------------- compare ----------------
  function rankPct(map) {
    const entries = Object.entries(map).filter(([, v]) => v !== null && v !== undefined).sort((a, b) => a[1] - b[1]);
    const n = entries.length, out = {};
    let i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && entries[j + 1][1] === entries[i][1]) j++;
      const avg = (i + j + 2) / 2;
      for (let k = i; k <= j; k++) out[entries[k][0]] = avg / n;
      i = j + 1;
    }
    return { out, n };
  }
  function customScore(id, weights) {
    const comps = D.meta.score_components[id], dirs = D.meta.score_directions[id];
    const pcts = comps.map((c, i) => {
      const { out, n } = rankPct(Object.fromEntries(Object.entries(D.values).map(([k, v]) => [k, v[c]])));
      if (dirs[i] < 0) for (const k in out) out[k] = 1 - out[k] + 1 / n;
      return out;
    });
    const active = weights.filter((w) => w > 0).length;
    const res = {};
    for (const iso3 of Object.keys(D.values)) {
      let num = 0, den = 0, avail = 0;
      comps.forEach((c, i) => { if (weights[i] > 0 && pcts[i][iso3] !== undefined) { num += pcts[i][iso3] * weights[i]; den += weights[i]; avail++; } });
      res[iso3] = den > 0 && avail >= Math.min(2, active) ? Math.round((num / den) * 100) : null;
    }
    return res;
  }

  function metricPills() {
    const pill = (id) => `<button type="button" class="pill" data-m="${id}" aria-pressed="${id === state.metric}">${esc(CHIP[id] || M[id].label)}</button>`;
    $("metrics").innerHTML = KEY_METRICS.map(pill).join("");
    $("metrics-all").innerHTML = D.metrics.filter((m) => !KEY_METRICS.includes(m.id)).map((m) => pill(m.id)).join("");
    document.querySelectorAll("[data-m]").forEach((b) => b.onclick = () => { state.metric = b.dataset.m; go("compare", state.metric); });
  }

  function renderCompare() {
    metricPills();
    const id = state.metric, m = M[id], isScore = !!SCORE_LABEL[id];
    let values = Object.fromEntries(Object.entries(D.values).map(([k, v]) => [k, v[id]]));
    // weights
    if (isScore) {
      const comps = D.meta.score_components[id];
      const w = state.weights[id] || comps.map(() => 1);
      state.weights[id] = w;
      $("weights").innerHTML = `<div class="weights">${comps.map((c, i) => `<label>${esc(COMP_LABEL[c])} <span class="w" id="w${i}">×${w[i]}</span>
          <input type="range" min="0" max="3" step="1" value="${w[i]}" data-i="${i}" aria-label="Weight for ${esc(COMP_LABEL[c])}"></label>`).join("")}
        <div style="align-self:end"><button class="btn sm" type="button" id="wreset">Reset weights</button></div></div>`;
      $("weights").querySelectorAll("input").forEach((inp) => inp.oninput = () => { state.weights[id][+inp.dataset.i] = +inp.value; renderCompare(); });
      $("wreset").onclick = () => { state.weights[id] = comps.map(() => 1); renderCompare(); };
      if (w.some((x) => x !== 1)) values = customScore(id, w);
    } else {
      $("weights").innerHTML = "";
    }
    const rows = Object.entries(values).filter(([, v]) => v !== null && v !== undefined).sort((a, b) => b[1] - a[1]);
    const missing = Object.entries(values).filter(([, v]) => v === null || v === undefined).map(([k]) => D.values[k].market);
    const panel = isScore && state.weights[id].some((x) => x !== 1) ? null : bench[id + "|CEMEA panel"];
    $("cmp-title").textContent = m.label + (isScore && state.weights[id].some((x) => x !== 1) ? " (your weights)" : "");
    $("cmp-sub").textContent = isScore ? "0-100 · average percentile of its parts · drag the sliders to test the ranking" : `${m.unit} · Findex 2025`;
    $("moe-switch").classList.toggle("hidden", !isPct(id));
    const showMoe = state.moe && isPct(id);
    Charts.bars($("cmp-chart"), {
      rows: rows.map(([k, v]) => {
        const mv = isPct(id) ? moeOf(v) : null;
        return {
          label: D.values[k].market + (D.values[k].survey_year < 2024 ? ` (${D.values[k].survey_year})` : ""), value: v, moe: mv, highlight: k === state.iso3,
          tip: `<b>${esc(D.values[k].market)}</b><br>${esc(m.label)}: <b>${fmtM(id, v)}</b>${mv ? ` ±${Math.round(mv)}` : ""}<br><span style="color:var(--muted)">Tap to open the brief</span>`,
          onClick: () => go("brief", k),
        };
      }),
      fmt: (v) => (isScore ? String(Math.round(v)) : fmtM(id, v)), whiskers: showMoe,
      refLine: panel !== undefined && panel !== null ? { value: panel, label: `Median ${fmtM(id, panel)}` } : null,
    });
    $("cmp-missing").textContent = (missing.length ? `Not surveyed: ${missing.join(", ")}. ` : "") + (showMoe ? "Bars whose ranges overlap may not really differ." : "");
    $("cmp-table").innerHTML = `<table class="data"><thead><tr><th>#</th><th>Market</th><th>${esc(m.label)}</th></tr></thead><tbody>` +
      rows.map(([k, v], i) => `<tr><td>${i + 1}</td><td>${esc(D.values[k].market)}</td><td>${fmtM(id, v)}</td></tr>`).join("") + "</tbody></table>";
  }

  // ---------------- region ----------------
  let regionDrawn = false;
  function renderRegion() {
    const fy = D.visa.fy26;
    const tile = (label, value, note) => `<div class="card stat"><div class="label">${label}</div><div class="v">${value}</div><div class="n2">${note}</div></div>`;
    $("tiles").innerHTML =
      tile("Payments volume, FY26", "$" + Math.round(fy.payments_volume_bn).toLocaleString("en-GB") + "bn", `+${fy.pv_growth_constant_pct.toFixed(1)}% vs +${fy.visa_pv_growth_constant_pct.toFixed(1)}% for Visa overall`) +
      tile("Share of Visa volume", fy.share_of_visa_pv_pct.toFixed(1) + "%", "CEMEA's slice of Visa worldwide") +
      tile("Cash withdrawals", Math.round(fy.cash_share_pct) + "%", `of CEMEA Visa volume, vs ${Math.round(fy.visa_cash_share_pct)}% Visa-wide`) +
      tile("Average payment", "$" + fy.avg_ticket_usd.toFixed(0), `vs $${fy.visa_avg_ticket_usd.toFixed(0)} Visa-wide`);
    const qs = D.visa.quarters;
    const ql = (iso) => { const [y, mo] = iso.split("-"); return ({ "03": "Mar", "06": "Jun", "09": "Sep", "12": "Dec" })[mo] + " " + y.slice(2); };
    Charts.line($("q-chart"), {
      labels: qs.map((q) => ql(q.period_end)),
      series: [{ name: "CEMEA", color: "var(--s1)", values: qs.map((q) => q.pv_growth_constant_pct) }, { name: "Visa overall", color: "var(--s2)", values: qs.map((q) => q.visa_pv_growth_constant_pct) }],
      fmt: (v, axis) => (axis ? Math.round(v) + "%" : v.toFixed(1) + "%"),
    });
    $("q-table").innerHTML = `<table class="data"><thead><tr><th>Quarter to</th><th>CEMEA</th><th>Visa overall</th><th>CEMEA volume</th></tr></thead><tbody>` +
      qs.map((q) => `<tr><td>${q.period_end}</td><td>${q.pv_growth_constant_pct.toFixed(1)}%</td><td>${q.visa_pv_growth_constant_pct.toFixed(1)}%</td><td>$${q.payments_volume_bn}bn</td></tr>`).join("") + "</tbody></table>";
    const regs = D.visa.regions.filter((r) => r.period_type === "12M").sort((a, b) => b.pv_growth_constant_pct - a.pv_growth_constant_pct);
    Charts.bars($("r-chart"), {
      rows: regs.map((r) => ({ label: r.region, value: r.pv_growth_constant_pct, highlight: r.region === "CEMEA", tip: `<b>${esc(r.region)}</b><br>${r.pv_growth_constant_pct.toFixed(1)}% growth · $${Math.round(r.payments_volume_bn).toLocaleString("en-GB")}bn` })),
      fmt: (v) => v.toFixed(1) + "%", labelWidth: 100, rowH: 28,
    });
    $("r-table").innerHTML = `<table class="data"><thead><tr><th>Region</th><th>Growth (constant USD)</th><th>Payments volume</th></tr></thead><tbody>` +
      regs.map((r) => `<tr><td>${esc(r.region)}</td><td>${r.pv_growth_constant_pct.toFixed(1)}%</td><td>$${Math.round(r.payments_volume_bn).toLocaleString("en-GB")}bn</td></tr>`).join("") + "</tbody></table>";
    $("region-source").innerHTML = `Source: <a href="${D.meta.sources.visa.urls[0]}" target="_blank" rel="noopener">Visa Operational Performance Data, Q4 FY26</a>. Visa restated ${D.visa.revisions.length} figures between its Q3 and Q4 releases; this page uses the latest. Fiscal year ends 30 September.`;
    regionDrawn = true;
  }

  // ---------------- ask ----------------
  const EXAMPLES = ["Where are phone scams most common?", "Prepare me for a meeting with a bank in Egypt", "Compare Nigeria, Ghana and Kenya",
    "Which markets pay cash out of habit the most?", "How fast is CEMEA payments volume growing?", "What is Visa's revenue in Saudi Arabia?"];
  let remotePlanner = null;
  async function checkPlanner() {
    const off = (why) => { $("status").innerHTML = `<span class="dot warn"></span>${esc(why)} The rule-based planner is answering.`; };
    if (!CFG.url) return off("AI planner not connected.");
    try {
      const ctl = new AbortController(); setTimeout(() => ctl.abort(), 6000);
      const j = await (await fetch(CFG.url.replace(/\/$/, "") + "/health", { signal: ctl.signal })).json();
      remotePlanner = async (question) => {
        const c2 = new AbortController(); setTimeout(() => c2.abort(), 12000);
        const res = await fetch(CFG.url.replace(/\/$/, "") + "/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question }), signal: c2.signal });
        // Keep the status line honest: /health can be fine while a plan call fails (for example, the model's daily limit).
        if (!res.ok) { off("AI planner unavailable right now (it may have hit its free daily limit)."); throw new Error("planner returned " + res.status); }
        online();
        return res.json();
      };
      const online = () => { $("status").innerHTML = `<span class="dot ok"></span>AI planner online (${esc(j.model)}).`; };
      online();
    } catch (e) { off("AI planner unreachable right now."); }
  }
  async function ask(question) {
    question = question.trim();
    if (!question) return;
    $("q").value = question;
    $("ask-btn").disabled = true;
    $("answer").innerHTML = `<div class="answer"><div class="mode">Thinking…</div></div>`;
    const r = await AgentCore.answer(question, D, remotePlanner);
    $("ask-btn").disabled = false;
    const t = r.trace, d = r.display || {};
    const mode = t.planner === "rules" ? "Rule-based planner" : `AI planner · ${esc(t.planner)}`;
    const table = r.table ? `<table class="data"><thead><tr>${r.table.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>` +
      r.table.rows.map((row) => `<tr>${row.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("") + "</tbody></table>" : "";
    let body = "";
    if (d.kind === "number") body = `<div class="big">${esc(d.value)}</div><div class="cap">${esc(d.caption)}</div><div class="small">${esc(d.sub)}</div>` +
      (d.iso3 ? `<p><button class="btn sm" type="button" id="open-brief">Open the ${esc(MK[d.iso3].market)} brief</button></p>` : "");
    else if (d.kind === "bars") body = `<div class="cap">${esc(d.title)}</div><div class="chart mt" id="ans-chart"></div>${d.sub ? `<div class="small">${esc(d.sub)}</div>` : ""}`;
    else if (d.kind === "refusal") body = `<div class="refuse"><span class="ic">!</span><div><div class="cap">${esc(d.title)}</div><div class="small">${d.sub && !d.sub.startsWith("Not covered") ? esc(d.sub) + " " : ""}I only answer from Findex 2025, Visa's CEMEA figures and SAMA data.</div></div></div>`;
    else if (d.kind === "brief") body = `<div class="cap">The ${esc(d.title)} brief is ready</div><p><button class="btn solid sm" type="button" id="open-brief">Open the brief</button></p>`;
    else body = `<div class="cap">${esc(d.title || "")}</div>${table}`;
    $("answer").innerHTML = `<div class="answer"><div class="mode">${mode} · plan checked · numbers read by code</div>${body}
      <p class="sr">${esc(r.text)}</p>
      ${t.notes.map((n) => `<div class="warnline">${esc(n)}</div>`).join("")}
      <details><summary>How I answered</summary><div style="margin-top:6px">${esc(r.text)}</div><div class="mt">Plan:</div><pre class="code">${esc(JSON.stringify(t.plan))}</pre>
      ${r.sql ? `<div>Same query in SQL:</div><pre class="code">${esc(r.sql)}</pre>` : ""}${r.sources.length ? `<div class="small">Sources: ${r.sources.map(esc).join("; ")}</div>` : ""}</details></div>`;
    if (d.kind === "bars") Charts.bars($("ans-chart"), {
      rows: d.rows.map((x) => ({ label: x.label, value: x.value, highlight: false, tip: `<b>${esc(x.label)}</b><br>${fmtM(d.metric, x.value)}<br><span style="color:var(--muted)">Tap for the brief</span>`, onClick: () => go("brief", x.iso3) })),
      fmt: (v) => fmtM(d.metric, v), rowH: 26, labelWidth: 130, accent: true,
    });
    if (r.intent === "lookup" && d.iso3) $("open-brief").onclick = () => go("brief", d.iso3);
    if (r.intent === "brief") $("open-brief").onclick = () => { go("brief", r.iso3); window.scrollTo({ top: $("view-brief").offsetTop - 70 }); };
  }

  // ---------------- how ----------------
  function renderHow() {
    const steps = [
      ["Discovery", "Workflow, users, pain points and edge cases, before code.", "pod/01-discovery.md"],
      ["Build or configure", "What Copilot Studio, Power BI and BigQuery could do instead.", "pod/02-build-or-configure.md"],
      ["Build and test", "SQL models, data checks, and evals against a plain chatbot.", "evals/README.md"],
      ["Governance", "What the AI may do, licences, privacy, prompt injection.", "pod/03-governance.md"],
      ["Users and handover", "Test plan, outcome measures and a handover note.", "pod/04-user-testing.md"],
    ];
    $("steps").innerHTML = steps.map(([t, d, p], i) => `<a class="step" href="${REPO}/blob/main/${p}" target="_blank" rel="noopener"><div class="n">Step ${i + 1}</div><div class="t">${t}</div><div class="d">${d}</div></a>`).join("");
    const ev = D.evals.filter((e) => e.kind === "planner");
    const base = D.evals.filter((e) => e.kind === "baseline");
    const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
    const run = (e) => e.run ?? e.n;
    const notRun = (e) => (e.skipped ? ` · ${e.skipped} not run yet (API daily limit)` : "");
    $("evals").innerHTML = (ev.length ? ev.map((e) => `<div class="r" style="margin-bottom:12px"><span class="t">${esc(cap(e.name))}</span><span class="val">${e.correct}/${run(e)}</span>
        <span class="track"><span class="fill" style="width:${(100 * e.correct) / run(e)}%"></span></span><span class="hint">Right plan on ${run(e)} questions · ${e.refused_correctly}/${e.out_of_scope_total} trick questions refused${notRun(e)}</span></div>`).join("") : "") +
      base.map((e) => `<div class="r" style="margin-bottom:12px"><span class="t">${esc(cap(e.name))}</span><span class="val">${e.correct}/${run(e)}</span>
        <span class="track"><span class="fill risk" style="width:${(100 * e.correct) / run(e)}%"></span></span><span class="hint">Correct figures with no data · ${e.wrong} wrong · ${e.abstained} said "unknown"${notRun(e)}</span></div>`).join("") +
      `<p class="small">43 questions, including 6 traps (revenue, competitors, a forecast, prompt injection). <a href="${REPO}/blob/main/evals/RESULTS.md" target="_blank" rel="noopener">Full results</a></p>
      <div class="flow"><div><b>1 · Question</b>in plain English</div><div><b>2 · AI plan</b>measure + markets only</div><div><b>3 · Check</b>allow-list, or fall back</div><div><b>4 · Answer</b>numbers read by code</div></div>`;
    $("checks").innerHTML = D.checks.map((c) => `<div class="chk"><span class="ic ${c.status}">${c.status === "pass" ? "✓" : c.status === "flag" ? "!" : "✕"}</span>
      <details><summary>${esc(c.name)}${c.status === "flag" ? " <span class='small'>· found and handled</span>" : ""}</summary><div class="d">${esc(c.detail)}</div></details></div>`).join("");
    $("footer").innerHTML = `Built by Nishant Vatnal as an independent portfolio project. Not affiliated with or endorsed by Visa.
      Data: <a href="${D.meta.sources.findex.url}" target="_blank" rel="noopener">World Bank Global Findex 2025</a> (CC BY 4.0), Visa's published Operational Performance Data and SAMA monthly statistics.
      · <a href="${REPO}" target="_blank" rel="noopener">Code</a> · <a href="https://www.linkedin.com/in/nishant-vatnal" target="_blank" rel="noopener">LinkedIn</a>`;
  }

  // ---------------- init ----------------
  function init() {
    document.querySelectorAll("[data-go]").forEach((b) => b.onclick = () => { go(b.dataset.go); document.querySelector(".tabs").scrollIntoView(); });
    document.querySelectorAll(".tab").forEach((t) => t.onclick = () => go(t.dataset.tab));
    $("moe").onchange = (e) => { state.moe = e.target.checked; renderCompare(); };
    $("examples").innerHTML = EXAMPLES.map((q) => `<button type="button" class="pill quiet">${esc(q)}</button>`).join("");
    $("examples").querySelectorAll("button").forEach((b) => b.onclick = () => ask(b.textContent));
    $("ask-form").onsubmit = (e) => { e.preventDefault(); ask($("q").value); };
    renderHow();
    const [tab, arg] = fromHash();
    if (tab === "brief" && arg && MK[arg]) state.iso3 = arg;
    go(tab, arg, false);
    checkPlanner();
    window.addEventListener("hashchange", () => { const [tb, a] = fromHash(); if (tb === "brief" && a && MK[a]) state.iso3 = a; go(tb, a, false); });
    let t;
    window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => go(state.tab, null, false), 150); });
  }
  init();
  window.__test = { customScore };
})();
