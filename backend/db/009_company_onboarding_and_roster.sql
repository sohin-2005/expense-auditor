-- ═══════════════════════════════════════════════════════════════════
-- 009_company_onboarding_and_roster.sql
-- Audixa Enterprise Multi-Tenancy: Company Onboarding, Policies & Roster Auto-Approval
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. Companies Table ──────────────────────────────────────────────
create table if not exists public.companies (
  id           text primary key, -- Normalized company slug/code (e.g. 'acme', 'vertex')
  name         text not null,
  domain       text,             -- e.g. 'acme.com' for auto domain match
  gstin        text,
  currency     text not null default 'INR',
  created_by   uuid references public.users(id) on delete set null,
  settings     jsonb not null default '{}'::jsonb, -- policy thresholds, auto-approval caps, etc.
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Backfill / seed default companies and existing company ids from profiles
insert into public.companies (id, name, currency, settings)
values ('default', 'Default Organization', 'INR', '{"auto_approval_limit": 2000, "receipt_mandatory_limit": 500, "mileage_rate_inr": 12}'::jsonb)
on conflict (id) do nothing;

insert into public.companies (id, name, currency, settings)
select distinct company_id, initcap(company_id), 'INR', '{}'::jsonb
from public.profiles
where company_id is not null and company_id != ''
on conflict (id) do nothing;

-- ── 2. Company Employee Roster Table ─────────────────────────────────
create table if not exists public.company_roster (
  id               uuid primary key default gen_random_uuid(),
  company_id       text not null references public.companies(id) on delete cascade,
  employee_id_code text,
  email            text not null,
  full_name        text not null,
  role             text not null default 'employee' check (role in ('employee', 'manager', 'finance', 'admin')),
  department       text,
  status           text not null default 'active' check (status in ('active', 'invited', 'deactivated')),
  user_id          uuid references public.users(id) on delete set null,
  temp_password    text, -- Optional temporary password hash for first-time login
  created_at       timestamptz not null default now(),
  constraint uq_company_roster_email unique (company_id, email)
);

create index if not exists idx_company_roster_company on public.company_roster(company_id);
create index if not exists idx_company_roster_email on public.company_roster(lower(email));
create index if not exists idx_company_roster_code on public.company_roster(company_id, employee_id_code);

-- ── 3. Users and Profiles Schema Extensions ─────────────────────────
alter table public.users
  add column if not exists must_set_password boolean not null default false;

alter table public.profiles
  add column if not exists department text,
  add column if not exists employee_id_code text;

create index if not exists idx_profiles_employee_code on public.profiles(company_id, employee_id_code);
