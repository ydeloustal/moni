-- Moni sync storage (docs/SYNC_PROTOTYPE.md, server/sync-core).
--
-- Everything here is opaque to the server: signed statements, key wraps and versions encrypted on the
-- devices. Only the Edge Function `sync` touches these tables, with its own database connection; the
-- app has no access at all (RLS on, no policy, privileges revoked from anon and authenticated).

create schema if not exists sync;
revoke all on schema sync from public, anon, authenticated;

create table sync.accounts (
  id text primary key check (id ~ '^[0-9a-f]{32}$'),
  -- One sync account per Moni user; deleting the user deletes everything.
  user_id uuid not null unique references auth.users (id) on delete cascade,
  log_seq integer not null check (log_seq >= 0),
  version_number integer not null check (version_number >= 1),
  version_hash bytea not null check (octet_length(version_hash) = 32),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table sync.log_statements (
  account_id text not null references sync.accounts (id) on delete cascade,
  seq integer not null check (seq >= 0),
  statement bytea not null check (octet_length(statement) <= 4096),
  primary key (account_id, seq)
);

create table sync.devices (
  id text primary key check (id ~ '^[0-9a-f]{32}$'),
  account_id text not null references sync.accounts (id) on delete cascade
);
create index devices_account_idx on sync.devices (account_id);

create table sync.key_wraps (
  account_id text not null references sync.accounts (id) on delete cascade,
  position bigint generated always as identity,
  wrap bytea not null check (octet_length(wrap) <= 1024),
  primary key (account_id, position)
);

create table sync.pairing_confirmations (
  account_id text not null references sync.accounts (id) on delete cascade,
  device_id text not null check (device_id ~ '^[0-9a-f]{32}$'),
  confirmation bytea not null check (octet_length(confirmation) = 32),
  primary key (account_id, device_id)
);

create table sync.versions (
  account_id text not null references sync.accounts (id) on delete cascade,
  number integer not null check (number >= 1),
  version bytea not null check (octet_length(version) <= 16 * 1024 * 1024),
  created_at timestamptz not null default now(),
  primary key (account_id, number)
);

-- Login challenges (60 s) and device sessions (15 min), stored under a hash of the token.
create table sync.challenges (
  key text primary key,
  device_id text not null,
  account_id text not null references sync.accounts (id) on delete cascade,
  expires_at timestamptz not null
);

create table sync.sessions (
  key text primary key,
  device_id text not null,
  account_id text not null references sync.accounts (id) on delete cascade,
  expires_at timestamptz not null
);
create index sessions_expiry_idx on sync.sessions (expires_at);
create index challenges_expiry_idx on sync.challenges (expires_at);

do $$
declare t text;
begin
  foreach t in array array[
    'accounts', 'log_statements', 'devices', 'key_wraps', 'pairing_confirmations', 'versions',
    'challenges', 'sessions'
  ] loop
    execute format('alter table sync.%I enable row level security', t);
    execute format('revoke all on sync.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- The Edge Function connects as `postgres` (owner, bypasses RLS). Nothing else may read these tables.

-- Expired challenges and sessions are useless: purge them every 10 minutes.
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule(
  'sync-purge-expired',
  '*/10 * * * *',
  $$ delete from sync.challenges where expires_at < now();
     delete from sync.sessions where expires_at < now(); $$
);
