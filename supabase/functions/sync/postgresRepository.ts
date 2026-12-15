/**
 * SyncRepository over the `sync` schema (supabase/migrations). Each write that must not race (log append,
 * new version) runs in one transaction that first locks the account row and checks the expected head.
 */
import type postgres from 'npm:postgres@3.4.7';
import type { RecoveryCodeStore } from '../_shared/moni/server/sync-core/accountSecurity.ts';
import type {
  AccountSnapshot,
  StoredChallenge,
  StoredDeviceRequest,
  StoredSession,
  SyncRepository,
} from '../_shared/moni/server/sync-core/repository.ts';

type Sql = postgres.Sql;

const bytes = (value: Uint8Array | Buffer): Uint8Array => new Uint8Array(value);
const time = (ms: number) => new Date(ms);

const deviceRequestOf = (row: postgres.Row): StoredDeviceRequest => ({
  id: row.id,
  accountId: row.account_id,
  deviceId: row.device_id,
  record: bytes(row.record),
  commitment: bytes(row.commitment),
  status: row.status,
  approver: row.approver_device
    ? { deviceId: row.approver_device, nonce: bytes(row.approver_nonce) }
    : null,
  requesterNonce: row.requester_nonce ? bytes(row.requester_nonce) : null,
  reservedAt: row.reserved_at ? new Date(row.reserved_at).getTime() : null,
  createdAt: new Date(row.created_at).getTime(),
  expiresAt: new Date(row.expires_at).getTime(),
});

export function postgresRepository(sql: Sql): SyncRepository {
  return {
    async getAccount(id) {
      const [account] = await sql`
        select id, user_id, version_number, version_hash, recovery_seal, recovery_share
        from sync.accounts where id = ${id}`;
      if (!account) return null;
      const [log, wraps, confirmations] = await Promise.all([
        sql`select statement from sync.log_statements where account_id = ${id} order by seq`,
        sql`select wrap from sync.key_wraps where account_id = ${id} order by position`,
        sql`select device_id, confirmation from sync.pairing_confirmations where account_id = ${id}`,
      ]);
      const snapshot: AccountSnapshot = {
        id: account.id,
        userId: account.user_id,
        log: log.map(row => bytes(row.statement)),
        wraps: wraps.map(row => bytes(row.wrap)),
        confirmations: new Map(confirmations.map(row => [row.device_id, bytes(row.confirmation)])),
        head: { number: account.version_number, hash: bytes(account.version_hash) },
        recoverySeal: account.recovery_seal ? bytes(account.recovery_seal) : null,
        recoveryShare: account.recovery_share ? bytes(account.recovery_share) : null,
      };
      return snapshot;
    },

    async accountIdForDevice(deviceId) {
      const [row] = await sql`select account_id from sync.devices where id = ${deviceId}`;
      return row?.account_id ?? null;
    },

    async accountIdForUser(userId) {
      const [row] = await sql`select id from sync.accounts where user_id = ${userId}`;
      return row?.id ?? null;
    },

    async createAccount({ account, logState, firstDevice, version }) {
      try {
        await sql.begin(async tx => {
          await tx`
            insert into sync.accounts
              (id, user_id, log_seq, version_number, version_hash, recovery_seal, recovery_share)
            values (${account.id}, ${account.userId}, ${logState.head.seq}, ${account.head.number},
                    ${account.head.hash}, ${account.recoverySeal}, ${account.recoveryShare})`;
          await tx`
            insert into sync.log_statements (account_id, seq, statement)
            values (${account.id}, 0, ${account.log[0]})`;
          await tx`insert into sync.devices (id, account_id) values (${firstDevice}, ${account.id})`;
          for (const wrap of account.wraps) {
            await tx`insert into sync.key_wraps (account_id, wrap) values (${account.id}, ${wrap})`;
          }
          await tx`
            insert into sync.versions (account_id, number, version)
            values (${account.id}, 1, ${version})`;
        });
        return 'created';
      } catch (error) {
        if ((error as { code?: string }).code === '23505') return 'conflict'; // unique violation
        throw error;
      }
    },

    async appendLog(accountId, expectedSeq, change) {
      try {
        return await sql.begin(async tx => {
          const [account] = await tx`
            select log_seq from sync.accounts where id = ${accountId} for update`;
          if (!account || account.log_seq !== expectedSeq) return false;
          for (const [index, statement] of change.statements.entries()) {
            await tx`
              insert into sync.log_statements (account_id, seq, statement)
              values (${accountId}, ${expectedSeq + 1 + index}, ${statement})`;
          }
          for (const wrap of change.wraps) {
            await tx`insert into sync.key_wraps (account_id, wrap) values (${accountId}, ${wrap})`;
          }
          for (const [deviceId, confirmation] of change.confirmations) {
            await tx`
              insert into sync.pairing_confirmations (account_id, device_id, confirmation)
              values (${accountId}, ${deviceId}, ${confirmation})
              on conflict (account_id, device_id) do update set confirmation = excluded.confirmation`;
          }
          for (const deviceId of change.newDevices) {
            await tx`insert into sync.devices (id, account_id) values (${deviceId}, ${accountId})`;
          }
          await tx`
            update sync.accounts set log_seq = ${change.logState.head.seq}, updated_at = now()
            where id = ${accountId}`;
          if (change.recoverySeal !== undefined) {
            await tx`
              update sync.accounts set recovery_seal = ${change.recoverySeal}
              where id = ${accountId}`;
          }
          if (change.recoveryShare !== undefined) {
            await tx`
              update sync.accounts set recovery_share = ${change.recoveryShare}
              where id = ${accountId}`;
          }
          return true;
        });
      } catch (error) {
        // A device id taken meanwhile by another account: the handler answers "conflict".
        if ((error as { code?: string }).code === '23505') return false;
        throw error;
      }
    },

    async putVersion(accountId, expectedNumber, version, versionsKept) {
      return sql.begin(async tx => {
        const [account] = await tx`
          select version_number from sync.accounts where id = ${accountId} for update`;
        if (!account || account.version_number !== expectedNumber) return false;
        await tx`
          insert into sync.versions (account_id, number, version)
          values (${accountId}, ${version.number}, ${version.bytes})`;
        await tx`
          update sync.accounts
          set version_number = ${version.number}, version_hash = ${version.hash}, updated_at = now()
          where id = ${accountId}`;
        await tx`
          delete from sync.versions
          where account_id = ${accountId} and number <= ${version.number - versionsKept}`;
        return true;
      });
    },

    async getVersion(accountId, number) {
      const [row] = await sql`
        select version from sync.versions where account_id = ${accountId} and number = ${number}`;
      return row ? bytes(row.version) : null;
    },

    async saveChallenge(key, challenge: StoredChallenge) {
      await sql`
        insert into sync.challenges (key, device_id, account_id, expires_at)
        values (${key}, ${challenge.deviceId}, ${challenge.accountId}, ${time(challenge.expiresAt)})`;
    },

    async takeChallenge(key) {
      const [row] = await sql`
        delete from sync.challenges where key = ${key}
        returning device_id, account_id, expires_at`;
      return row
        ? {
            deviceId: row.device_id,
            accountId: row.account_id,
            expiresAt: new Date(row.expires_at).getTime(),
          }
        : null;
    },

    async saveSession(key, session: StoredSession) {
      await sql`
        insert into sync.sessions (key, device_id, account_id, expires_at)
        values (${key}, ${session.deviceId}, ${session.accountId}, ${time(session.expiresAt)})`;
    },

    async getSession(key) {
      const [row] = await sql`
        select device_id, account_id, expires_at from sync.sessions where key = ${key}`;
      return row
        ? {
            deviceId: row.device_id,
            accountId: row.account_id,
            expiresAt: new Date(row.expires_at).getTime(),
          }
        : null;
    },

    async deleteSession(key) {
      await sql`delete from sync.sessions where key = ${key}`;
    },

    async setRecoverySeal(accountId, expectedSeq, seal) {
      // Conditional on the log head: a seal of a key replaced meanwhile is never written (M1).
      const rows = await sql`
        update sync.accounts set recovery_seal = ${seal}, updated_at = now()
        where id = ${accountId} and log_seq = ${expectedSeq}
        returning id`;
      return rows.length === 1;
    },

    async setRecoveryShare(accountId, expectedSeq, share) {
      // Conditional on the log head: a block for an epoch that a rotation just closed is never written.
      const rows = await sql`
        update sync.accounts set recovery_share = ${share}, updated_at = now()
        where id = ${accountId} and log_seq = ${expectedSeq}
        returning id`;
      return rows.length === 1;
    },

    async saveDeviceRequest(request) {
      await sql`
        insert into sync.device_requests
          (id, account_id, device_id, record, commitment, status, approver_device, approver_nonce,
           requester_nonce, reserved_at, created_at, expires_at)
        values (${request.id}, ${request.accountId}, ${request.deviceId}, ${request.record},
                ${request.commitment}, ${request.status}, ${request.approver?.deviceId ?? null},
                ${request.approver?.nonce ?? null}, ${request.requesterNonce},
                ${request.reservedAt ? time(request.reservedAt) : null},
                ${time(request.createdAt)}, ${time(request.expiresAt)})
        on conflict (id) do update set
          status = excluded.status,
          approver_device = excluded.approver_device,
          approver_nonce = excluded.approver_nonce,
          requester_nonce = excluded.requester_nonce,
          reserved_at = excluded.reserved_at`;
    },

    async updateDeviceRequest(next, expected) {
      const rows = await sql`
        update sync.device_requests set
          status = ${next.status},
          approver_device = ${next.approver?.deviceId ?? null},
          approver_nonce = ${next.approver?.nonce ?? null},
          requester_nonce = ${next.requesterNonce},
          reserved_at = ${next.reservedAt ? time(next.reservedAt) : null}
        where id = ${next.id}
          and status = ${expected.status}
          and approver_device is not distinct from ${expected.approver?.deviceId ?? null}
          and (requester_nonce is null) = ${expected.requesterNonce === null}
          and reserved_at is not distinct from ${expected.reservedAt ? time(expected.reservedAt) : null}
        returning id`;
      return rows.length === 1;
    },

    async getDeviceRequest(id) {
      const [row] = await sql`select * from sync.device_requests where id = ${id}`;
      return row ? deviceRequestOf(row) : null;
    },

    async listDeviceRequests(accountId) {
      const rows = await sql`
        select * from sync.device_requests where account_id = ${accountId} order by created_at`;
      return rows.map(deviceRequestOf);
    },
  };
}

/** 2FA recovery codes (hashes only) in sync.mfa_recovery_codes. */
export function postgresRecoveryCodes(sql: Sql): RecoveryCodeStore {
  return {
    async replace(userId, hashes) {
      await sql.begin(async tx => {
        await tx`delete from sync.mfa_recovery_codes where user_id = ${userId}`;
        for (const hash of hashes) {
          await tx`
            insert into sync.mfa_recovery_codes (user_id, code_hash) values (${userId}, ${hash})`;
        }
      });
    },
    async consume(userId, hash) {
      const rows = await sql`
        delete from sync.mfa_recovery_codes where user_id = ${userId} and code_hash = ${hash}
        returning code_hash`;
      return rows.length === 1;
    },
    async count(userId) {
      const [row] = await sql`
        select count(*)::int as n from sync.mfa_recovery_codes where user_id = ${userId}`;
      return row.n;
    },
    async clear(userId) {
      await sql`delete from sync.mfa_recovery_codes where user_id = ${userId}`;
    },
  };
}
