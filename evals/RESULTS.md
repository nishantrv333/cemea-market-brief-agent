# Eval results

43 questions in evals/questions.json: lookups, rankings, comparisons, briefs, region figures and out-of-scope traps.

## Planner: did it turn the question into the right plan?

| Planner | Date | Right plan | Valid JSON plan | Traps refused | Real questions refused |
|---|---|---|---|---|---|
| rule-based planner | 2026-12-09 | 38/43 (88%) | 43/43 | 6/6 | 1 |

When the plan is right, the numbers are right by construction: code reads them from the data. A wrong plan can only produce a wrong *selection* (for example the wrong metric), never an invented figure.

### Misses: rule-based planner

- L04 "What percentage of Nigerians use mobile money?": intent rank != lookup
- L08 "How many Ghanaians got scam calls or texts asking for money?": intent rank != lookup
- L10 "Are wages in Iraq mostly paid into accounts?": metric account != wages_into_account
- R07 "Which market has the most headroom for digital payments?": metric digital_payment != headroom_score
- R08 "Where do merchants most often only take cash?": intent out_of_scope != rank
