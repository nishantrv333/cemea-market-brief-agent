# 1. Discovery

> Status: written **before** talking to users. Everything below is a hypothesis built from the role description and public information. The interview guide at the end is how I would test it in the first week.

## Problem statement (hypothesis)

Commercial teams covering CEMEA banks need a quick, reliable read on a market before a client meeting. Pulling it together by hand from Findex, Visa's releases and old decks is slow, numbers get copied wrongly or go stale, and the result rarely ends in a sharp question to put to the client.

## Users

| User | What they need | What they would do with it |
|---|---|---|
| Account manager / client director | One page before a meeting: the market's headroom and three good questions | Read it on a phone in the taxi; paste two lines into an email |
| Commercial effectiveness / business planning | Consistent market facts across the region; a way to compare markets | Prioritise markets, prepare reviews, answer ad hoc leadership questions |
| Leadership | A single number they can trust, with its source | Quote it in a meeting without double-checking |

## Current workflow (assumed)

1. Meeting gets booked; the account manager or an analyst starts collecting market context.
2. Searches old decks and shared drives for the last country pack.
3. Downloads the Findex spreadsheet (300 indicators, five waves) and filters it for the country.
4. Looks up regional performance in internal reporting or the latest earnings material.
5. Copies figures into slides, writes talking points, sends the draft for review.
6. Reviewer asks "where is this number from?" and "is this the latest?"; one or two rounds of fixes follow.

**Handoffs:** account manager → analyst → reviewer → account manager.
**Time:** unknown. Measuring it is the first job of user testing ([04-user-testing.md](04-user-testing.md)).

## Pain points (assumed)

- Hard to find the right indicator among roughly 300 Findex series, and easy to mix survey waves.
- No peer view: is 56% good for this market? Compared with whom?
- Numbers copied by hand drift from the source, and restated figures go unnoticed (Visa restated 41 figures between two consecutive releases).
- Talking points come out generic ("digital payments are growing").
- General chatbots answer confidently with numbers that are wrong.

## Data

| Data | Access | Notes |
|---|---|---|
| Global Findex 2025 | Public API | Survey, every three years; coverage varies by market |
| Visa Operational Performance Data | Public PDFs, quarterly | Region level only; prior quarters restated |
| Internal card, issuer and merchant data | Not available to me | The obvious next source inside Visa: country and client level |
| CRM / account plans | Not available to me | Would let the brief name the client's own numbers |

## Edge cases and exceptions

- A market missing from the latest wave (the UAE has 2021 only) → label it as older data, never mix waves.
- Partial coverage (Bahrain and Kuwait have 6 of 26 indicators) → show "not surveyed", never zero; fall back to a "start from the bank's own data" talking point.
- Implausible values (0% credit card ownership beside 80% debit card ownership) → treat as missing and log why.
- Questions outside the data (revenue, fees, competitors, forecasts) → refuse and say why.
- Region-only figures → never attribute Visa's CEMEA numbers to a country.

## Constraints

- Public data only for this prototype; no access to Visa systems or its Microsoft 365 tenant.
- Must run free (GitHub Pages, Cloudflare Workers free tier, Groq free tier).
- No personal data at any point.

## What success looks like

| Measure | Target for a pilot |
|---|---|
| Time to a meeting-ready brief | Below the manual time measured in user testing, by at least half |
| Figures that match the source when spot-checked | 100% |
| Users who would use it before their next meeting | 4 of 5 |
| Questions answered correctly or refused correctly | 90%+ on the eval set with the LLM planner |

## Discovery interview guide (week one)

1. Walk me through the last time you prepared for a bank meeting. What did you open first?
2. How long did it take? What took longest?
3. Which numbers did you use, and where did they come from?
4. Has a number in a deck ever been challenged? What happened?
5. What would make you trust a figure you didn't pull yourself?
6. Which existing tools do you already use for this (Power BI reports, Copilot, a shared drive)?
7. If you had one page, what must be on it, and what would you cut?
8. Who else touches the brief before the meeting?
