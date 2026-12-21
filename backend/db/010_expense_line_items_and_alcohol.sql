-- =================================================================
-- 010_expense_line_items_and_alcohol.sql
-- Adds alcohol detection flag and parsed line items JSONB columns
-- to public.expenses (used by POST /extract-receipt & audit view).
-- =================================================================

alter table public.expenses
  add column if not exists has_alcohol boolean not null default false,
  add column if not exists line_items  jsonb not null default '[]'::jsonb;
