# Sources

Everything in this repo comes from two public sources. Nothing is simulated.

## 1. World Bank Global Findex 2025

- What: nationally representative survey of adults (15+) on accounts, payments, cards, mobile money, phones and digital safety. 2024 survey wave, published 2025.
- Where: https://www.worldbank.org/en/publication/globalfindex
- How it was pulled: World Bank Indicators API, source 28 (Global Findex database, last updated 2025-10-06), retrieved 9 December 2026.
  `pipeline/fetch_findex.py` repeats the exact query.
- File: `findex_2025_observations.csv` (28 markets + World, 26 indicators, waves 2021 to 2024; empty value = not reported).
- Definitions: `findex_indicator_catalogue.csv` (name and definition of each indicator, from the same API).
- Licence: CC BY 4.0. Cite as World Bank, Global Findex Database 2025.

## 2. Visa Inc. Operational Performance Data

- What: Visa's quarterly regional figures (payments volume, cash volume, transactions, accounts, cards) published with its results.
  Region level only. Visa defines CEMEA as countries in Central Europe, the Middle East and Africa, excluding several EU countries in Central Europe, Israel and Turkey (footnote of the release).
- Releases used:
  - Q4 FY26 (quarter to 30 September 2026): https://s1.q4cdn.com/050606653/files/content_files/4Q26-Visa-Operational-Performance-Data_vFINAL.pdf
  - Q3 FY26 (quarter to 30 June 2026): https://s1.q4cdn.com/050606653/files/doc_financials/2026/q3/Q3FY26-Visa-Operational-Performance-Data.pdf
- File: `visa_operational_performance.csv`. Transcribed by hand from the PDF tables: CEMEA and Visa Inc. rows for every quarter in each release,
  plus every region for the latest quarter and FY26. The `release` column records which PDF each row came from.
- Why two releases: Visa restates earlier quarters. Keeping both lets `pipeline/checks.py` (check V5) list every restated figure,
  and the marts always use the latest release.
- Checks that guard the transcription: V1 (total = payments + cash), V2 (regions sum to Visa Inc.), V3 (reported growth matches
  growth recomputed from volumes), V4 (four quarters sum to the fiscal year). A typo in the CSV would fail at least one of them.
- Note: the Q4 FY26 parse did not include the accounts and cards columns for the September 2026 quarter, so card counts stop at June 2026.

## 3. Saudi Central Bank (SAMA) monthly payment statistics

- What: monthly point-of-sale sales and transactions (including contactless by card and by phone), mada e-commerce sales, ATM cash withdrawals, cards issued and terminals.
- Where: SAMA's monthly statistical bulletin (https://www.sama.gov.sa/en-US/Statistics/Pages/MonthlyStatistics.aspx), pulled from the KAPSARC open data portal, which republishes it
  (datasets `pos-transactions` and `atm-stats` on data.kapsarc.org), retrieved 9 December 2026.
- File: `sama_saudi_monthly.csv`, July 2024 to July 2026. SAR billions unless the column says otherwise.
- Cross-check: March 2026 matches the SAMA figures reported in the press (POS SAR 66.1bn, ATM withdrawals SAR 48.6bn, mada e-commerce SAR 35.4bn).
- Checks: S1 (no missing months), S2 (contactless sales never exceed total POS sales).

## 4. "Already in market" facts

`data/market_context.csv`: public launches checked against a primary or reputable source (company press releases, Dawn). Each row has its link.
Only markets with a verified entry show facts; the others say so.

## Market list

`data/markets.csv` is my selection of 28 CEMEA markets that Findex covers, grouped into sub-regions for peer comparison.
It is not Visa's internal market list, which may differ.
