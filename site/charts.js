/* charts.js: two small SVG chart helpers (no libraries, so the page has no outside requests).
 * Line: 2px lines, 8px markers, end labels, crosshair + tooltip.
 * Bars: horizontal, rounded data end, 2px gap, highlight one entity, hover tooltip per row.
 */
(function (root) {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  let tip;

  function el(name, attrs, parent) {
    const n = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v);
    if (parent) parent.appendChild(n);
    return n;
  }
  function tooltip() {
    if (!tip) { tip = document.createElement("div"); tip.className = "tooltip"; tip.setAttribute("role", "status"); document.body.appendChild(tip); }
    return tip;
  }
  function showTip(html, evt) {
    const t = tooltip();
    t.innerHTML = html;
    t.classList.add("on");
    const pad = 14, w = t.offsetWidth, h = t.offsetHeight;
    let x = evt.clientX + pad, y = evt.clientY + pad;
    if (x + w > window.innerWidth - 8) x = evt.clientX - w - pad;
    if (y + h > window.innerHeight - 8) y = evt.clientY - h - pad;
    t.style.left = x + "px"; t.style.top = y + "px";
  }
  function hideTip() { if (tip) tip.classList.remove("on"); }
  function niceMax(v) {
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]); }

  /** series: [{name, color, values:[number|null]}], labels: [x labels], fmt: v => string */
  function line(container, { labels, series, fmt, yLabel, height = 240, labelEvery = 1 }) {
    container.innerHTML = "";
    const W = Math.max(320, container.clientWidth || 600), H = height;
    const m = { t: 14, r: 118, b: 28, l: 40 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const all = series.flatMap((s) => s.values).filter((v) => v !== null);
    const yMax = niceMax(Math.max(...all) * 1.1), yMin = 0;
    const x = (i) => m.l + (labels.length === 1 ? iw / 2 : (i * iw) / (labels.length - 1));
    const y = (v) => m.t + ih - ((v - yMin) / (yMax - yMin)) * ih;
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": yLabel || "line chart" }, container);

    const g = el("g", { class: "axis" }, svg);
    const steps = Number.isInteger(yMax / 4) ? 4 : 5;
    for (let k = 0; k <= steps; k++) {
      const v = yMin + ((yMax - yMin) * k) / steps, yy = y(v);
      el("line", { x1: m.l, x2: m.l + iw, y1: yy, y2: yy, class: k === 0 ? "baseline" : "gridline" }, g);
      el("text", { x: m.l - 8, y: yy + 4, "text-anchor": "end" }, g).textContent = fmt(v, true);
    }
    labels.forEach((lb, i) => {
      if (i % labelEvery === 0 || i === labels.length - 1) el("text", { x: x(i), y: H - 8, "text-anchor": "middle" }, g).textContent = lb;
    });

    // end labels, nudged apart if they would overlap
    const ends = series.map((s) => ({ s, v: s.values[s.values.length - 1], yy: y(s.values[s.values.length - 1]) }));
    ends.sort((a, b) => a.yy - b.yy);
    for (let i = 1; i < ends.length; i++) if (ends[i].yy - ends[i - 1].yy < 16) ends[i].yy = ends[i - 1].yy + 16;

    for (const s of series) {
      const pts = s.values.map((v, i) => (v === null ? null : [x(i), y(v)])).filter(Boolean);
      el("path", { d: "M" + pts.map((p) => p.join(",")).join("L"), fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
      if (pts.length <= 12) pts.forEach((p) => el("circle", { cx: p[0], cy: p[1], r: 4, fill: s.color, stroke: "#fff", "stroke-width": 2 }, svg));
      else { const p = pts[pts.length - 1]; el("circle", { cx: p[0], cy: p[1], r: 4, fill: s.color, stroke: "#fff", "stroke-width": 2 }, svg); }
    }
    for (const e of ends) {
      el("text", { x: m.l + iw + 10, y: e.yy + 4, class: "end-label" }, svg).textContent = `${e.s.name} ${fmt(e.v)}`;
    }

    // crosshair + tooltip
    const cross = el("line", { y1: m.t, y2: m.t + ih, stroke: "var(--faint)", "stroke-width": 1, opacity: 0 }, svg);
    const hit = el("rect", { x: m.l - 10, y: m.t, width: iw + 20, height: ih, fill: "transparent" }, svg);
    const pick = (evt) => {
      const r = svg.getBoundingClientRect();
      const px = ((evt.clientX - r.left) / r.width) * W;
      let i = Math.round(((px - m.l) / iw) * (labels.length - 1));
      i = Math.max(0, Math.min(labels.length - 1, i));
      cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.setAttribute("opacity", 0.5);
      const rows = series.map((s) => `<div class="tt-row"><span><i style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${s.color};margin-right:6px"></i>${esc(s.name)}</span><b>${s.values[i] === null ? "n/a" : fmt(s.values[i])}</b></div>`).join("");
      showTip(`<div style="margin-bottom:4px;color:var(--muted)">${esc(labels[i])}</div>${rows}`, evt);
    };
    hit.addEventListener("mousemove", pick);
    hit.addEventListener("mouseleave", () => { cross.setAttribute("opacity", 0); hideTip(); });
  }

  /** rows: [{label, value, highlight, tip, moe}], fmt, refLine: {value, label}, whiskers: draw ±moe */
  function bars(container, { rows, fmt, refLine, labelWidth = 150, rowH = 22, whiskers = false, accent = false }) {
    container.innerHTML = "";
    const W = Math.max(320, container.clientWidth || 600);
    const lw = Math.min(labelWidth, W * 0.38);
    const m = { t: refLine ? 18 : 4, r: 56, b: 4, l: lw };
    const H = m.t + rows.length * rowH + m.b;
    const iw = W - m.l - m.r;
    const vals = rows.map((r) => r.value + (whiskers && r.moe ? r.moe : 0));
    const minV = Math.min(0, ...vals), maxV = Math.max(...vals, refLine ? refLine.value : 0);
    const span = maxV - minV || 1;
    const x = (v) => m.l + ((v - minV) / span) * iw;
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "bar chart" }, container);
    const barH = rowH - 8;

    rows.forEach((r, i) => {
      const yy = m.t + i * rowH;
      const g = el("g", {}, svg);
      el("rect", { x: 0, y: yy, width: W, height: rowH, fill: "transparent" }, g);
      const label = el("text", { x: m.l - 10, y: yy + rowH / 2 + 4, "text-anchor": "end", class: "row-label" + (r.highlight || accent ? "" : " dim") }, g);
      label.textContent = r.label.length > 24 ? r.label.slice(0, 23) + "…" : r.label;
      if (r.highlight) label.setAttribute("font-weight", 700);
      const x0 = x(Math.min(0, r.value)), x1 = x(Math.max(0, r.value));
      const w = Math.max(2, x1 - x0);
      const rad = Math.min(4, w / 2);
      // flat at the baseline, rounded at the data end
      const right = r.value >= 0;
      const d = right
        ? `M${x0},${yy + 4} h${w - rad} a${rad},${rad} 0 0 1 ${rad},${rad} v${barH - 2 * rad} a${rad},${rad} 0 0 1 ${-rad},${rad} h${-(w - rad)} z`
        : `M${x1},${yy + 4} h${-(w - rad)} a${rad},${rad} 0 0 0 ${-rad},${rad} v${barH - 2 * rad} a${rad},${rad} 0 0 0 ${rad},${rad} h${w - rad} z`;
      el("path", { d, fill: r.highlight || accent ? "var(--s1)" : "var(--bar)" }, g);
      let labelX = right ? x1 + 6 : x0 - 6;
      if (whiskers && r.moe) {
        const cy = yy + 4 + barH / 2, wl = x(Math.max(minV, r.value - r.moe)), wr = x(r.value + r.moe);
        el("line", { x1: wl, x2: wr, y1: cy, y2: cy, stroke: "var(--navy)", "stroke-width": 1.5 }, g);
        el("line", { x1: wl, x2: wl, y1: cy - 4, y2: cy + 4, stroke: "var(--navy)", "stroke-width": 1.5 }, g);
        el("line", { x1: wr, x2: wr, y1: cy - 4, y2: cy + 4, stroke: "var(--navy)", "stroke-width": 1.5 }, g);
        labelX = wr + 6;
      }
      el("text", { x: labelX, y: yy + rowH / 2 + 4, "text-anchor": right ? "start" : "end", class: "value-label", "font-weight": r.highlight ? 700 : 400 }, g).textContent = fmt(r.value);
      g.addEventListener("mousemove", (evt) => showTip(r.tip || `<b>${esc(r.label)}</b><br>${fmt(r.value)}`, evt));
      g.addEventListener("mouseleave", hideTip);
      if (r.onClick) { g.style.cursor = "pointer"; g.addEventListener("click", r.onClick); }
    });
    el("line", { x1: x(0), x2: x(0), y1: m.t, y2: H - m.b, class: "baseline" }, svg);
    if (refLine && refLine.value !== null && refLine.value !== undefined) {
      const rx = x(refLine.value);
      el("line", { x1: rx, x2: rx, y1: m.t - 4, y2: H - m.b, stroke: "var(--navy)", "stroke-width": 1 }, svg);
      el("text", { x: rx, y: m.t - 7, "text-anchor": "middle", class: "tick-label" }, svg).textContent = refLine.label;
    }
  }

  root.Charts = { line, bars, hideTip };
})(window);
