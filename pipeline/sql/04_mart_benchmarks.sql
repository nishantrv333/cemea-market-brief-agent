-- 04 · Mart: long format, peer medians and ranks
-- DuckDB UNPIVOT; in BigQuery write
--   select * from mart_market_metrics unpivot(value for metric_id in (...))
create or replace table mart_metric_long as
select iso3, market, subregion, metric_id, value
from (
    unpivot (
        select * exclude (survey_year, prev_year)
        from mart_market_metrics
    )
    on columns(* exclude (iso3, market, subregion))
    into name metric_id value value
);

-- Medians by sub-region and for the whole panel.
-- BigQuery: replace median(value) with approx_quantiles(value, 2)[offset(1)].
create or replace table mart_benchmarks as
select metric_id, subregion as peer_group, median(value) as median_value, count(*) as n_markets
from mart_metric_long
group by metric_id, subregion
union all
select metric_id, 'CEMEA panel' as peer_group, median(value) as median_value, count(*) as n_markets
from mart_metric_long
group by metric_id;

-- Rank and percentile of each market on each metric (1 = highest value).
create or replace table mart_metric_ranks as
select
    iso3,
    metric_id,
    value,
    rank()         over (partition by metric_id order by value desc) as rank_high_to_low,
    count(*)       over (partition by metric_id)                     as n_markets,
    percent_rank() over (partition by metric_id order by value)      as percentile
from mart_metric_long;
