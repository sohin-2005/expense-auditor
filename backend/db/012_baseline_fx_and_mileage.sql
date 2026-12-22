-- =================================================================
-- 012_baseline_fx_and_mileage.sql
-- Seeds historical baseline FX rates effective 2020-01-01 so
-- receipts dated before container creation convert cleanly, and
-- backfills baseline mileage rates for existing companies.
-- =================================================================

insert into public.fx_rates (base_currency, currency, rate_date, rate_to_base, source)
values
  ('USD', 'USD', date '2020-01-01', 1.000000, 'seed'),
  ('USD', 'EUR', date '2020-01-01', 1.085000, 'seed'),
  ('USD', 'GBP', date '2020-01-01', 1.270000, 'seed'),
  ('USD', 'INR', date '2020-01-01', 0.012000, 'seed'),
  ('USD', 'CAD', date '2020-01-01', 0.740000, 'seed'),
  ('USD', 'AUD', date '2020-01-01', 0.650000, 'seed'),
  ('USD', 'SGD', date '2020-01-01', 0.740000, 'seed'),
  ('USD', 'AED', date '2020-01-01', 0.272300, 'seed'),
  ('USD', 'JPY', date '2020-01-01', 0.006700, 'seed'),
  ('INR', 'INR', date '2020-01-01', 1.000000, 'seed'),
  ('INR', 'USD', date '2020-01-01', 83.333333, 'seed'),
  ('INR', 'EUR', date '2020-01-01', 90.416667, 'seed'),
  ('INR', 'GBP', date '2020-01-01', 105.833333, 'seed'),
  ('INR', 'CAD', date '2020-01-01', 61.666667, 'seed'),
  ('INR', 'AUD', date '2020-01-01', 54.166667, 'seed'),
  ('INR', 'SGD', date '2020-01-01', 61.666667, 'seed'),
  ('INR', 'AED', date '2020-01-01', 22.691667, 'seed'),
  ('INR', 'JPY', date '2020-01-01', 0.558333, 'seed')
on conflict (base_currency, currency, rate_date) do nothing;

insert into public.mileage_rates (company_id, unit, rate, currency, effective_from)
values ('default', 'km', 0.21, 'USD', date '2020-01-01')
on conflict (company_id, unit, effective_from) do nothing;
