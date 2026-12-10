# 2. Build or configure?

The rule I followed: before writing code, check whether something that already exists can be configured, integrated or simplified to do the job.

## Options considered

| Option | What it would give | Gap | Verdict |
|---|---|---|---|
| World Bank's own Findex tools (Data360, visualisation pages) | Country charts and downloads | No CEMEA peer view, no brief, nothing for a meeting | Use as the source, not the product |
| A general chatbot (ChatGPT, Copilot chat) | Answers in plain English | Has no access to the data: in the baseline eval it said "unknown" to all 11 Findex lookups. It did not invent figures, but it could not answer | Not safe for client-facing numbers |
| Power BI report on the same marts | Dashboards, filters, Copilot in Power BI for Q&A | The brief and talking points still need writing; Q&A quality depends on the semantic model | **Configure, inside Visa** (see mapping) |
| Copilot Studio agent | Chat inside Teams, grounded on SharePoint or Dataverse, actions via Power Automate | Free-text answers over documents can still misquote numbers unless they are tied to structured data | **Configure, inside Visa**, with the plan-and-validate pattern below |
| Custom build (this repo) | Full control of the pattern; runs anywhere for a demo | Another app to maintain if it stays standalone | Built here as a **portable prototype**: no access to Visa's tenant |

## Why I still built it

I had no access to Visa's Microsoft 365, Power Platform or BigQuery, and the hiring team needs something it can open in a browser. The point of the build is the **pattern**, not the hosting:

1. Data goes through SQL models and automated checks before anyone sees it.
2. Briefs are deterministic, so every line traces to a figure.
3. The LLM only produces a plan from an allow-list; code computes the answer; a validator rejects anything else.

That pattern moves to the enterprise stack with little change.

## How it would map onto Visa's stack

| This prototype | Enterprise equivalent | Build or configure |
|---|---|---|
| `data/raw` + `pipeline/fetch_findex.py` | Scheduled ingestion into BigQuery (or Power BI Dataflows) | Configure |
| `pipeline/sql/*.sql` (DuckDB) | Same SQL as BigQuery views; dialect differences are noted in the files | Port (small) |
| `pipeline/checks.py` | Data quality tests in the pipeline (dbt tests, scheduled queries), alerting to the owner | Configure + port |
| Market metrics mart | Power BI semantic model over the BigQuery views | Configure |
| Compare and Region sections | Power BI report pages | Configure |
| Briefs (`pipeline/briefs.py`) | Power Automate flow filling a Word or PowerPoint template from the semantic model, saved to SharePoint | Configure, plus a small amount of logic |
| Ask the data (planner + validator + executor) | Copilot Studio agent in Teams; a topic or action sends the question to the planner, then a Power Automate flow or custom connector runs the allow-listed query | Configure, plus a small custom connector |
| Cloudflare Worker + Groq | The organisation's approved model endpoint, behind its gateway | Configure (governance-led) |
| GitHub Pages | Teams tab or SharePoint page | Configure |

## What I would add first inside Visa

1. Country-level and issuer-level data from internal reporting, so the brief can show the client's own numbers next to the market's.
2. The client's account plan from CRM, so talking points reference what was agreed last time.
3. Usage logging under the organisation's policy, to measure adoption ([05-outcomes-and-handover.md](05-outcomes-and-handover.md)).
