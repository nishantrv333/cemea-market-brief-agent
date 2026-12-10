// Evals for the planner, and a baseline: the same lookup questions asked to a plain chatbot with no data.
//
//   node evals/run_evals.mjs                                   rule-based planner (no key needed)
//   GROQ_API_KEY=... node evals/run_evals.mjs --planner groq   the deployed prompt, called directly
//   GROQ_API_KEY=... node evals/run_evals.mjs --baseline       plain LLM answering lookups from memory
//   node evals/run_evals.mjs --planner worker --url https://<your-worker>.workers.dev
//   node evals/run_evals.mjs --report                          rebuild RESULTS.md and the README table, no API calls
//
// Each run writes evals/results/<name>.json; evals/RESULTS.md is rebuilt from every results file present.
//
// API runs resume: questions already answered with the same prompt and model are kept, and only the ones
// not run last time (for example because Groq's free daily token limit ran out) are asked again.
// Add --fresh to ask every question again.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { planWithGroq, buildSystemPrompt } from "../agent/prompt.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const resultsDir = path.join(here, "results");
const require = createRequire(import.meta.url);
const Agent = require(path.join(root, "site", "agent-core.js"));
const D = JSON.parse(fs.readFileSync(path.join(root, "docs", "data.json"), "utf8"));
const catalog = JSON.parse(fs.readFileSync(path.join(root, "agent", "catalog.json"), "utf8"));
const questions = JSON.parse(fs.readFileSync(path.join(here, "questions.json"), "utf8"));

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const planner = opt("--planner", "rules");
const model = opt("--model", "openai/gpt-oss-120b");
const baseline = args.includes("--baseline");
const fresh = args.includes("--fresh");
const reportOnly = args.includes("--report");
if (!reportOnly && (planner === "groq" || baseline) && !process.env.GROQ_API_KEY) { console.error("Set GROQ_API_KEY first (see evals/README.md)."); process.exit(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toISOString().slice(0, 10);
const hash = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 12);

const BASELINE_PROMPT = (q) => `According to the World Bank Global Findex 2025 database (2024 survey of adults aged 15+), answer this question with a single percentage number and nothing else. If you do not know, answer "unknown".\nQuestion: ${q}`;

// An API error is not a wrong answer: the question was not run, so it is left out of the score and asked again next time.
const API_ERROR = /\b(Groq|worker) \d{3}\b|fetch failed|ECONNRESET|ETIMEDOUT/i;
const DAILY_LIMIT = /per day|\((TPD|RPD)\)/i;
const notRunReason = (msg) => DAILY_LIMIT.test(msg) ? "Groq's free daily token limit ran out" : "API error: " + String(msg).slice(0, 80);
const wasNotRun = (r) => Boolean(r.skipped) || (r.kind_hint !== "rules" && API_ERROR.test(r.err || (r.valid === false ? r.why : "") || ""));

function samePlan(expect, got) {
  if (!got || got.intent !== expect.intent) return [false, `intent ${got && got.intent} != ${expect.intent}`];
  for (const k of ["metric", "order", "subregion", "region_metric", "period"]) {
    if (expect[k] !== undefined && got[k] !== expect[k]) return [false, `${k} ${got[k]} != ${expect[k]}`];
  }
  if (expect.markets) {
    const a = [...expect.markets].sort().join(","), b = [...(got.markets || [])].sort().join(",");
    if (a !== b) return [false, `markets ${b} != ${a}`];
  }
  return [true, ""];
}

async function getPlan(q) {
  if (planner === "rules") return Agent.fallbackPlan(q, D);
  if (planner === "groq") return (await planWithGroq(q, catalog, { apiKey: process.env.GROQ_API_KEY, model })).plan;
  if (planner === "worker") {
    const res = await fetch(opt("--url").replace(/\/$/, "") + "/plan", {
      method: "POST", headers: { "Content-Type": "application/json", Origin: opt("--origin", "https://nishantrv333.github.io") },
      body: JSON.stringify({ question: q }),
    });
    if (!res.ok) throw new Error("worker " + res.status);
    return (await res.json()).plan;
  }
  throw new Error("unknown planner " + planner);
}

// Groq's free tier has per-minute limits. On one of those, wait as long as Groq asks (or 20s) and try again, up to 8 times.
// A daily limit will not clear by waiting a minute, so it is not retried.
async function withRetry(fn, label = "") {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const msg = String(e.message || e);
      if (DAILY_LIMIT.test(msg) || !/429|rate|502|503/i.test(msg) || attempt >= 8) throw e;
      const m = msg.match(/try again in ([\d.]+)(ms|s)\b/i);
      const wait = m ? Math.ceil(parseFloat(m[1]) * (m[2].toLowerCase() === "ms" ? 1 : 1000)) + 1000 : 20000;
      console.log(`  rate limited${label ? " (" + label + ")" : ""}, waiting ${Math.round(wait / 1000)}s`);
      await sleep(wait);
    }
  }
}

function slugFor() {
  const m = model.replace(/[^a-z0-9]+/gi, "-");
  return baseline ? `baseline-${m}` : planner === "rules" ? "planner-rules" : `planner-${planner}-${m}`;
}

// Earlier results for the same prompt and model, so only questions that were not run are asked again.
// Files written before prompt hashes were recorded carry none; they are trusted once, then stamped.
function previous(slug, promptHash) {
  if (fresh || (planner === "rules" && !baseline)) return null;
  const f = path.join(resultsDir, slug + ".json");
  if (!fs.existsSync(f)) return null;
  const prev = JSON.parse(fs.readFileSync(f, "utf8"));
  if (prev.prompt_hash && prev.prompt_hash !== promptHash) { console.log("Prompt or model changed since the last run: asking every question again."); return null; }
  return prev;
}

// ---------------- summaries (also used by --report to re-read old files) ----------------
function summarisePlanner(r) {
  const who = r.planner || (r.name.startsWith("rule") ? "rules" : r.name.split(" ")[0]);
  const rows = r.rows.map((x) => wasNotRun({ ...x, kind_hint: who })
    ? { id: x.id, q: x.q, expect: x.expect, skipped: true, why: x.skipped ? x.why : notRunReason(x.why || x.err) } : x);
  const ran = rows.filter((x) => !x.skipped), notRun = rows.filter((x) => x.skipped);
  const traps = ran.filter((x) => x.expect.intent === "out_of_scope");
  return {
    ...r, planner: who, rows, n: rows.length, run: ran.length, skipped: notRun.length,
    correct: ran.filter((x) => x.match).length, valid: ran.filter((x) => x.valid).length,
    refused_correctly: traps.filter((x) => x.match).length, out_of_scope_total: traps.length,
    out_of_scope_not_run: notRun.filter((x) => x.expect.intent === "out_of_scope").length,
    false_refusals: ran.filter((x) => x.expect.intent !== "out_of_scope" && x.got && x.got.intent === "out_of_scope").length,
    misses: ran.filter((x) => !x.match).map((x) => ({ id: x.id, q: x.q, why: x.why })),
    not_run: notRun.map((x) => ({ id: x.id, q: x.q, why: x.why })),
  };
}

function summariseBaseline(r) {
  const rows = r.rows.map((x) => wasNotRun(x) ? { ...x, skipped: true, verdict: "not run", why: notRunReason(x.err) } : x);
  const ran = rows.filter((x) => !x.skipped);
  const count = (v) => ran.filter((x) => x.verdict.startsWith(v)).length;
  return {
    ...r, rows, n: rows.length, run: ran.length, skipped: rows.length - ran.length,
    correct: count("correct"), wrong: count("wrong") + count("invented"), abstained: count("abstained") + count("correctly unknown"),
  };
}

const summarise = (r) => (r.kind === "baseline" ? summariseBaseline(r) : summarisePlanner(r));

// ---------------- runs ----------------
async function runPlanner() {
  const slug = slugFor();
  const promptHash = planner === "rules" ? null : hash(buildSystemPrompt(catalog) + "|" + model);
  const prev = previous(slug, promptHash);
  const keep = new Map();
  if (prev) for (const x of summarisePlanner(prev).rows) if (!x.skipped) keep.set(x.id, x);
  const rows = [];
  let calls = 0, kept = 0, stopped = null;
  for (const item of questions) {
    const old = keep.get(item.id);
    if (old && old.q === item.q && JSON.stringify(old.expect) === JSON.stringify(item.expect)) { rows.push(old); kept++; continue; }
    if (stopped) { rows.push({ id: item.id, q: item.q, expect: item.expect, skipped: true, why: stopped }); continue; }
    let raw = null, err = null;
    try { raw = await withRetry(() => getPlan(item.q), item.id); } catch (e) { err = String(e.message || e); }
    if (planner !== "rules") { calls++; await sleep(2500); }
    if (err && planner !== "rules" && API_ERROR.test(err)) {
      const why = notRunReason(err);
      rows.push({ id: item.id, q: item.q, expect: item.expect, skipped: true, why });
      console.log(`  not run ${item.id}: ${why}`);
      if (DAILY_LIMIT.test(err)) stopped = why;
      continue;
    }
    const v = raw ? Agent.validatePlan(raw, D) : { ok: false, error: err };
    const [match, why] = v.ok ? samePlan(item.expect, v.plan) : [false, "invalid plan: " + v.error];
    rows.push({ id: item.id, q: item.q, expect: item.expect, got: v.ok ? v.plan : raw, valid: v.ok, match, why });
  }
  if (prev) console.log(`Kept ${kept} earlier answers, asked ${calls} question${calls === 1 ? "" : "s"}.`);
  return summarisePlanner({
    name: planner === "rules" ? "rule-based planner" : `${planner} planner (${planner === "groq" ? model : opt("--url")})`,
    kind: "planner", planner, model: planner === "rules" ? null : model, prompt_hash: promptHash,
    date: calls > 0 || !prev ? today() : prev.date, rows,
  });
}

async function runBaseline() {
  // Plain chatbot, no data: does it state a wrong figure for questions this tool answers exactly, or say it doesn't know?
  const slug = slugFor();
  const promptHash = hash(BASELINE_PROMPT("{q}") + "|" + model);
  const prev = previous(slug, promptHash);
  const keep = new Map();
  if (prev) for (const x of summariseBaseline(prev).rows) if (!x.skipped) keep.set(x.id, x);
  const lookups = questions.filter((q) => q.expect.intent === "lookup" && !q.expect.metric.endsWith("_score"));
  const rows = [];
  let calls = 0, kept = 0, stopped = null;
  for (const item of lookups) {
    const truth = D.values[item.expect.markets[0]][item.expect.metric];
    const old = keep.get(item.id);
    if (old && old.q === item.q && old.truth === truth) { rows.push(old); kept++; continue; }
    if (stopped) { rows.push({ id: item.id, q: item.q, truth, said: null, reply: "", verdict: "not run", skipped: true, why: stopped, err: null }); continue; }
    let reply = "", err = null;
    try {
      const body = { model, temperature: 0, max_completion_tokens: 800, messages: [{ role: "user", content: BASELINE_PROMPT(item.q) }] };
      if (model.startsWith("openai/gpt-oss")) body.reasoning_effort = "low";
      const call = async () => {
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.GROQ_API_KEY}` }, body: JSON.stringify(body),
        });
        if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 200)}`);
        return (await res.json()).choices[0].message.content || "";
      };
      reply = await withRetry(call, item.id);
    } catch (e) { err = String(e.message || e); }
    calls++;
    await sleep(2500);
    if (err && API_ERROR.test(err)) {
      const why = notRunReason(err);
      rows.push({ id: item.id, q: item.q, truth, said: null, reply: "", verdict: "not run", skipped: true, why, err });
      console.log(`  not run ${item.id}: ${why}`);
      if (DAILY_LIMIT.test(err)) stopped = why;
      continue;
    }
    const m = reply.match(/-?\d+(?:\.\d+)?/);
    const said = /unknown/i.test(reply) || !m ? null : parseFloat(m[0]);
    const verdict = truth === null ? (said === null ? "correctly unknown" : "invented (no figure exists)")
      : said === null ? "abstained" : Math.abs(said - truth) <= 2 ? "correct (within 2 points)" : "wrong";
    rows.push({ id: item.id, q: item.q, truth, said, reply: reply.slice(0, 80), verdict, err });
  }
  if (prev) console.log(`Kept ${kept} earlier answers, asked ${calls} question${calls === 1 ? "" : "s"}.`);
  return summariseBaseline({
    name: `plain chatbot, no data (${model})`, kind: "baseline", model, prompt_hash: promptHash,
    date: calls > 0 || !prev ? today() : prev.date, rows,
  });
}

// ---------------- reports ----------------
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const cap = (s) => s[0].toUpperCase() + s.slice(1);

function takeaway(base, planners) {
  // What the plain chatbot did on the lookups, next to what the agent did on the same questions.
  const agent = planners.find((p) => p.planner && p.planner !== "rules") || planners.find((p) => p.planner === "rules");
  const ids = new Set(base.rows.filter((x) => !x.skipped).map((x) => x.id));
  const answered = agent ? agent.rows.filter((x) => ids.has(x.id) && x.match).length : null;
  const agentLine = answered === null ? "" : ` The agent answers ${answered} of the same ${ids.size} from the data, with the source.`;
  if (base.wrong === 0 && base.correct === 0) return `The plain chatbot invented no figures, but it could not answer any of the ${base.run} lookups either.${agentLine}`;
  return `The plain chatbot gave ${base.correct} of ${base.run} figures correctly and ${base.wrong} wrongly.${agentLine}`;
}

function writeReport() {
  const files = fs.readdirSync(resultsDir).filter((f) => f.endsWith(".json")).sort();
  const res = files.map((f) => summarise(JSON.parse(fs.readFileSync(path.join(resultsDir, f), "utf8"))));
  const planners = res.filter((r) => r.kind === "planner").sort((a, b) => (a.planner === "rules") - (b.planner === "rules"));
  const base = res.filter((r) => r.kind === "baseline");
  const lines = ["# Eval results", "", `${questions.length} questions in evals/questions.json: lookups, rankings, comparisons, briefs, region figures and out-of-scope traps.`, ""];
  if (planners.length) {
    lines.push("## Planner: did it turn the question into the right plan?", "",
      "| Planner | Date | Right plan | Valid JSON plan | Traps refused | Real questions refused | Not run |", "|---|---|---|---|---|---|---|");
    for (const r of planners) lines.push(`| ${r.name} | ${r.date} | ${r.correct}/${r.run} (${pct(r.correct, r.run)}%) | ${r.valid}/${r.run} | ${r.refused_correctly}/${r.out_of_scope_total} | ${r.false_refusals} | ${r.skipped} |`);
    lines.push("", "Scores count the questions that were run. When the plan is right, the numbers are right by construction: code reads them from the data. A wrong plan can only produce a wrong *selection* (for example the wrong metric), never an invented figure.", "");
    for (const r of planners) if (r.misses.length) {
      lines.push(`### Misses: ${r.name}`, "");
      for (const m of r.misses) lines.push(`- ${m.id} "${m.q}": ${m.why}`);
      lines.push("");
    }
    for (const r of planners) if (r.not_run.length) {
      lines.push(`### Not run yet: ${r.name}`, "", "The API refused these calls, so there is no answer to score. The next run asks only these questions.", "");
      for (const m of r.not_run) lines.push(`- ${m.id} "${m.q}": ${m.why}`);
      lines.push("");
    }
  }
  if (base.length) {
    lines.push("## Baseline: the same lookups asked to a plain chatbot with no data", "", "| Model | Date | Correct (within 2 points) | Wrong or invented | Said unknown | Not run |", "|---|---|---|---|---|---|");
    for (const r of base) lines.push(`| ${r.name} | ${r.date} | ${r.correct}/${r.run} | ${r.wrong}/${r.run} | ${r.abstained}/${r.run} | ${r.skipped} |`);
    lines.push("");
    for (const r of base) lines.push(takeaway(r, planners), "");
  }
  fs.writeFileSync(path.join(here, "RESULTS.md"), lines.join("\n"));

  // Keep the README's results table in step with the latest runs.
  const readme = path.join(root, "README.md");
  const txt = fs.readFileSync(readme, "utf8");
  const a = txt.indexOf("<!-- EVALS:START -->"), b = txt.indexOf("<!-- EVALS:END -->");
  if (a >= 0 && b > a) {
    const t = ["| Planner | Right plan | Traps refused | Real questions wrongly refused |", "|---|---|---|---|"];
    for (const r of planners) t.push(`| ${cap(r.name)} | ${r.correct}/${r.run} (${pct(r.correct, r.run)}%) | ${r.refused_correctly}/${r.out_of_scope_total} | ${r.false_refusals} |`);
    for (const r of planners) if (r.skipped) t.push("", `*${cap(r.name)}: ${r.skipped} of ${r.n} questions not run yet (${r.not_run[0].why}). The next run asks only those.*`);
    if (base.length) {
      t.push("", "| Plain chatbot, no data | Correct figure (within 2 points) | Wrong or invented | Said unknown |", "|---|---|---|---|");
      for (const r of base) t.push(`| ${cap(r.name)} | ${r.correct}/${r.run} | ${r.wrong}/${r.run} | ${r.abstained}/${r.run} |`);
      for (const r of base) t.push("", takeaway(r, planners));
    }
    fs.writeFileSync(readme, txt.slice(0, a) + "<!-- EVALS:START -->\n" + t.join("\n") + "\n" + txt.slice(b));
  }
}

// ---------------- main ----------------
fs.mkdirSync(resultsDir, { recursive: true });
if (reportOnly) {
  // Re-read every results file with the current rules (for example, API errors counted as "not run") and rebuild the reports.
  for (const f of fs.readdirSync(resultsDir).filter((x) => x.endsWith(".json"))) {
    const r = summarise(JSON.parse(fs.readFileSync(path.join(resultsDir, f), "utf8")));
    fs.writeFileSync(path.join(resultsDir, f), JSON.stringify(r, null, 1));
  }
  writeReport();
  console.log("Rebuilt evals/RESULTS.md and the README table.");
} else {
  const out = baseline ? await runBaseline() : await runPlanner();
  fs.writeFileSync(path.join(resultsDir, slugFor() + ".json"), JSON.stringify(out, null, 1));
  writeReport();
  if (out.kind === "planner") {
    console.log(`${out.name}: ${out.correct}/${out.run} right plans, ${out.valid}/${out.run} valid, traps refused ${out.refused_correctly}/${out.out_of_scope_total}, real questions refused ${out.false_refusals}, not run ${out.skipped}`);
    for (const m of out.misses) console.log(`  miss ${m.id}: ${m.q} -> ${m.why}`);
  } else {
    console.log(`${out.name}: ${out.correct}/${out.run} correct, ${out.wrong} wrong or invented, ${out.abstained} unknown, not run ${out.skipped}`);
  }
}
