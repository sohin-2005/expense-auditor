-- =================================================================
-- 011_employee_payout_details.sql
-- Adds employee bank & UPI reimbursement payout fields on profiles.
-- =================================================================

alter table public.profiles
  add column if not exists bank_account_holder text,
  add column if not exists bank_account_number text,
  add column if not exists bank_ifsc           text,
  add column if not exists upi_id              text;
