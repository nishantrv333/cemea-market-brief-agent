// Cloudflare Worker: the only server-side piece. It keeps the Groq API key secret
// and turns a question into a plan. It never sees or returns data values.
//
// POST /plan  {"question": "..."}  ->  {"plan": {...}, "model": "..."}
import catalog from "./catalog.json";
import { planWithGroq } from "./prompt.mjs";

const MAX_QUESTION = 300;
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 20; // per IP, per worker instance (best effort, see pod/03-governance.md)
const hits = new Map();

function cors(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const ok = allowed.length === 0 || allowed.includes(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin || "*" : allowed[0],
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const headers = cors(origin, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") return json({ ok: true, model: env.MODEL || "openai/gpt-oss-120b" }, 200, headers);
    if (request.method !== "POST" || url.pathname !== "/plan") return json({ error: "POST /plan only" }, 404, headers);

    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (allowed.length && !allowed.includes(origin)) return json({ error: "origin not allowed" }, 403, headers);

    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const now = Date.now();
    const recent = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
    if (recent.length >= MAX_PER_WINDOW) return json({ error: "rate limited" }, 429, headers);
    recent.push(now);
    hits.set(ip, recent);

    let question;
    try {
      question = String((await request.json()).question || "").trim();
    } catch {
      return json({ error: "body must be JSON" }, 400, headers);
    }
    if (!question) return json({ error: "empty question" }, 400, headers);
    if (question.length > MAX_QUESTION) return json({ error: `question longer than ${MAX_QUESTION} characters` }, 400, headers);
    if (!env.GROQ_API_KEY) return json({ error: "GROQ_API_KEY is not set on the worker" }, 500, headers);

    try {
      const t0 = Date.now();
      const out = await planWithGroq(question, catalog, { apiKey: env.GROQ_API_KEY, model: env.MODEL || "openai/gpt-oss-120b" });
      // No question text is stored or logged; only timing and outcome.
      console.log(JSON.stringify({ event: "plan", intent: out.plan.intent, ms: Date.now() - t0 }));
      return json({ plan: out.plan, model: out.model }, 200, headers);
    } catch (e) {
      console.log(JSON.stringify({ event: "plan_error", message: String(e.message).slice(0, 120) }));
      return json({ error: "planner failed" }, 502, headers);
    }
  },
};
