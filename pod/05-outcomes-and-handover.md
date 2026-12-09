# 5. Outcomes and handover

## Is it working? What to track

| Outcome | Measure | How |
|---|---|---|
| Saves time | Minutes to a meeting-ready brief, with and without the tool | User testing now; a short in-tool prompt later |
| Trusted | Spot-check accuracy (target 100%); "would use again" | User testing; quarterly spot check of 10 figures |
| Used | Weekly briefs opened, questions asked, repeat users | Usage logging (inside an organisation, per policy) |
| Answers well | Plan accuracy on the eval set; share of live answers using the fallback; refusals | `evals/`; Worker logs (intent and latency only) |
| Data healthy | Checks passing on each build; restatements found | `data/processed/checks.json` |

## Handover note

**What it is:** a static page (`docs/`) built from public data by `pipeline/build.py`, plus one Cloudflare Worker for the AI planner.

**Refreshing data**

| Source | How often | Steps |
|---|---|---|
| Visa Operational Performance Data | Quarterly, with results | 1. Add the new release's CEMEA and Visa Inc. rows (every quarter shown) and all regions for the latest quarter and fiscal year to `data/raw/visa_operational_performance.csv`, with the new `release` label. 2. Run `python pipeline/build.py`. 3. Read checks V1 to V5: V5 lists what Visa restated. |
| SAMA (Saudi Arabia) | Monthly | 1. Pull the latest months from the KAPSARC datasets `pos-transactions` and `atm-stats` (or SAMA's bulletin) into `data/raw/sama_saudi_monthly.csv`. 2. Run the build; checks S1 and S2 must pass. |
| Already-in-market facts | Before each round of client meetings | Add rows to `data/market_context.csv` with a source link. Use `play` to attach a fact to a talking point. |
| Global Findex | Every three years (next wave expected around 2028) | 1. Update `YEARS` in `pipeline/fetch_findex.py` and run it. 2. Run the build and read checks F1 to F6. 3. Re-run the evals. |

**Deploying**
- Page: push to `main`; GitHub Pages serves `/docs`. The GitHub Action rebuilds and runs the checks and evals on every push.
- Worker: `cd agent && npx wrangler deploy`. The secret is `GROQ_API_KEY`. Change the model in `wrangler.toml` (`MODEL`) if Groq retires it, then re-run `node evals/run_evals.mjs --planner groq`.

**Known issues**
- Card and account counts for the September 2026 quarter are missing (not in the parsed release table).
- The rule-based fallback misses demonyms and loose paraphrases (see `evals/RESULTS.md`).
- The Worker rate limit is per instance; use Cloudflare rate-limiting rules for a real deployment.

**Next steps, in order**
1. Run user testing and log the changes in `04-user-testing.md`.
2. Add a second public source for the Gulf (for example central bank payment statistics), where Findex coverage is thin.
3. Inside an organisation: connect internal country and issuer data, and move to the enterprise mapping in `02-build-or-configure.md`.
