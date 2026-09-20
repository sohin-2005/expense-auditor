-- ═══════════════════════════════════════════════════════════════════
-- 008_automation_blueprint.sql
-- Audixa Automation Blueprint: Compiled Policy Engine, State Machine Events,
-- Risk Routing, India GST Compliance, and Maker-Checker Payout Batches
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. Profile Extensions (Org hierarchy, grade & city tiers) ──────
alter table public.profiles
  add column if not exists manager_id uuid references public.profiles(id) on delete set null,
  add column if not exists grade text default 'L3',
  add column if not exists default_cost_center text,
  add column if not exists home_city_tier text default 'Tier-1';

create index if not exists idx_profiles_manager_id on public.profiles(manager_id);
create index if not exists idx_profiles_company_grade on public.profiles(company_id, grade);

-- ── 2. Claim Extensions (Department, cost center, project) ─────────
alter table public.claims
  add column if not exists department text,
  add column if not exists cost_center text,
  add column if not exists project_code text,
  add column if not exists risk_score int default 0,
  add column if not exists risk_band text default 'Low',
  add column if not exists current_lane text default 'auto',
  add column if not exists is_sampled boolean default false;

-- ── 3. Expense Extensions (Partial approval, GST, audit & INR) ─────
alter table public.expenses
  add column if not exists approved_amount numeric,
  add column if not exists fx_rate numeric(18, 6),
  add column if not exists amount_inr numeric(14, 2),
  add column if not exists trip_id uuid references public.travel_plans(id) on delete set null,
  add column if not exists gst jsonb,
  add column if not exists risk_score int default 0,
  add column if not exists audit jsonb;

create index if not exists idx_expenses_trip_id on public.expenses(trip_id);

-- ── 4. Compiled Policy Versions & Rules ────────────────────────────
create table if not exists public.policy_versions (
  id               uuid primary key default gen_random_uuid(),
  company_id       text not null,
  version          int not null,
  source_file_path text,
  status           text not null default 'draft' check (status in ('draft', 'active', 'retired')),
  activated_at     timestamptz,
  created_at       timestamptz not null default now(),
  unique (company_id, version)
);

create table if not exists public.policy_rules (
  id                uuid primary key default gen_random_uuid(),
  policy_version_id uuid not null references public.policy_versions(id) on delete cascade,
  rule_key          text not null,
  rule              jsonb not null,
  source_clause     text,
  reviewed_by       uuid references public.profiles(id),
  review_status     text not null default 'approved' check (review_status in ('pending', 'approved', 'rejected')),
  created_at        timestamptz not null default now()
);

create index if not exists idx_policy_rules_version on public.policy_rules(policy_version_id);
create index if not exists idx_policy_rules_key on public.policy_rules(rule_key);

-- ── 5. Configurable Approval Matrix ───────────────────────────────
create table if not exists public.approval_rules (
  id          uuid primary key default gen_random_uuid(),
  company_id  text not null,
  min_amount  numeric not null default 0,
  max_amount  numeric,
  risk_band   text not null check (risk_band in ('Low', 'Medium', 'High')),
  steps       jsonb not null, -- e.g. ["auto"], ["manager"], ["manager", "finance"], ["senior_mgmt"]
  created_at  timestamptz not null default now()
);

create index if not exists idx_approval_rules_lookup on public.approval_rules(company_id, risk_band);

-- ── 6. Pre-Approval Trip Envelopes ────────────────────────────────
create table if not exists public.trip_approvals (
  id             uuid primary key default gen_random_uuid(),
  travel_plan_id uuid not null references public.travel_plans(id) on delete cascade,
  envelope       jsonb not null, -- per-category budget caps {travel: 15000, lodging: 12000, per_diem: 4500}
  approved_by    uuid references public.profiles(id),
  status         text not null default 'approved',
  approved_at    timestamptz not null default now()
);

create index if not exists idx_trip_approvals_plan on public.trip_approvals(travel_plan_id);

-- ── 7. Multi-Step Routing & Tracking ──────────────────────────────
create table if not exists public.approval_steps (
  id            uuid primary key default gen_random_uuid(),
  claim_id      uuid not null references public.claims(id) on delete cascade,
  step_order    int not null default 1,
  approver_role text not null check (approver_role in ('manager', 'finance', 'senior_mgmt')),
  approver_id   uuid references public.profiles(id),
  decision      text not null default 'pending' check (decision in ('pending', 'approved', 'returned', 'rejected')),
  comment       text,
  due_at        timestamptz,
  decided_at    timestamptz,
  created_at    timestamptz not null default now()
);

create index if not exists idx_approval_steps_claim on public.approval_steps(claim_id, step_order);
create index if not exists idx_approval_steps_approver on public.approval_steps(approver_id, decision);

-- ── 8. Append-Only Claim Audit Trail ──────────────────────────────
create table if not exists public.claim_events (
  id          bigserial primary key,
  claim_id    uuid not null references public.claims(id) on delete cascade,
  expense_id  uuid references public.expenses(id) on delete set null,
  actor_type  text not null check (actor_type in ('user', 'system', 'ai')),
  actor_id    text,
  event       text not null,
  from_state  text,
  to_state    text,
  payload     jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists idx_claim_events_claim on public.claim_events(claim_id, created_at desc);
create index if not exists idx_claim_events_expense on public.claim_events(expense_id);

-- ── 9. Evidence & Receipt Fingerprinting ──────────────────────────
create table if not exists public.receipt_files (
  id           uuid primary key default gen_random_uuid(),
  expense_id   uuid references public.expenses(id) on delete cascade,
  company_id   text not null default 'default',
  storage_path text not null,
  sha256       text not null,
  phash        text,
  mime         text,
  size_bytes   int,
  created_at   timestamptz not null default now()
);

create index if not exists idx_receipt_files_sha256 on public.receipt_files(sha256);
create index if not exists idx_receipt_files_company_phash on public.receipt_files(company_id, phash);
create index if not exists idx_receipt_files_expense on public.receipt_files(expense_id);

-- ── 10. Settlement Batches (Maker-Checker) ────────────────────────
create table if not exists public.payout_batches (
  id                uuid primary key default gen_random_uuid(),
  company_id        text not null default 'default',
  batch_number      text unique not null,
  status            text not null default 'draft' check (status in ('draft', 'prepared', 'released', 'reconciled')),
  total_amount_inr  numeric(14, 2) not null default 0,
  claim_count       int not null default 0,
  prepared_by       uuid references public.profiles(id),
  released_by       uuid references public.profiles(id),
  file_path         text,
  prepared_at       timestamptz,
  released_at       timestamptz,
  created_at        timestamptz not null default now()
);

create index if not exists idx_payout_batches_company on public.payout_batches(company_id, created_at desc);

create table if not exists public.payouts (
  id              uuid primary key default gen_random_uuid(),
  batch_id        uuid not null references public.payout_batches(id) on delete cascade,
  claim_id        uuid not null references public.claims(id) on delete cascade,
  amount_inr      numeric(14, 2) not null,
  utr             text,
  status          text not null default 'scheduled' check (status in ('scheduled', 'paid', 'failed')),
  failure_reason  text,
  paid_at         timestamptz,
  created_at      timestamptz not null default now()
);

create index if not exists idx_payouts_batch on public.payouts(batch_id);
create index if not exists idx_payouts_claim on public.payouts(claim_id);
create index if not exists idx_payouts_utr on public.payouts(utr);

-- ── 11. Seed Default Approval Matrix Rules ────────────────────────
-- Default matrix:
-- < 2000 INR, Low risk -> auto-approve
-- < 2000 INR, Med risk -> manager
-- < 2000 INR, High risk -> manager + finance
-- 2000 - 10000 INR, Low/Med -> manager; High -> manager + finance
-- 10000 - 50000 INR -> manager + finance
-- > 50000 INR -> manager + finance + senior_mgmt
insert into public.approval_rules (company_id, min_amount, max_amount, risk_band, steps)
values
  ('default', 0, 2000, 'Low', '["auto"]'::jsonb),
  ('default', 0, 2000, 'Medium', '["manager"]'::jsonb),
  ('default', 0, 2000, 'High', '["manager", "finance"]'::jsonb),
  ('default', 2000, 10000, 'Low', '["manager"]'::jsonb),
  ('default', 2000, 10000, 'Medium', '["manager"]'::jsonb),
  ('default', 2000, 10000, 'High', '["manager", "finance"]'::jsonb),
  ('default', 10000, 50000, 'Low', '["manager", "finance"]'::jsonb),
  ('default', 10000, 50000, 'Medium', '["manager", "finance"]'::jsonb),
  ('default', 10000, 50000, 'High', '["manager", "finance"]'::jsonb),
  ('default', 50000, null, 'Low', '["manager", "finance", "senior_mgmt"]'::jsonb),
  ('default', 50000, null, 'Medium', '["manager", "finance", "senior_mgmt"]'::jsonb),
  ('default', 50000, null, 'High', '["manager", "finance", "senior_mgmt"]'::jsonb)
on conflict do nothing;
