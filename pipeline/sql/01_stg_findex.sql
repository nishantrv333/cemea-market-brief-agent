-- 01 · Staging
-- One row per market x Findex indicator x survey year, typed, limited to the
-- market panel in data/markets.csv. Empty values are dropped here, so every
-- later model only sees reported numbers.
create or replace table stg_findex as
select
    o.iso3,
    m.market,
    m.subregion,
    o.indicator_id,
    cast(o.year as integer)       as survey_year,
    cast(o.value_pct as double)   as value_pct
from raw_findex as o
join raw_markets as m
  on m.iso3 = o.iso3
where o.value_pct is not null;

-- Latest Findex wave per market. A market is only ever described with one
-- wave, so a 2024 number is never mixed with a 2021 number in the same brief.
create or replace table int_market_waves as
select
    iso3,
    max(survey_year)                         as survey_year,
    count(distinct survey_year)              as n_waves,
    count(distinct case when survey_year = 2024 then indicator_id end) as n_indicators_2024
from stg_findex
group by iso3;
