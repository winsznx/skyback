-- Skyback read model and control plane. The chain is the ledger; these tables
-- are projections, configuration and private data. Every tenant-owned row has
-- org_id and row level security denies by default.

create extension if not exists pgcrypto;

do $$ begin
  create type cluster as enum ('devnet', 'mainnet-beta', 'localnet');
exception when duplicate_object then null; end $$;

do $$ begin
  create type member_role as enum ('owner', 'finance', 'operator', 'resolver');
exception when duplicate_object then null; end $$;

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text unique check (email is null or email = lower(email)),
  created_at timestamptz not null default now()
);

create table if not exists sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid not null references users(id) on delete cascade,
  active_org_id uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create table if not exists organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 80),
  owner_user_id uuid not null references users(id),
  status text not null default 'active',
  support_contact text,
  created_at timestamptz not null default now()
);

create table if not exists memberships (
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role member_role not null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

create table if not exists invitations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  email text not null check (email = lower(email)),
  role member_role not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists invitations_one_active on invitations(org_id, email) where accepted_at is null;

create table if not exists email_links (
  token_hash text primary key,
  email text not null,
  expires_at timestamptz not null,
  used_at timestamptz
);

create table if not exists wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  cluster cluster not null,
  pubkey text not null check (pubkey ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  purpose text not null default 'merchant',
  verified_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (cluster, pubkey, purpose)
);

create table if not exists wallet_challenges (
  id uuid primary key default gen_random_uuid(),
  nonce_hash text not null unique,
  pubkey text not null,
  domain text not null,
  message text not null,
  purpose text not null,
  expires_at timestamptz not null,
  used_at timestamptz
);

create table if not exists campaigns (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references organizations(id),
  cluster cluster not null,
  nonce numeric(39,0) not null,
  address text not null,
  merchant text not null,
  terms jsonb not null,
  terms_hash text not null check (terms_hash ~ '^[0-9a-f]{64}$'),
  demo_role text check (demo_role in ('live', 'rollback', 'finished-yes', 'finished-no', 'waiting', 'default', 'fork')),
  checkout_paid numeric(39,0),
  checkout_eligible numeric(39,0),
  seed_amount numeric(39,0),
  fund_amount numeric(39,0),
  funder text,
  state text not null default 'draft',
  outcome text not null default 'none',
  market text,
  authority text,
  chain_snapshot jsonb,
  chain_slot bigint,
  activated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (cluster, address)
);
create index if not exists campaigns_org on campaigns(org_id, created_at desc, id);
create index if not exists campaigns_demo on campaigns(cluster, demo_role, state);

-- Terms are immutable once a campaign leaves draft.
create or replace function campaigns_freeze_terms() returns trigger as $$
begin
  if old.state <> 'draft' and (new.terms is distinct from old.terms or new.terms_hash is distinct from old.terms_hash) then
    raise exception 'Published terms cannot be edited';
  end if;
  new.updated_at := now();
  return new;
end $$ language plpgsql;
drop trigger if exists campaigns_freeze on campaigns;
create trigger campaigns_freeze before update on campaigns for each row execute function campaigns_freeze_terms();

create table if not exists checkout_links (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{8,40}$'),
  org_id uuid references organizations(id),
  campaign_id uuid not null references campaigns(id),
  item_label text not null,
  paid numeric(39,0) not null check (paid > 0),
  eligible numeric(39,0) not null check (eligible > 0 and eligible <= paid),
  reusable boolean not null default true,
  expires_at timestamptz,
  disabled_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references organizations(id),
  campaign_id uuid not null references campaigns(id),
  link_id text references checkout_links(id),
  cluster cluster not null,
  mode text not null check (mode in ('covered', 'standard')),
  payer text not null,
  order_hash text not null check (order_hash ~ '^[0-9a-f]{64}$'),
  reference text unique,
  session_token_hash text not null,
  paid numeric(39,0) not null,
  eligible numeric(39,0) not null,
  terms_hash text not null,
  expiry bigint not null,
  max_spend numeric(39,0) not null,
  issuer_generation integer not null,
  intent_digest text not null,
  state text not null default 'created',
  quote jsonb,
  message_hash text,
  signature text,
  error text,
  before_numbers jsonb,
  after_numbers jsonb,
  demo_rollback boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (cluster, order_hash)
);
create index if not exists orders_campaign on orders(campaign_id, state, created_at);

create table if not exists tx_attempts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references organizations(id),
  cluster cluster not null,
  purpose text not null,
  campaign_id uuid references campaigns(id),
  order_id uuid references orders(id),
  signature text,
  message_hash text,
  blockhash text,
  last_valid_height bigint,
  status text not null default 'built',
  slot bigint,
  error_code text,
  compute_units integer,
  size_bytes integer,
  retries integer not null default 0,
  submitted_at timestamptz,
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists tx_attempts_sig on tx_attempts(cluster, signature) where signature is not null;

create table if not exists receipts (
  address text not null,
  cluster cluster not null,
  org_id uuid references organizations(id),
  campaign_id uuid references campaigns(id),
  campaign_address text not null,
  order_id uuid references orders(id),
  kind text not null,
  payer text not null,
  paid numeric(39,0) not null,
  eligible numeric(39,0) not null,
  liability numeric(39,0) not null,
  remaining_liability numeric(39,0) not null,
  shortfall numeric(39,0) not null,
  spend numeric(39,0) not null,
  shares_added numeric(39,0) not null,
  ordinary_returned numeric(39,0) not null default 0,
  conditional_paid numeric(39,0) not null default 0,
  refunded boolean not null default false,
  signature text,
  refund_signature text,
  token_hash text unique,
  commitment text not null default 'confirmed',
  slot bigint,
  created_at timestamptz not null,
  primary key (cluster, address)
);
create index if not exists receipts_campaign on receipts(campaign_address, created_at);
create index if not exists receipts_payer on receipts(payer);

create table if not exists receipt_tokens (
  token_hash text primary key,
  cluster cluster not null,
  receipt_address text not null,
  created_at timestamptz not null default now()
);

create table if not exists position_movements (
  cluster cluster not null,
  signature text not null,
  movement_key text not null,
  campaign_address text,
  receipt_address text,
  kind text not null,
  mint text,
  amount numeric(39,0) not null,
  slot bigint,
  block_time timestamptz,
  detail jsonb,
  primary key (cluster, signature, movement_key)
);
create index if not exists movements_campaign on position_movements(campaign_address, slot);

create table if not exists evidence_sets (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id),
  version integer not null,
  label text not null,
  station_id text not null,
  fetched_at timestamptz not null default now(),
  raw_path text not null,
  evidence_hash text not null,
  complete boolean not null,
  evaluated_side text,
  accepted_count integer not null,
  rejected_count integer not null,
  extreme_milli_c bigint,
  extreme_at text,
  reasons jsonb not null default '[]',
  review_status text not null default 'pending',
  superseded_by uuid references evidence_sets(id),
  unique (campaign_id, version)
);

create table if not exists observations (
  evidence_set_id uuid not null references evidence_sets(id) on delete cascade,
  provider_id text not null,
  observed_at timestamptz not null,
  milli_c bigint,
  source_unit text,
  qc text,
  accepted boolean not null,
  rejection_reason text,
  primary key (evidence_set_id, provider_id)
);

create table if not exists resolutions (
  campaign_id uuid primary key references campaigns(id),
  evidence_set_id uuid references evidence_sets(id),
  attested_side text,
  attest_signature text,
  attested_at timestamptz,
  challenge_end timestamptz,
  resolve_signature text,
  resolved_by text,
  resolved_at timestamptz,
  claim_signature text,
  claimed_collateral numeric(39,0),
  state text not null default 'pending'
);

create table if not exists refunds (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references organizations(id),
  cluster cluster not null,
  campaign_address text not null,
  receipt_address text not null,
  kind text not null check (kind in ('conditional', 'ordinary')),
  nonce numeric(39,0) not null default 0,
  recipient text not null,
  amount numeric(39,0) not null,
  eligible_reduction numeric(39,0) not null default 0,
  state text not null,
  signature text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  unique (cluster, receipt_address, kind, nonce)
);

create table if not exists outbox (
  event_id bigserial primary key,
  org_id uuid,
  topic text not null,
  aggregate text not null,
  version integer not null default 1,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  dispatched_at timestamptz,
  unique (topic, aggregate, version)
);

create table if not exists job_runs (
  job_key text primary key,
  type text not null,
  status text not null default 'queued',
  attempts integer not null default 0,
  last_error text,
  heartbeat timestamptz,
  next_retry timestamptz not null default now(),
  payload jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists job_runs_due on job_runs(status, next_retry);

create table if not exists chain_cursors (
  cluster cluster not null,
  address text not null,
  last_signature text,
  last_slot bigint,
  provider text,
  updated_at timestamptz not null default now(),
  primary key (cluster, address)
);

create table if not exists audit_events (
  id bigserial primary key,
  org_id uuid,
  actor text,
  action text not null,
  target text,
  request_id text,
  detail jsonb,
  created_at timestamptz not null default now()
);
create or replace function audit_append_only() returns trigger as $$
begin raise exception 'audit_events is append-only'; end $$ language plpgsql;
drop trigger if exists audit_no_update on audit_events;
create trigger audit_no_update before update or delete on audit_events for each row execute function audit_append_only();

create table if not exists notification_settings (
  org_id uuid primary key references organizations(id) on delete cascade,
  email text,
  telegram_chat_id text,
  events text[] not null default array['sale', 'cover_low', 'evidence_ready', 'refund_due']
);

create table if not exists faucet_grants (
  id bigserial primary key,
  wallet text not null,
  ip_hash text not null,
  amount numeric(39,0) not null,
  signature text,
  created_at timestamptz not null default now()
);
create index if not exists faucet_wallet on faucet_grants(wallet, created_at);
create index if not exists faucet_ip on faucet_grants(ip_hash, created_at);

create table if not exists idempotency_keys (
  scope text not null,
  key text not null,
  request_hash text not null,
  response jsonb,
  expires_at timestamptz not null,
  primary key (scope, key)
);

create table if not exists metrics_runs (
  id uuid primary key default gen_random_uuid(),
  environment text not null,
  commit text,
  data_source text,
  attempts integer,
  successes integer,
  misses integer,
  detail jsonb,
  recorded_at timestamptz not null default now()
);

create table if not exists stats_snapshots (
  cluster cluster primary key,
  data jsonb not null,
  computed_at timestamptz not null default now()
);

-- Row level security: tenant tables are visible only for the org in
-- app.org_id, set per request by the API from a verified membership.
do $$
declare t text;
begin
  foreach t in array array['campaigns', 'checkout_links', 'orders', 'tx_attempts', 'receipts', 'refunds', 'notification_settings', 'invitations'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('drop policy if exists tenant_isolation on %I', t);
    execute format($p$create policy tenant_isolation on %I using (org_id is not distinct from nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id is not distinct from nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;

alter table organizations enable row level security;
alter table organizations force row level security;
drop policy if exists org_member on organizations;
create policy org_member on organizations using (id = nullif(current_setting('app.org_id', true), '')::uuid);

alter table memberships enable row level security;
alter table memberships force row level security;
drop policy if exists membership_org on memberships;
create policy membership_org on memberships using (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
