-- Moni accounts, security round (docs/SECURITE.md, docs/SYNC_PROTOCOLE.md § 15 and 16).
--
-- ADDITIVE ONLY: one nullable column and two new tables in the closed `sync` schema. Nothing existing is
-- changed or deleted; existing accounts keep working (no recovery seal: the app adds one at the next
-- sign-in of a linked device).
--
-- Rollback (loses only what these objects hold: seals, open device requests, 2FA recovery codes):
--   select cron.unschedule('sync-purge-device-requests');
--   drop table if exists sync.mfa_recovery_codes;
--   drop table if exists sync.device_requests;
--   alter table sync.accounts drop column if exists recovery_seal;

-- The account's recovery key sealed by the password (84 opaque bytes, readable by nobody but the user's
-- devices once they know the password).
alter table sync.accounts
  add column if not exists recovery_seal bytea
  check (recovery_seal is null or octet_length(recovery_seal) <= 256);

-- A new device asks to join; a device of the account answers, the user compares a 6-digit code.
create table if not exists sync.device_requests (
  id text primary key check (id ~ '^[0-9a-f]{32}$'),
  account_id text not null references sync.accounts (id) on delete cascade,
  device_id text not null check (device_id ~ '^[0-9a-f]{32}$'),
  record bytea not null check (octet_length(record) = 147),
  commitment bytea not null check (octet_length(commitment) = 32),
  status text not null check (status in ('pending', 'approved', 'declined')),
  approver_device text check (approver_device ~ '^[0-9a-f]{32}$'),
  approver_nonce bytea check (approver_nonce is null or octet_length(approver_nonce) = 32),
  requester_nonce bytea check (requester_nonce is null or octet_length(requester_nonce) = 32),
  created_at timestamptz not null,
  expires_at timestamptz not null
);
create index if not exists device_requests_account_idx on sync.device_requests (account_id);

-- 2FA recovery codes: SHA-256 of codes of 80 random bits, never the codes themselves.
create table if not exists sync.mfa_recovery_codes (
  user_id uuid not null references auth.users (id) on delete cascade,
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  primary key (user_id, code_hash)
);

do $$
declare t text;
begin
  foreach t in array array['device_requests', 'mfa_recovery_codes'] loop
    execute format('alter table sync.%I enable row level security', t);
    execute format('revoke all on sync.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- Requests expire after 10 minutes (checked by the function); purge them a day later.
select cron.schedule(
  'sync-purge-device-requests',
  '*/10 * * * *',
  $$ delete from sync.device_requests where expires_at < now() - interval '1 day'; $$
);
