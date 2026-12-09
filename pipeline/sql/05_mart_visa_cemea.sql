-- 05 · Mart: Visa's published CEMEA figures
-- Visa restates prior quarters in later releases, so each period keeps the
-- figure from the most recent release (Q4FY26 > Q3FY26 as text).
create or replace table mart_visa_latest as
with ranked as (
    select
        *,
        row_number() over (
            partition by period_end, period_type, region
            order by release desc
        ) as rn
    from raw_visa
)
select
    release,
    period_end,
    period_type,
    region,
    total_volume_bn,
    payments_volume_bn,
    pv_growth_nominal_pct,
    pv_growth_constant_pct,
    tv_growth_constant_pct,
    payments_txns_m,
    cash_volume_bn,
    cash_txns_m,
    accounts_m,
    cards_m,
    round(100 * cash_volume_bn / total_volume_bn, 1)    as cash_share_pct,
    round(1000 * payments_volume_bn / payments_txns_m, 2) as avg_ticket_usd
from ranked
where rn = 1;

-- CEMEA beside Visa as a whole, per period.
create or replace table mart_visa_cemea as
select
    c.period_end,
    c.period_type,
    c.release,
    c.payments_volume_bn,
    c.pv_growth_nominal_pct,
    c.pv_growth_constant_pct,
    c.payments_txns_m,
    c.total_volume_bn,
    c.cash_volume_bn,
    c.cash_share_pct,
    c.avg_ticket_usd,
    c.accounts_m,
    c.cards_m,
    v.pv_growth_constant_pct                                   as visa_pv_growth_constant_pct,
    v.cash_share_pct                                           as visa_cash_share_pct,
    v.avg_ticket_usd                                           as visa_avg_ticket_usd,
    round(100 * c.payments_volume_bn / v.payments_volume_bn, 2) as share_of_visa_pv_pct
from mart_visa_latest as c
join mart_visa_latest as v
  on v.period_end = c.period_end
 and v.period_type = c.period_type
 and v.region = 'Visa Inc.'
where c.region = 'CEMEA';
