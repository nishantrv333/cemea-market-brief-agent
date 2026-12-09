-- 03 · Mart: one row per market, one column per metric
-- Conditional aggregation keeps this portable (BigQuery has no PIVOT on
-- older datasets and DuckDB's PIVOT syntax differs).
create or replace table mart_market_metrics as
with wide as (
    select
        iso3,
        market,
        subregion,
        max(survey_year) as survey_year,
        max(case when indicator_id = 'account.t.d'       then value_pct end) as account,
        max(case when indicator_id = 'fiaccount.t.d'     then value_pct end) as bank_account,
        max(case when indicator_id = 'mobileaccount.t.d' then value_pct end) as mobile_money,
        max(case when indicator_id = 'dig.acc'           then value_pct end) as digital_account,
        max(case when indicator_id = 'fin2.t.d'          then value_pct end) as debit_card,
        max(case when indicator_id = 'fin10'             then value_pct end) as credit_card,
        max(case when indicator_id = 'fin22g'            then value_pct end) as used_credit_card,
        max(case when indicator_id = 'g20.any'           then value_pct end) as digital_payment,
        max(case when indicator_id = 'g20.made'          then value_pct end) as made_digital_payment,
        max(case when indicator_id = 'merchant.pay'      then value_pct end) as merchant_payment,
        max(case when indicator_id = 'fin25e2'           then value_pct end) as instore_card_phone,
        max(case when indicator_id = 'fin27a'            then value_pct end) as online_digital_payment,
        max(case when indicator_id = 'fin27b'            then value_pct end) as cash_on_delivery,
        max(case when indicator_id = 'fin26a'            then value_pct end) as bills_online,
        max(case when indicator_id = 'fin32'             then value_pct end) as wages,
        max(case when indicator_id = 'fin32.acc'         then value_pct end) as wages_into_account,
        max(case when indicator_id = 'fin25e4d'          then value_pct end) as cash_habit,
        max(case when indicator_id = 'fin25e4a'          then value_pct end) as cash_only_merchant,
        max(case when indicator_id = 'fin25e4b'          then value_pct end) as cash_cheaper,
        max(case when indicator_id = 'fin25e4c'          then value_pct end) as distrust_digital,
        max(case when indicator_id = 'con1'              then value_pct end) as phone,
        max(case when indicator_id = 'con9a'             then value_pct end) as smartphone,
        max(case when indicator_id = 'con18'             then value_pct end) as phone_locked,
        max(case when indicator_id = 'con21'             then value_pct end) as scam_contact,
        max(case when indicator_id = 'con22'             then value_pct end) as scam_paid
    from int_findex_latest
    group by iso3, market, subregion
),
prev as (
    select
        iso3,
        max(prev_year) as prev_year,
        max(case when indicator_id = 'account.t.d'  then value_pct end) as account_prev,
        max(case when indicator_id = 'merchant.pay' then value_pct end) as merchant_payment_prev,
        max(case when indicator_id = 'g20.any'      then value_pct end) as digital_payment_prev
    from int_findex_previous
    group by iso3
)
select
    w.*,
    p.prev_year,
    100 - w.account                              as unbanked,
    w.account - w.merchant_payment               as activation_gap,
    w.wages - w.wages_into_account               as wage_gap,
    w.mobile_money - w.debit_card                as wallet_card_gap,
    w.debit_card - w.credit_card                 as credit_gap,
    case when w.cash_on_delivery + w.online_digital_payment > 0
         then 100 * w.cash_on_delivery / (w.cash_on_delivery + w.online_digital_payment)
    end                                          as cod_share,
    w.account - p.account_prev                   as account_change,
    w.merchant_payment - p.merchant_payment_prev as merchant_payment_change,
    w.digital_payment - p.digital_payment_prev   as digital_payment_change
from wide as w
left join prev as p
  on p.iso3 = w.iso3;
