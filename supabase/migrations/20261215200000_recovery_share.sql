-- Recovery key shared with the account's active devices under the current data key (SYNC_PROTOCOLE § 17,
-- docs/ARCHITECTURE_CLES_COMPTE.md step 2): an opaque 87-byte block (object type 6) that only the devices
-- holding the epoch's data key can open. Additive: one nullable column.
--
-- Rollback (the devices keep the recovery key they already have; the others get it again from a device
-- that knows it, after the column comes back):
--   alter table sync.accounts drop column if exists recovery_share;
alter table sync.accounts
  add column if not exists recovery_share bytea
  check (recovery_share is null or octet_length(recovery_share) <= 256);
