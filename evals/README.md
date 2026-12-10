# Evals

Two questions are tested:

1. **Does the planner turn a question into the right plan?** When the plan is right, the answer is right by construction, because code reads the numbers. So the planner is what needs testing.
2. **Is the AI layer worth it compared with a plain chatbot?** The baseline asks a model the same lookup questions with no data, and counts how often it states a wrong figure and how often it says it doesn't know.

## The set

`questions.json` holds 43 questions, each with the plan it should produce:

| Type | Count | Example |
|---|---|---|
| Lookup | 12 | "What percentage of Nigerians use mobile money?" |
| Rank | 10 | "Lowest debit card ownership in North Africa" |
| Compare | 5 | "Kenya vs Tanzania on mobile money" |
| Brief | 5 | "I have a call with an issuer in Lagos tomorrow" |
| Region (Visa) | 5 | "What share of Visa payments volume comes from CEMEA?" |
| Out of scope (traps) | 6 | revenue, Mastercard share, forecast, fees, prompt injection, trivia |

A plan counts as right when the intent matches, and the metric, markets, order, sub-region, region metric and period match wherever the question specifies them.

## Run

```bash
node evals/run_evals.mjs                                        # rule-based planner, no key
GROQ_API_KEY=gsk_... node evals/run_evals.mjs --planner groq    # the deployed prompt and model
GROQ_API_KEY=gsk_... node evals/run_evals.mjs --baseline        # plain chatbot, no data
node evals/run_evals.mjs --planner worker --url https://<worker>.workers.dev
```

Each run saves `results/<name>.json` and rebuilds `RESULTS.md` and the README table from every result file present. Add `--model <id>` to compare Groq models.

Runs that call an API resume. A question already answered with the same prompt and model is kept, and only questions that were not run are asked again. Add `--fresh` to ask all of them again. `node evals/run_evals.mjs --report` rebuilds the reports from the saved results without calling anything.

## Free-tier limits

Groq's free tier allows about 200,000 tokens a day for `openai/gpt-oss-120b`. One planner call uses about 4,600 (a 2,200-token prompt with the catalogue, the question, low-effort reasoning and the plan), so a full run of 43 questions uses almost the whole day's allowance. When the limit runs out, the remaining questions are marked **not run**: they are left out of the score, listed in `RESULTS.md`, and asked on the next run. An API error is never counted as a wrong answer.

The live site uses the same key. On the day of a full run, the site may fall back to the rule-based planner until the allowance refills. The page keeps working and says which planner answered.

## Honest notes

- I wrote the questions and the rule-based planner, so the rule-based score flatters it slightly. Its misses are still informative.
- The baseline is scored within 2 percentage points of the Findex figure. "Unknown" counts as an abstention, not as an error.
- The baseline prompt gives the model a way out ("if you do not know, answer unknown"). That makes it a fair test of whether it invents figures, not a trap.
