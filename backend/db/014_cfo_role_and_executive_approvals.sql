-- 014_cfo_role_and_executive_approvals.sql
-- Adds the 'cfo' executive approver role to company_roster and approval_steps
-- so Admin can appoint a CFO / Executive approver for Manager & Finance claims.

alter table public.company_roster
  drop constraint if exists company_roster_role_check;

alter table public.company_roster
  add constraint company_roster_role_check
  check (role in ('employee', 'manager', 'finance', 'cfo', 'admin'));

alter table public.approval_steps
  drop constraint if exists approval_steps_approver_role_check;

alter table public.approval_steps
  add constraint approval_steps_approver_role_check
  check (approver_role in ('manager', 'finance', 'cfo', 'senior_mgmt'));
