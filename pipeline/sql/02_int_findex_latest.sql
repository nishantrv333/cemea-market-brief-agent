-- 02 · Intermediate: latest wave, with data-quality rules applied
-- Rule DQ1: a credit-card ownership of exactly 0% next to debit-card
-- ownership of 50%+ is not plausible (seen for Bahrain and Kuwait in the
-- 2024 release). It is treated as missing and the reason is kept.
create or replace table int_findex_latest as
with latest as (
    select s.*
    from stg_findex as s
    join int_market_waves as w
      on w.iso3 = s.iso3
     and w.survey_year = s.survey_year
),
debit as (
    select iso3, value_pct as debit_pct
    from latest
    where indicator_id = 'fin2.t.d'
)
select
    l.iso3,
    l.market,
    l.subregion,
    l.indicator_id,
    l.survey_year,
    case
        when l.indicator_id = 'fin10' and l.value_pct = 0 and d.debit_pct >= 50 then null
        else l.value_pct
    end as value_pct,
    case
        when l.indicator_id = 'fin10' and l.value_pct = 0 and d.debit_pct >= 50
            then 'DQ1: credit card ownership reported as 0% beside 50%+ debit card ownership, treated as missing'
    end as dq_note
from latest as l
left join debit as d
  on d.iso3 = l.iso3;

-- Previous wave per market, used only for "change since" figures.
create or replace table int_findex_previous as
with prev_year as (
    select s.iso3, max(s.survey_year) as prev_year
    from stg_findex as s
    join int_market_waves as w
      on w.iso3 = s.iso3
    where s.survey_year < w.survey_year
    group by s.iso3
)
select s.iso3, s.indicator_id, s.survey_year as prev_year, s.value_pct
from stg_findex as s
join prev_year as p
  on p.iso3 = s.iso3
 and p.prev_year = s.survey_year;
