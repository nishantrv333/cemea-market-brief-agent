# CEMEA Market Brief Agent

**Live demo: https://nishantrv333.github.io/cemea-market-brief-agent/**

A one-page payments brief for any of 28 markets in Central Europe, the Middle East and Africa, ready before a bank meeting. You can also ask the data questions in plain English. It is built on public data only: World Bank Global Findex 2025, Visa's published CEMEA figures and the Saudi central bank's monthly payment statistics. The AI reads the question; code computes every number.

![Market brief for Kenya](docs/screenshot.png)

## The problem

Before meeting a bank, someone on a commercial team needs a quick view of the market: how many adults have accounts, how many actually pay merchants digitally, where cash still wins, and what could go wrong. Today that usually means opening the Findex spreadsheet, a couple of PDFs and an old deck, then copying numbers into slides. That is slow, and copied numbers drift.

I wrote this before speaking to any users, so the problem statement is a hypothesis. [pod/01-discovery.md](pod/01-discovery.md) sets out the workflow I assumed and the interview guide I would use to check it in week one.

## What it does

- **Market brief.** Pick a market with one tap. You get four headline measures (each with its survey margin of error) against sub-region and panel medians, three questions for the bank, the headroom, a risk lens on scams and trust, what is already live in the market (with sources), and a placeholder for internal data. Saudi Arabia adds monthly central-bank figures. Copy it as text or print it to PDF. Deep links work: `#brief/EGY`.
- **Ask the data.** An LLM turns the question into a small JSON plan: intent, metric and markets. A validator checks the plan against an allow-list, and code reads the answer from the data. Each answer shows the plan, the equivalent SQL and the sources. Questions the data can't answer (revenue, fees, competitors, forecasts) are refused instead of guessed.
- **Compare markets.** Every market on any of 37 measures. Toggle the survey margin to see which gaps are real. For the scores, drag the weight sliders and watch whether the ranking holds.
- **Region at a glance.** Visa's CEMEA payments volume, growth, cash share and average payment, set against Visa overall and the other regions.

## Six things the data shows

1. **Cards are issued but still used for cash.** In FY26, 34% of Visa's CEMEA volume was cash withdrawals, against 14% across Visa as a whole. The average CEMEA payment was $30, against $46 across Visa. ([Visa Q4 FY26](https://s1.q4cdn.com/050606653/files/content_files/4Q26-Visa-Operational-Performance-Data_vFINAL.pdf))
2. **Having an account is not the same as paying digitally.** Across 25 markets, the median gap between adults with an account and adults who made a digital merchant payment is 34 points. In Kenya, 90% have an account and 56% paid a merchant digitally.
3. **Habit, not access.** In Tanzania, 50% of adults paid in store with cash mainly because they are used to it; in Uganda, 46%. That calls for a different move from building acceptance.
4. **Scams rise with mobile money.** 55% of adults in Tanzania and 49% in Kenya got a call or SMS from a stranger asking for money in the past year. Any adoption push there needs a security story.
5. **In Saudi Arabia, phones have overtaken cards at the till.** Phone wallets made 57% of contactless shop sales in July 2026, and ATM withdrawals fell to 31% of SAMA's consumer-spending total (ATM plus shop and online card payments), from 34% a year earlier. ([SAMA monthly statistics](https://www.sama.gov.sa/en-US/Statistics/Pages/MonthlyStatistics.aspx), via the KAPSARC open data portal)
6. **Sources move.** Between its Q3 and Q4 FY26 releases, Visa restated 41 figures for the same quarters (CEMEA payments transactions for June 2026, for example, went from 8,581m to 8,634m). The pipeline keeps both releases, always uses the latest and logs each change.

## How it works

```
data/raw  (Findex API pull + Visa PDF tables, with source URLs)
   │
   ▼  pipeline/sql/01-05   DuckDB, written to port to BigQuery (dialect differences noted inline)
staging → latest wave per market → market metrics mart → peer medians and ranks → Visa CEMEA mart
   │
   ▼  pipeline/checks.py   13 checks: ranges, subset rules, implausible zeros, stale waves, coverage, Visa totals and restatements, SAMA gaps
   ▼  pipeline/briefs.py   scores + one brief per market, deterministic, every line traceable to a figure
   ▼  docs/index.html      one self-contained page (no libraries, no outside requests)

Ask the data:
question ──► planner (LLM via Cloudflare Worker, or rule-based fallback) ──► JSON plan
         ──► validatePlan(): allow-listed intents, metrics, markets only ──► executePlan(): numbers read from data
```

- **The LLM never writes a number.** It can only choose from the catalogue in `pipeline/metrics.py`. A bad plan is rejected and the rule-based planner answers instead; the answer says which planner ran.
- **The API key never reaches the browser.** It lives as a secret on a small Cloudflare Worker (`agent/worker.js`), which locks requests to this site's origin, caps question length and rate-limits callers.
- **The page works with no AI at all.** If the worker is down, the rule-based planner covers the common phrasings, and the briefs never needed a model in the first place.

## Evals

`evals/questions.json` has 43 questions: lookups, rankings, comparisons, briefs, region figures and six traps (revenue, competitors, a forecast, fees, prompt injection, trivia). The eval runner scores whether each question became the right plan. A baseline asks a plain chatbot the same lookup questions with no data: does it state a wrong figure, or say it doesn't know?

<!-- EVALS:START -->
| Planner | Right plan | Traps refused | Real questions wrongly refused |
|---|---|---|---|
| Groq planner (openai/gpt-oss-120b) | 41/41 (100%) | 4/4 | 0 |
| Rule-based planner | 38/43 (88%) | 6/6 | 1 |

*Groq planner (openai/gpt-oss-120b): 2 of 43 questions not run yet (Groq's free daily token limit ran out). The next run asks only those.*

| Plain chatbot, no data | Correct figure (within 2 points) | Wrong or invented | Said unknown |
|---|---|---|---|
| Plain chatbot, no data (openai/gpt-oss-120b) | 0/11 | 0/11 | 11/11 |

The plain chatbot invented no figures, but it could not answer any of the 11 lookups either. The agent answers 11 of the same 11 from the data, with the source.
<!-- EVALS:END -->

The AI planner's score and the plain-chatbot baseline are added to this table automatically by the "Run AI evals" GitHub Action (Actions tab → Run AI evals → Run workflow).

The rule-based misses are the reason the LLM planner exists: demonyms ("Nigerians"), loose paraphrases ("where do merchants only take cash?"). Full results and misses are in [evals/RESULTS.md](evals/RESULTS.md); how to run them is in [evals/README.md](evals/README.md).

## Answers to the questions a senior reviewer would ask

| Question | Where it's handled |
|---|---|
| "Do you know what's already in the market?" | `data/market_context.csv` holds verified launches with sources (M-PESA GlobalPay in Kenya, easypaisa in Pakistan, MTN MoMo's Mastercard card in Uganda). Talking points switch their question when something is already live. |
| "Is a 3-point gap real?" | Every survey figure shows its margin (about ±3 points with roughly 1,000 adults per market). Compare has a toggle that draws the margins. |
| "Aren't the scores arbitrary?" | Each score shows how far a market's rank moves across every weighting (20 or 72 combinations). Compare has sliders to test it live. |
| "Our teams already have better data." | Each brief has a clearly marked slot for internal data; `pod/02-build-or-configure.md` maps where it would come from. |
| "The Gulf data is thin." | Saudi Arabia now has monthly SAMA figures to July 2026. The UAE is still limited to Findex 2021: no public monthly card series was usable. |

## Governance in one paragraph

No personal data is used or stored. The worker logs only the plan's intent and its latency, never the question. Data licences are recorded in [data/raw/SOURCES.md](data/raw/SOURCES.md). Visa's figures are region-level and are never attributed to a country. Scores are relative to this 28-market panel, use equal weights and are not forecasts. Markets with older or partial survey data are labelled on the page. The full model card, risks and controls are in [pod/03-governance.md](pod/03-governance.md).

## Run it yourself

```bash
pip install -r requirements.txt
python pipeline/build.py          # SQL models, checks, briefs, docs/index.html
node evals/run_evals.mjs          # planner evals (rule-based; no key needed)
open docs/index.html              # or serve the docs/ folder
```

Turn on the AI planner (free tiers are enough, no Terminal needed):

1. Get a Groq API key at console.groq.com.
2. In the Cloudflare dashboard, create a Worker and paste in `agent/worker-dashboard.js` (one file holding the worker, the prompt and the catalogue). Add the secret `GROQ_API_KEY` and the text variable `ALLOWED_ORIGINS` = `https://nishantrv333.github.io`. With Node installed, `cd agent && npx wrangler deploy` does the same from `wrangler.toml`.
3. Paste the worker URL into `docs/config.js`. The status line on the Ask tab turns green.
4. Publish: in the repo settings, under Pages, deploy from the `main` branch, folder `/docs`.
5. Add `GROQ_API_KEY` as a GitHub Actions secret and run the "Run AI evals" workflow to score the AI planner.

## Repo map

| Path | What's there |
|---|---|
| `data/raw/` | Source files exactly as pulled or transcribed, plus `SOURCES.md` |
| `data/market_context.csv` | Verified "already in market" launches, each with a source link |
| `data/processed/` | Mart outputs, the check report, the restatement log and the briefs as JSON |
| `pipeline/` | `build.py` (entry point), `sql/` models, `checks.py`, `briefs.py`, `metrics.py` (the allow-list), `fetch_findex.py` |
| `site/` | Page source: template, CSS, charts, app, `agent-core.js` (plan validation and execution) |
| `docs/` | The built site served by GitHub Pages |
| `agent/` | Cloudflare Worker, the planner prompt (shared with the evals), the catalogue it may use, and `worker-dashboard.js` (all three in one file for pasting into Cloudflare) |
| `evals/` | Question set, runner and results |
| `pod/` | Discovery, build-or-configure, governance, user testing, outcomes and handover |

## Limitations

- Findex is a survey: figures carry sampling error (shown on the page), and the latest wave is 2024. The UAE was not in the 2024 wave (its brief uses 2021 and says so), and Bahrain, Kuwait, Algeria and Ukraine have partial coverage.
- Visa's figures are for the region only, so country briefs can't show Visa's own country performance. Inside Visa, that is the first data source I would connect.
- The talking points are rule-based plays chosen by how far a market stands out from the panel. They are prompts for a conversation, not recommendations. "Already in market" covers only the launches listed in `data/market_context.csv`.
- No user testing has happened yet. [pod/04-user-testing.md](pod/04-user-testing.md) is the plan.

---
Built by [Nishant Vatnal](https://www.linkedin.com/in/nishant-vatnal) as an independent portfolio project. Not affiliated with or endorsed by Visa.
