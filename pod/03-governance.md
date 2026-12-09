# 3. Governance: model card, risks and controls

## Model card

| | |
|---|---|
| Purpose | Turn a plain-English question about CEMEA payments into a query plan over two public datasets |
| Model | `openai/gpt-oss-120b` on Groq (configurable in `agent/wrangler.toml`). Groq retired `llama-3.3-70b-versatile` in August 2026, so the default moved. |
| Input | The user's question (300 characters max) plus a fixed system prompt (`agent/prompt.mjs`) |
| Output | A JSON plan: intent, metric id, market codes, order, limit, region metric, period. **Never numbers, never prose answers.** |
| Who computes answers | `site/agent-core.js` (`executePlan`), reading the built data |
| Fallback | Rule-based planner (`fallbackPlan`), used when the model is unavailable or its plan fails validation |
| Evaluation | 43-question set in `evals/`; results in `evals/RESULTS.md` |
| Not for | Forecasts, revenue or fee questions, competitor data, country-level Visa figures, anything about individuals |

## Risks and controls

| Risk | Control | Where |
|---|---|---|
| LLM states a wrong number | The LLM cannot output numbers; code reads every figure from the data | `executePlan` |
| LLM invents a metric or market | Allow-list validation; an invalid plan is rejected and logged on screen | `validatePlan`, `pipeline/metrics.py` |
| Prompt injection ("ignore your rules…") | The question is treated as data; the only possible output is a plan that still passes the allow-list; the prompt tells the model to refuse; an eval trap tests it | `prompt.mjs`, eval O03 |
| API key exposure | Key held as a Worker secret, never in the page or the repo | `agent/worker.js` |
| Abuse of the endpoint | Origin allow-list, 300-character cap, per-IP rate limit (per instance, best effort; Cloudflare's rate-limiting rules are the stronger option) | `agent/worker.js` |
| Personal data | None used. The Worker logs only intent and latency, never the question text | `agent/worker.js` |
| Wrong or stale source data | 13 automated checks on every build; a failed check stops the build | `pipeline/checks.py` |
| Mixing survey waves | One wave per market; older waves labelled on every view | `02_int_findex_latest.sql`, briefs |
| Misreading region data as country data | Region figures labelled "region as a whole" everywhere; country questions about Visa volume are refused | briefs, prompt rules |
| Over-trusting scores | Scores are equal-weighted percentiles within this panel, components shown, labelled "not forecasts" | `briefs.py`, page |
| Sampling error in survey data | Each figure shows its 95% margin (about ±3 points for ~1,000 adults; the real design adds more); Compare can draw the margins | briefs, Compare |
| Over-trusting a composite score | Rank range across every weighting shown on each score; live weight sliders | `briefs.py`, Compare |
| Naive talking points | Verified in-market launches change the question asked; competitor launches are labelled | `data/market_context.csv` |
| Visa restating prior quarters | Both releases kept; the latest used; every restatement logged | check V5, `data/processed/visa_revisions.csv` |

## Data and licences

- World Bank Global Findex 2025: CC BY 4.0, attributed on the page and in the repo.
- Visa Operational Performance Data: public financial disclosure; quoted with links to the original PDFs; no Visa logos or branding used. The page states it is an independent project, not affiliated with Visa.

## Responsible AI checklist

- [x] The human stays in charge: the brief prompts questions for a meeting; it doesn't decide anything.
- [x] Transparency: each answer shows which planner ran, the plan, the equivalent SQL and the sources.
- [x] Refusal over guessing, tested by six traps in the eval set.
- [x] Works without the model (degrades to rules), so an outage doesn't break the tool.
- [x] No personal data; no question logging.
- [ ] Bias review of talking points with regional teams (are the plays relevant across Gulf, Africa and CIS markets?) → part of user testing.
- [ ] Accessibility review with a screen reader (charts have table views; not yet tested with users).

## What would change inside Visa

These would follow the organisation's own policies, which I haven't seen. In general:

- Use the approved model endpoint and gateway instead of Groq, and the approved hosting instead of Cloudflare.
- Check data residency. Groq and Cloudflare process requests outside the region. That is fine for public data and questions that hold no personal data, but internal data from markets with residency rules (for example Saudi Arabia's PDPL) would need an endpoint in an approved location.
- Classify the data. Internal country and issuer data would need access control on the semantic model and on the agent.
- Log usage in line with policy, to measure adoption and spot bad answers.
- Run a privacy and security review before any client-facing use.
