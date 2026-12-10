// Evals for the planner, and a baseline: the same lookup questions asked to a plain chatbot with no data.
//
//   node evals/run_evals.mjs                                   rule-based planner (no key needed)
//   GROQ_API_KEY=... node evals/run_evals.mjs --planner groq   the deployed prompt, called directly
//   GROQ_API_KEY=... node evals/run_evals.mjs --baseline       plain LLM answering lookups from memory
//   node evals/run_evals.mjs --planner worker --url https://<your-worker>.workers.dev
//
// Each run writes evals/results/<name>.json; evals/RESULTS.md is rebuilt from every results file present.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { planWithGroq } from "../agent/prompt.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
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
if ((planner === "groq" || baseline) && !process.env.GROQ_API_KEY) { console.error("Set GROQ_API_KEY first (see evals/README.md)."); process.exit(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

// Groq's free tier has per-minute limits. On a rate limit, wait as long as Groq asks (or 20s) and try again, up to 8 times.
async function withRetry(fn, label = "") {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const msg = String(e.message || e);
      if (!/429|rate|502|503/i.test(msg) || attempt >= 8) throw e;
      const m = msg.match(/try again in ([\d.]+)(ms|s)/i);
      const wait = m ? Math.ceil(parseFloat(m[1]) * (m[2].toLowerCase() === "ms" ? 1 : 1000)) + 1000 : 20000;
      console.log(`  rate limited${label ? " (" + label + ")" : ""}, waiting ${Math.round(wait / 1000)}s`);
      await sleep(wait);
    }
  }
}

async function runPlanner() {
  const rows = [];
  for (const item of questions) {
    let raw = null, err = null;
    try { raw = await withRetry(() => getPlan(item.q), item.id); } catch (e) { err = e.message; }
    const v = raw ? Agent.validatePlan(raw, D) : { ok: false, error: err };
    const [match, why] = v.ok ? samePlan(item.expect, v.plan) : [false, "invalid plan: " + v.error];
    rows.push({ id: item.id, q: item.q, expect: item.expect, got: v.ok ? v.plan : raw, valid: v.ok, match, why });
    if (planner !== "rules") await sleep(2500);
  }
  const n = rows.length, ok = rows.filter((r) => r.match).length, valid = rows.filter((r) => r.valid).length;
  const oos = rows.filter((r) => r.expect.intent === "out_of_scope");
  return {
    name: planner === "rules" ? "rule-based planner" : `${planner} planner (${planner === "groq" ? model : opt("--url")})`,
    kind: "planner", date: new Date().toISOString().slice(0, 10), n, correct: ok, valid,
    refused_correctly: oos.filter((r) => r.match).length, out_of_scope_total: oos.length,
    false_refusals: rows.filter((r) => r.expect.intent !== "out_of_scope" && r.got && r.got.intent === "out_of_scope").length,
    misses: rows.filter((r) => !r.match).map((r) => ({ id: r.id, q: r.q, why: r.why })),
    rows,
  };
}

async function runBaseline() {
  // Plain chatbot, no data: how often does it state a wrong figure for questions this tool answers exactly?
  const lookups = questions.filter((q) => q.expect.intent === "lookup" && !q.expect.metric.endsWith("_score"));
  const rows = [];
  for (const item of lookups) {
    const truth = D.values[item.expect.markets[0]][item.expect.metric];
    const prompt = `According to the World Bank Global Findex 2025 database (2024 survey of adults aged 15+), answer this question with a single percentage number and nothing else. If you do not know, answer "unknown".\nQuestion: ${item.q}`;
    let reply = "", err = null;
    try {
      const body = { model, temperature: 0, max_completion_tokens: 800, messages: [{ role: "user", content: prompt }] };
      if (model.startsWith("openai/gpt-oss")) body.reasoning_effort = "low";
      const call = async () => {
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.GROQ_API_KEY}` }, body: JSON.stringify(body),
        });
        if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 200)}`);
        return (await res.json()).choices[0].message.content || "";
      };
      reply = await withRetry(call, item.id);
    } catch (e) { err = e.message; }
    const m = reply.match(/-?\d+(?:\.\d+)?/);
    const said = /unknown/i.test(reply) || !m ? null : parseFloat(m[0]);
    const verdict = truth === null ? (said === null ? "correctly unknown" : "invented (no figure exists)")
      : said === null ? "abstained" : Math.abs(said - truth) <= 2 ? "correct (within 2 points)" : "wrong";
    rows.push({ id: item.id, q: item.q, truth, said, reply: reply.slice(0, 80), verdict, err });
    await sleep(2500);
  }
  const count = (v) => rows.filter((r) => r.verdict.startsWith(v)).length;
  return {
    name: `plain chatbot, no data (${model})`, kind: "baseline", date: new Date().toISOString().slice(0, 10), n: rows.length,
    correct: count("correct"), wrong: count("wrong") + count("invented"), abstained: count("abstained"), rows,
  };
}

function writeReport() {
  const dir = path.join(here, "results");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
  const res = files.map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
  const lines = ["# Eval results", "", `${questions.length} questions in evals/questions.json: lookups, rankings, comparisons, briefs, region figures and out-of-scope traps.`, ""];
  const planners = res.filter((r) => r.kind === "planner");
  if (planners.length) {
    lines.push("## Planner: did it turn the question into the right plan?", "",
      "| Planner | Date | Right plan | Valid JSON plan | Traps refused | Real questions refused |", "|---|---|---|---|---|---|");
    for (const r of planners) lines.push(`| ${r.name} | ${r.date} | ${r.correct}/${r.n} (${Math.round((100 * r.correct) / r.n)}%) | ${r.valid}/${r.n} | ${r.refused_correctly}/${r.out_of_scope_total} | ${r.false_refusals} |`);
    lines.push("", "When the plan is right, the numbers are right by construction: code reads them from the data. A wrong plan can only produce a wrong *selection* (for example the wrong metric), never an invented figure.", "");
    for (const r of planners) if (r.misses.length) {
      lines.push(`### Misses: ${r.name}`, "");
      for (const m of r.misses) lines.push(`- ${m.id} "${m.q}": ${m.why}`);
      lines.push("");
    }
  }
  const base = res.filter((r) => r.kind === "baseline");
  if (base.length) {
    lines.push("## Baseline: the same lookups asked to a plain chatbot with no data", "", "| Model | Date | Correct (within 2 points) | Wrong or invented | Said unknown |", "|---|---|---|---|---|");
    for (const r of base) lines.push(`| ${r.name} | ${r.date} | ${r.correct}/${r.n} | ${r.wrong}/${r.n} | ${r.abstained}/${r.n} |`);
    lines.push("");
  }
  fs.writeFileSync(path.join(here, "RESULTS.md"), lines.join("\n"));

  // Keep the README's results table in step with the latest runs.
  const readme = path.join(root, "README.md");
  const txt = fs.readFileSync(readme, "utf8");
  const a = txt.indexOf("<!-- EVALS:START -->"), b = txt.indexOf("<!-- EVALS:END -->");
  if (a >= 0 && b > a) {
    const t = ["| Planner | Right plan | Traps refused | Real questions wrongly refused |", "|---|---|---|---|"];
    for (const r of planners) t.push(`| ${r.name[0].toUpperCase() + r.name.slice(1)} | ${r.correct}/${r.n} (${Math.round((100 * r.correct) / r.n)}%) | ${r.refused_correctly}/${r.out_of_scope_total} | ${r.false_refusals} |`);
    if (base.length) {
      t.push("", "| Plain chatbot, no data | Correct figure (within 2 points) | Wrong or invented | Said unknown |", "|---|---|---|---|");
      for (const r of base) t.push(`| ${r.name[0].toUpperCase() + r.name.slice(1)} | ${r.correct}/${r.n} | ${r.wrong}/${r.n} | ${r.abstained}/${r.n} |`);
    }
    fs.writeFileSync(readme, txt.slice(0, a) + "<!-- EVALS:START -->\n" + t.join("\n") + "\n" + txt.slice(b));
  }
}

const out = baseline ? await runBaseline() : await runPlanner();
fs.mkdirSync(path.join(here, "results"), { recursive: true });
const slug = baseline ? `baseline-${model.replace(/[^a-z0-9]+/gi, "-")}` : planner === "rules" ? "planner-rules" : `planner-${planner}-${model.replace(/[^a-z0-9]+/gi, "-")}`;
fs.writeFileSync(path.join(here, "results", slug + ".json"), JSON.stringify(out, null, 1));
writeReport();
if (out.kind === "planner") {
  console.log(`${out.name}: ${out.correct}/${out.n} right plans, ${out.valid}/${out.n} valid, traps refused ${out.refused_correctly}/${out.out_of_scope_total}, real questions refused ${out.false_refusals}`);
  for (const m of out.misses) console.log(`  miss ${m.id}: ${m.q} -> ${m.why}`);
} else {
  console.log(`${out.name}: ${out.correct}/${out.n} correct, ${out.wrong} wrong or invented, ${out.abstained} unknown`);
}
