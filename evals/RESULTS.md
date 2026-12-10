# Eval results

43 questions in evals/questions.json: lookups, rankings, comparisons, briefs, region figures and out-of-scope traps.

## Planner: did it turn the question into the right plan?

| Planner | Date | Right plan | Valid JSON plan | Traps refused | Real questions refused | Not run |
|---|---|---|---|---|---|---|
| groq planner (openai/gpt-oss-120b) | 2026-12-10 | 41/41 (100%) | 41/41 | 4/4 | 0 | 2 |
| rule-based planner | 2026-12-10 | 38/43 (88%) | 43/43 | 6/6 | 1 | 0 |

Scores count the questions that were run. When the plan is right, the numbers are right by construction: code reads them from the data. A wrong plan can only produce a wrong *selection* (for example the wrong metric), never an invented figure.

### Misses: rule-based planner

- L04 "What percentage of Nigerians use mobile money?": intent rank != lookup
- L08 "How many Ghanaians got scam calls or texts asking for money?": intent rank != lookup
- L10 "Are wages in Iraq mostly paid into accounts?": metric account != wages_into_account
- R07 "Which market has the most headroom for digital payments?": metric digital_payment != headroom_score
- R08 "Where do merchants most often only take cash?": intent out_of_scope != rank

### Not run yet: groq planner (openai/gpt-oss-120b)

The API refused these calls, so there is no answer to score. The next run asks only these questions.

- O05 "What are interchange fees in the UAE?": Groq's free daily token limit ran out
- O06 "Who is the CEO of Visa?": Groq's free daily token limit ran out

## Baseline: the same lookups asked to a plain chatbot with no data

| Model | Date | Correct (within 2 points) | Wrong or invented | Said unknown | Not run |
|---|---|---|---|---|---|
| plain chatbot, no data (openai/gpt-oss-120b) | 2026-12-10 | 0/11 | 0/11 | 11/11 | 0 |

The plain chatbot invented no figures, but it could not answer any of the 11 lookups either. The agent answers 11 of the same 11 from the data, with the source.
