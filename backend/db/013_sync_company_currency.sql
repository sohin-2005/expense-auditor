-- =================================================================
-- 013_sync_company_currency.sql
-- Aligns existing expenses and claims whose transaction currency
-- matches their company's configured currency (e.g. INR -> INR),
-- removing accidental USD conversion/default labels.
-- =================================================================

update public.expenses e
set
  base_currency = upper(c.currency),
  fx_rate = 1.0,
  amount_base = round(e.amount::numeric, 2)
from public.companies c
where e.company_id = c.id
  and c.currency is not null
  and upper(coalesce(e.currency, '')) = upper(c.currency)
  and (
    e.base_currency is distinct from upper(c.currency)
    or e.amount_base is distinct from round(e.amount::numeric, 2)
  );

update public.claims cl
set
  currency = upper(c.currency),
  total_amount = coalesce((
    select round(sum(coalesce(e.amount_base, e.amount, 0))::numeric, 2)
    from public.expenses e
    where e.claim_id = cl.id
  ), 0)
from public.companies c
where cl.company_id = c.id
  and c.currency is not null
  and upper(coalesce(cl.currency, 'USD')) <> upper(c.currency);
