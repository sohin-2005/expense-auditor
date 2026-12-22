-- ═══════════════════════════════════════════════════════════════════
-- Audixa — Self-Hosted PostgreSQL Database Schema
-- Consolidated schema with pgvector, users, profiles, claims, expenses,
-- analytics_summary, and match_policy_chunks.
-- ═══════════════════════════════════════════════════════════════════

create extension if not exists vector;
create extension if not exists "uuid-ossp";
create extension if not exists pgcrypto;

-- ── users (Standalone Auth) ───────────────────────────────────────
create table if not exists public.users (
  id            uuid primary key default gen_random_uuid(),
  email         text unique not null,
  password_hash text not null,
  created_at    timestamptz not null default now()
);

-- ── profiles ──────────────────────────────────────────────────────
create table if not exists public.profiles (
  id                   uuid primary key references public.users(id) on delete cascade,
  full_name            text,
  role                 text not null default 'employee',
  company_id           text not null default 'default',
  phone                text,
  job_title            text,
  company_name         text,
  avatar_path          text,
  security_question    text,
  security_answer_hash text,
  security_set_at      timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

-- ── policies ──────────────────────────────────────────────────────
create table if not exists public.policies (
  company_id  text primary key,
  policy_text text,
  file_name   text,
  uploaded_at timestamptz default now(),
  version     int not null default 1
);

-- ── policy chunks (RAG) ───────────────────────────────────────────
create table if not exists public.policy_chunks (
  id             bigserial primary key,
  company_id     text    not null,
  policy_version int     not null,
  section_path   text,
  chunk_index    int     not null,
  content        text    not null,
  token_estimate int,
  embedding      vector(768),
  tsv            tsvector generated always as (to_tsvector('english', content)) stored,
  created_at     timestamptz not null default now(),
  unique (company_id, policy_version, chunk_index)
);

create index if not exists idx_policy_chunks_embedding
  on public.policy_chunks using hnsw (embedding vector_cosine_ops);
create index if not exists idx_policy_chunks_tsv
  on public.policy_chunks using gin (tsv);
create index if not exists idx_policy_chunks_scope
  on public.policy_chunks (company_id, policy_version);

-- ── fx_rates ──────────────────────────────────────────────────────
create table if not exists public.fx_rates (
  base_currency text not null,
  currency      text not null,
  rate_date     date not null,
  rate_to_base  numeric(18, 6) not null check (rate_to_base > 0),
  source        text not null default 'manual',
  created_at    timestamptz not null default now(),
  primary key (base_currency, currency, rate_date)
);

create index if not exists idx_fx_rates_lookup
  on public.fx_rates(base_currency, currency, rate_date desc);

-- ── claims ────────────────────────────────────────────────────────
create table if not exists public.claims (
  id                      uuid primary key default gen_random_uuid(),
  employee_id             uuid not null references public.users(id) on delete cascade,
  company_id              text not null default 'default',
  title                   text,
  report_name             text,
  entity                  text,
  employee_name           text,
  total_amount            numeric default 0,
  currency                text not null default 'USD',
  status                  text not null default 'Draft',
  reimbursement_status    text not null default 'Not started' check (reimbursement_status in ('Not started', 'Scheduled', 'Paid')),
  reimbursed_at           timestamptz,
  reimbursement_reference text,
  submitted_at            timestamptz,
  overridden_at           timestamptz,
  override_comment        text,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

create index if not exists idx_claims_employee_id on public.claims(employee_id);
create index if not exists idx_claims_company_id  on public.claims(company_id);
create index if not exists idx_claims_status      on public.claims(status);
create index if not exists idx_claims_employee_created
  on public.claims(employee_id, created_at desc);

-- ── expenses ──────────────────────────────────────────────────────
create table if not exists public.expenses (
  id                     uuid primary key default gen_random_uuid(),
  employee_id            uuid not null references public.users(id) on delete cascade,
  company_id             text not null default 'default',
  claim_id               uuid references public.claims(id) on delete set null,
  amount                 numeric,
  amount_base            numeric(14, 2),
  base_currency          text,
  fx_rate                numeric(18, 6),
  fx_date                date,
  fx_rate_used           numeric(18, 6),
  fx_rate_date           date,
  currency               text,
  status                 text not null default 'Draft',
  employee_name          text,
  expense_type           text,
  category               text,
  business_purpose       text,
  risk_level             text,
  reason                 text,
  policy_snippet         text,
  policy_chunk_id        bigint,
  policy_section         text,
  citation_verified      boolean,
  vendor_name            text,
  merchant_name          text,
  city                   text,
  payment_type           text,
  invoice_number         text,
  gl_code                text,
  image_url              text,
  receipt_url            text,
  duplicate_of           uuid,
  transaction_date       text,
  "date"                 text,
  receipt_missing        boolean not null default false,
  missing_receipt_reason text,
  distance               numeric,
  distance_unit          text,
  mileage_rate           numeric,
  cost_center            text,
  project_code           text,
  created_at             timestamptz not null default now()
);

create index if not exists idx_expenses_employee_id  on public.expenses(employee_id);
create index if not exists idx_expenses_claim_id     on public.expenses(claim_id);
create index if not exists idx_expenses_company_id   on public.expenses(company_id);
create index if not exists idx_expenses_employee_created
  on public.expenses(employee_id, created_at desc);
create index if not exists idx_expenses_company_created
  on public.expenses(company_id, created_at desc);
create index if not exists idx_expenses_dupe_lookup
  on public.expenses(employee_id, vendor_name, amount);
create index if not exists idx_expenses_cost_center
  on public.expenses(company_id, cost_center);
create index if not exists idx_expenses_policy_chunk
  on public.expenses(policy_chunk_id);

-- ── mileage_rates ─────────────────────────────────────────────────
create table if not exists public.mileage_rates (
  company_id     text    not null,
  unit           text    not null default 'km',
  rate           numeric not null check (rate > 0),
  currency       text    not null,
  effective_from date not null default current_date,
  primary key (company_id, unit, effective_from)
);

-- ── travel_plans ──────────────────────────────────────────────────
create table if not exists public.travel_plans (
  id                uuid primary key default gen_random_uuid(),
  employee_id       uuid not null references public.users(id) on delete cascade,
  company_id        text not null default 'default',
  destination       text not null,
  start_date        date not null,
  end_date          date not null,
  business_purpose  text not null,
  activities        jsonb not null default '[]'::jsonb,
  expensive_choices jsonb not null default '[]'::jsonb,
  ai_plan           jsonb not null,
  compliance_score  integer not null default 0,
  created_at        timestamptz not null default now()
);

create index if not exists idx_travel_plans_employee_id on public.travel_plans(employee_id);
create index if not exists idx_travel_plans_created_at on public.travel_plans(created_at desc);

-- ── password_reset_attempts ───────────────────────────────────────
create table if not exists public.password_reset_attempts (
  id           bigserial primary key,
  user_id      uuid not null references public.users(id) on delete cascade,
  succeeded    boolean not null default false,
  attempted_at timestamptz not null default now()
);

create index if not exists idx_reset_attempts_user
  on public.password_reset_attempts(user_id, attempted_at desc);

-- ── functions: match_policy_chunks ────────────────────────────────
create or replace function public.match_policy_chunks(
  p_company_id      text,
  p_version         int,
  p_query_embedding vector(768),
  p_query_text      text,
  p_match_count     int default 8,
  p_candidates      int default 24
) returns table (
  id           bigint,
  section_path text,
  chunk_index  int,
  content      text,
  score        double precision
)
language sql
stable
as $$
with vec as (
  select c.id,
         row_number() over (order by c.embedding <=> p_query_embedding) as rank
    from public.policy_chunks c
   where c.company_id = p_company_id
     and c.policy_version = p_version
     and c.embedding is not null
     and p_query_embedding is not null
   order by c.embedding <=> p_query_embedding
   limit p_candidates
),
kw as (
  select c.id,
         row_number() over (order by ts_rank_cd(c.tsv, q.query) desc) as rank
    from public.policy_chunks c,
         websearch_to_tsquery('english', coalesce(nullif(btrim(p_query_text), ''), 'expense')) as q(query)
   where c.company_id = p_company_id
     and c.policy_version = p_version
     and c.tsv @@ q.query
   order by ts_rank_cd(c.tsv, q.query) desc
   limit p_candidates
)
select c.id,
       c.section_path,
       c.chunk_index,
       c.content,
       coalesce(1.0 / (60 + v.rank), 0) + coalesce(1.0 / (60 + k.rank), 0) as score
  from public.policy_chunks c
  left join vec v on v.id = c.id
  left join kw  k on k.id = c.id
 where v.id is not null or k.id is not null
 order by score desc, c.chunk_index
 limit p_match_count;
$$;

-- ── functions: analytics_summary ──────────────────────────────────
create or replace function public.analytics_summary(
  p_company_id  text,
  p_employee_id uuid default null
) returns jsonb
language sql
stable
as $$
with scoped as (
  select
    e.*,
    case
      when e.status = 'Approved' then 'Approved'
      when e.status = 'Rejected' then 'Rejected'
      else 'Flagged'
    end as bucket,
    coalesce(
      nullif(substring(
        coalesce(e.transaction_date::text, e."date"::text, '')
        from '^\d{4}-\d{2}'), ''),
      to_char(e.created_at, 'YYYY-MM')
    ) as month,
    initcap(nullif(btrim(coalesce(e.expense_type, e.category, '')), '')) as category_label,
    nullif(btrim(coalesce(e.vendor_name, e.merchant_name, '')), '')      as vendor_label
  from public.expenses e
  where e.company_id = p_company_id
    and (p_employee_id is null or e.employee_id = p_employee_id)
),
totals as (
  select
    count(*)                                          as n,
    coalesce(sum(amount_base), 0)                     as total_base,
    count(*) filter (where amount_base is null)       as unconverted_n,
    coalesce(sum(amount) filter (where amount_base is null), 0) as unconverted_original,
    count(*) filter (where bucket = 'Approved')       as approved_n
  from scoped
)
select jsonb_build_object(
  'total_expenses',   (select n from totals),
  'total_amount',     round((select total_base from totals), 2),
  'compliance_rate',  case when (select n from totals) = 0 then 0
                      else round(100.0 * (select approved_n from totals)
                                       / (select n from totals)) end,
  'unconverted', jsonb_build_object(
    'count',           (select unconverted_n from totals),
    'original_amount', round((select unconverted_original from totals), 2),
    'currencies',      coalesce((
      select jsonb_agg(distinct upper(btrim(coalesce(currency, 'UNKNOWN'))))
        from scoped where amount_base is null
    ), '[]'::jsonb)
  ),
  'by_status', (
    select coalesce(jsonb_object_agg(bucket, n), '{}'::jsonb)
      from (select bucket, count(*) as n from scoped group by bucket) s
  ),
  'status_amounts', (
    select coalesce(jsonb_object_agg(bucket, amt), '{}'::jsonb)
      from (select bucket, round(coalesce(sum(amount_base), 0), 2) as amt
              from scoped group by bucket) s
  ),
  'top_categories', coalesce((
    select jsonb_agg(jsonb_build_object('name', name, 'amount', amt))
      from (
        select coalesce(category_label, 'Uncategorized') as name,
               round(coalesce(sum(amount_base), 0), 2)   as amt
          from scoped
         group by 1
         order by amt desc
         limit 8
      ) c
  ), '[]'::jsonb),
  'top_vendors', coalesce((
    select jsonb_agg(jsonb_build_object('name', name, 'amount', amt))
      from (
        select coalesce(vendor_label, 'Unknown')       as name,
               round(coalesce(sum(amount_base), 0), 2) as amt
          from scoped
         group by 1
         order by amt desc
         limit 8
      ) v
  ), '[]'::jsonb),
  'monthly', coalesce((
    select jsonb_agg(jsonb_build_object('month', month, 'amount', amt) order by month)
      from (
        select month, round(coalesce(sum(amount_base), 0), 2) as amt
          from scoped
         where month is not null
         group by month
         order by month desc
         limit 12
      ) m
  ), '[]'::jsonb)
);
$$;

-- ── default seeds ─────────────────────────────────────────────────
insert into public.mileage_rates (company_id, unit, rate, currency, effective_from)
values ('default', 'km', 0.21, 'USD', date '2020-01-01')
on conflict (company_id, unit, effective_from) do nothing;

insert into public.fx_rates (base_currency, currency, rate_date, rate_to_base, source)
values 
  ('USD', 'USD', date '2020-01-01', 1.0000, 'seed'),
  ('USD', 'EUR', date '2020-01-01', 1.0850, 'seed'),
  ('USD', 'GBP', date '2020-01-01', 1.2700, 'seed'),
  ('USD', 'INR', date '2020-01-01', 0.0120, 'seed'),
  ('USD', 'CAD', date '2020-01-01', 0.7400, 'seed'),
  ('USD', 'AUD', date '2020-01-01', 0.6500, 'seed'),
  ('USD', 'SGD', date '2020-01-01', 0.7400, 'seed'),
  ('USD', 'AED', date '2020-01-01', 0.2723, 'seed'),
  ('USD', 'JPY', date '2020-01-01', 0.0067, 'seed'),
  ('INR', 'INR', date '2020-01-01', 1.0000, 'seed'),
  ('INR', 'USD', date '2020-01-01', 83.3333, 'seed'),
  ('INR', 'EUR', date '2020-01-01', 90.4167, 'seed'),
  ('INR', 'GBP', date '2020-01-01', 105.8333, 'seed'),
  ('INR', 'CAD', date '2020-01-01', 61.6667, 'seed'),
  ('INR', 'AUD', date '2020-01-01', 54.1667, 'seed'),
  ('INR', 'SGD', date '2020-01-01', 61.6667, 'seed'),
  ('INR', 'AED', date '2020-01-01', 22.6917, 'seed'),
  ('INR', 'JPY', date '2020-01-01', 0.5583, 'seed')
on conflict (base_currency, currency, rate_date) do nothing;

-- ── 008: Automation Blueprint ─────────────────────────────────────
alter table public.profiles
  add column if not exists manager_id uuid references public.profiles(id) on delete set null,
  add column if not exists grade text default 'L3',
  add column if not exists default_cost_center text,
  add column if not exists home_city_tier text default 'Tier-1';

create index if not exists idx_profiles_manager_id on public.profiles(manager_id);
create index if not exists idx_profiles_company_grade on public.profiles(company_id, grade);

alter table public.claims
  add column if not exists department text,
  add column if not exists cost_center text,
  add column if not exists project_code text,
  add column if not exists risk_score int default 0,
  add column if not exists risk_band text default 'Low',
  add column if not exists current_lane text default 'auto',
  add column if not exists is_sampled boolean default false;

alter table public.expenses
  add column if not exists approved_amount numeric,
  add column if not exists fx_rate numeric(18, 6),
  add column if not exists amount_inr numeric(14, 2),
  add column if not exists trip_id uuid references public.travel_plans(id) on delete set null,
  add column if not exists gst jsonb,
  add column if not exists risk_score int default 0,
  add column if not exists audit jsonb;

create index if not exists idx_expenses_trip_id on public.expenses(trip_id);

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

create table if not exists public.approval_rules (
  id          uuid primary key default gen_random_uuid(),
  company_id  text not null,
  min_amount  numeric not null default 0,
  max_amount  numeric,
  risk_band   text not null check (risk_band in ('Low', 'Medium', 'High')),
  steps       jsonb not null,
  created_at  timestamptz not null default now()
);

create index if not exists idx_approval_rules_lookup on public.approval_rules(company_id, risk_band);

create table if not exists public.trip_approvals (
  id             uuid primary key default gen_random_uuid(),
  travel_plan_id uuid not null references public.travel_plans(id) on delete cascade,
  envelope       jsonb not null,
  approved_by    uuid references public.profiles(id),
  status         text not null default 'approved',
  approved_at    timestamptz not null default now()
);

create index if not exists idx_trip_approvals_plan on public.trip_approvals(travel_plan_id);

create table if not exists public.approval_steps (
  id            uuid primary key default gen_random_uuid(),
  claim_id      uuid not null references public.claims(id) on delete cascade,
  step_order    int not null default 1,
  approver_role text not null check (approver_role in ('manager', 'finance', 'cfo', 'senior_mgmt')),
  approver_id   uuid references public.profiles(id),
  decision      text not null default 'pending' check (decision in ('pending', 'approved', 'returned', 'rejected')),
  comment       text,
  due_at        timestamptz,
  decided_at    timestamptz,
  created_at    timestamptz not null default now()
);

create index if not exists idx_approval_steps_claim on public.approval_steps(claim_id, step_order);
create index if not exists idx_approval_steps_approver on public.approval_steps(approver_id, decision);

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

-- ── 009: Company Onboarding & Roster ──────────────────────────────
create table if not exists public.companies (
  id           text primary key,
  name         text not null,
  domain       text,
  gstin        text,
  currency     text not null default 'INR',
  created_by   uuid references public.users(id) on delete set null,
  settings     jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

insert into public.companies (id, name, currency, settings)
values ('default', 'Default Organization', 'INR', '{"auto_approval_limit": 2000, "receipt_mandatory_limit": 500, "mileage_rate_inr": 12}'::jsonb)
on conflict (id) do nothing;

create table if not exists public.company_roster (
  id               uuid primary key default gen_random_uuid(),
  company_id       text not null references public.companies(id) on delete cascade,
  employee_id_code text,
  email            text not null,
  full_name        text not null,
  role             text not null default 'employee' check (role in ('employee', 'manager', 'finance', 'cfo', 'admin')),
  department       text,
  status           text not null default 'active' check (status in ('active', 'invited', 'deactivated')),
  user_id          uuid references public.users(id) on delete set null,
  temp_password    text,
  created_at       timestamptz not null default now(),
  constraint uq_company_roster_email unique (company_id, email)
);

create index if not exists idx_company_roster_company on public.company_roster(company_id);
create index if not exists idx_company_roster_email on public.company_roster(lower(email));
create index if not exists idx_company_roster_code on public.company_roster(company_id, employee_id_code);

alter table public.users
  add column if not exists must_set_password boolean not null default false;

alter table public.profiles
  add column if not exists department text,
  add column if not exists employee_id_code text;

create index if not exists idx_profiles_employee_code on public.profiles(company_id, employee_id_code);

-- ── 010: Receipt line items & alcohol flag on expenses ────────────
alter table public.expenses
  add column if not exists has_alcohol boolean not null default false,
  add column if not exists line_items  jsonb not null default '[]'::jsonb;

-- ── 011: Employee payout bank & UPI details on profiles ───────────
alter table public.profiles
  add column if not exists bank_account_holder text,
  add column if not exists bank_account_number text,
  add column if not exists bank_ifsc           text,
  add column if not exists upi_id              text;
