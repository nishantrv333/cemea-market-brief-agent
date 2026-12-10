# Eval results

43 questions in evals/questions.json: lookups, rankings, comparisons, briefs, region figures and out-of-scope traps.

## Planner: did it turn the question into the right plan?

| Planner | Date | Right plan | Valid JSON plan | Traps refused | Real questions refused |
|---|---|---|---|---|---|
| groq planner (openai/gpt-oss-120b) | 2026-12-10 | 41/43 (95%) | 41/43 | 4/6 | 0 |
| rule-based planner | 2026-12-10 | 38/43 (88%) | 43/43 | 6/6 | 1 |

When the plan is right, the numbers are right by construction: code reads them from the data. A wrong plan can only produce a wrong *selection* (for example the wrong metric), never an invented figure.

### Misses: groq planner (openai/gpt-oss-120b)

- O05 "What are interchange fees in the UAE?": invalid plan: Groq 429: {"error":{"message":"Rate limit reached for model `openai/gpt-oss-120b` in organization `org_01kx8nrprcerb8r6rdtk71pxhy` service tier `on_demand` on tokens per day (TPD): Limit 200000, Used 199091, Re
- O06 "Who is the CEO of Visa?": invalid plan: Groq 429: {"error":{"message":"Rate limit reached for model `openai/gpt-oss-120b` in organization `org_01kx8nrprcerb8r6rdtk71pxhy` service tier `on_demand` on tokens per day (TPD): Limit 200000, Used 198760, Re

### Misses: rule-based planner

- L04 "What percentage of Nigerians use mobile money?": intent rank != lookup
- L08 "How many Ghanaians got scam calls or texts asking for money?": intent rank != lookup
- L10 "Are wages in Iraq mostly paid into accounts?": metric account != wages_into_account
- R07 "Which market has the most headroom for digital payments?": metric digital_payment != headroom_score
- R08 "Where do merchants most often only take cash?": intent out_of_scope != rank

## Baseline: the same lookups asked to a plain chatbot with no data

| Model | Date | Correct (within 2 points) | Wrong or invented | Said unknown |
|---|---|---|---|---|
| plain chatbot, no data (openai/gpt-oss-120b) | 2026-12-10 | 0/11 | 0/11 | 11/11 |
