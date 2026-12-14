/**
 * Entitlement state machine: applies verified events, idempotently and whatever their order, and decides
 * access. See docs/DROITS_ABONNEMENT.md. Pure: the caller passes the server time.
 */
import {
  EVIDENCE_BY_STORE,
  type ClaimEvent,
  type EntitlementEvent,
  type EntitlementPolicy,
  type EntitlementState,
  type Store,
  type StoreEvent,
  type SubscriptionRecord,
  type SubscriptionSnapshot,
  type SubscriptionStatus,
} from './types';

export const EMPTY_STATE: EntitlementState = {
  subscriptions: {},
  billingRefs: {},
  deletedAccounts: {},
  seen: {},
};

/** What happened, for the account history and the app's messages. Derived from snapshots, never sent. */
export type Transition =
  | 'purchased'
  | 'renewed'
  | 'renewal-disabled'
  | 'renewal-enabled'
  | 'grace-started'
  | 'on-hold'
  | 'recovered'
  | 'paused'
  | 'resumed'
  | 'expired'
  | 'refunded'
  | 'revoked'
  | 'product-changed'
  | 'linked'
  | 'transferred'
  | 'unlinked';

export type RejectReason =
  'invalid-snapshot' | 'unverified' | 'transfer-limit' | 'account-deleted' | 'billing-ref-taken';

export type Outcome =
  | { kind: 'applied' }
  /** Same event already applied: nothing changes. */
  | { kind: 'duplicate' }
  /** Older than the snapshot already known: kept out, except what it teaches about the purchase's owner. */
  | { kind: 'stale' }
  | { kind: 'rejected'; reason: RejectReason; detail?: string };

/** Work for the server after the event (calls to the stores are not made here). */
export type Effect = { type: 'cancel-web-subscription'; externalId: string };

export interface ApplyResult {
  state: EntitlementState;
  outcome: Outcome;
  transitions: { key: string; transition: Transition }[];
  effects: Effect[];
}

export const subscriptionKey = (store: Store, externalId: string): string =>
  `${store}:${externalId}`;

/** Most restrictive first when two snapshots were read at the same time. */
const RESTRICTION: Record<SubscriptionStatus, number> = {
  active: 0,
  pending: 1,
  grace: 2,
  paused: 3,
  'on-hold': 3,
  expired: 4,
  revoked: 5,
};

const isTime = (t: unknown): t is number =>
  typeof t === 'number' && Number.isSafeInteger(t) && t >= 0;
const isTimeOrNull = (t: unknown): boolean => t === null || isTime(t);
const isId = (s: unknown): s is string => typeof s === 'string' && s.length > 0 && s.length <= 512;

/** Reason why a snapshot is unusable, or null. Catches bugs of the provider adapters. */
export function snapshotProblem(s: SubscriptionSnapshot): string | null {
  if (!['apple', 'google', 'web'].includes(s.store)) return 'store';
  if (!isId(s.externalId) || !isId(s.productId)) return 'identifier';
  if (!(s.status in RESTRICTION)) return 'status';
  if (![s.expiresAt, s.graceEndsAt, s.revokedAt].every(isTimeOrNull)) return 'time';
  if (s.status === 'active' && s.expiresAt === null) return 'active without expiry';
  if (s.status === 'grace' && s.graceEndsAt === null) return 'grace without end';
  if (s.status === 'revoked' && (s.revokedAt === null || s.revocationReason === null)) {
    return 'revoked without date or reason';
  }
  if (s.status !== 'revoked' && (s.revokedAt !== null || s.revocationReason !== null)) {
    return 'revocation on a non-revoked subscription';
  }
  if (s.billingRef !== null && !isId(s.billingRef)) return 'billing reference';
  if (s.replaces !== null && (!isId(s.replaces) || s.replaces === s.externalId)) return 'replaces';
  if (typeof s.willRenew !== 'boolean' || typeof s.needsAcknowledgement !== 'boolean')
    return 'flag';
  if (!['production', 'sandbox'].includes(s.environment)) return 'environment';
  if (!['purchased', 'family-shared', 'other'].includes(s.ownership)) return 'ownership';
  return null;
}

/** True when `a` must win over `b`: later read, then more restrictive, then a fixed order on the ids. */
function newer(
  a: { observedAt: number; status: SubscriptionStatus; eventId: string },
  b: { observedAt: number; status: SubscriptionStatus; eventId: string },
): boolean {
  if (a.observedAt !== b.observedAt) return a.observedAt > b.observedAt;
  if (RESTRICTION[a.status] !== RESTRICTION[b.status]) {
    return RESTRICTION[a.status] > RESTRICTION[b.status];
  }
  return a.eventId > b.eventId;
}

/** Semantic events between two snapshots of the same subscription. */
export function describeTransition(
  before: SubscriptionSnapshot | null,
  after: SubscriptionSnapshot,
): Transition[] {
  const out: Transition[] = [];
  const was = before?.status ?? null;
  if (was !== after.status) {
    switch (after.status) {
      case 'active':
        if (was === 'grace' || was === 'on-hold') out.push('recovered');
        else if (was === 'paused') out.push('resumed');
        else out.push('purchased');
        break;
      case 'grace':
        out.push('grace-started');
        break;
      case 'on-hold':
        out.push('on-hold');
        break;
      case 'paused':
        out.push('paused');
        break;
      case 'expired':
        out.push('expired');
        break;
      case 'revoked':
        out.push(after.revocationReason === 'refund' ? 'refunded' : 'revoked');
        break;
      case 'pending':
        break;
    }
  } else if (
    after.status === 'active' &&
    before !== null &&
    (after.expiresAt ?? 0) > (before.expiresAt ?? 0)
  ) {
    out.push('renewed');
  }
  if (before !== null && before.productId !== after.productId) out.push('product-changed');
  if (before !== null && before.willRenew !== after.willRenew && after.status === 'active') {
    out.push(after.willRenew ? 'renewal-enabled' : 'renewal-disabled');
  }
  return out;
}

/** Account that owns a purchase: last claim, else billing reference, else the purchase it replaces. */
export function ownerOf(
  state: EntitlementState,
  key: string,
  visited = new Set<string>(),
): string | null {
  const record = state.subscriptions[key];
  if (!record || visited.has(key)) return null;
  visited.add(key);
  const live = (account: string | null | undefined) =>
    account && !state.deletedAccounts[account] ? account : null;
  const claimed = live(record.claimedBy);
  if (claimed) return claimed;
  const ref = record.snapshot.billingRef;
  const byRef = ref ? live(state.billingRefs[ref]) : null;
  if (byRef) return byRef;
  const replaced = record.snapshot.replaces;
  return replaced
    ? ownerOf(state, subscriptionKey(record.snapshot.store, replaced), visited)
    : null;
}

function seenKey(event: EntitlementEvent): string {
  if (event.type === 'store' || event.type === 'claim') {
    return `${event.type}:${event.snapshot.store}:${event.eventId}`;
  }
  return `${event.type}:${event.eventId}`;
}

function result(
  state: EntitlementState,
  outcome: Outcome,
  transitions: ApplyResult['transitions'] = [],
  effects: Effect[] = [],
): ApplyResult {
  return { state, outcome, transitions, effects };
}

/** Merges a verified snapshot into the record of its subscription, if it is the newest one. */
function mergeSnapshot(
  state: EntitlementState,
  event: StoreEvent | ClaimEvent,
): { state: EntitlementState; applied: boolean; transitions: ApplyResult['transitions'] } {
  const { snapshot } = event;
  const key = subscriptionKey(snapshot.store, snapshot.externalId);
  const current = state.subscriptions[key];
  const incoming = {
    observedAt: event.observedAt,
    status: snapshot.status,
    eventId: event.eventId,
  };
  if (current) {
    const known = {
      observedAt: current.observedAt,
      status: current.snapshot.status,
      eventId: current.eventId,
    };
    if (!newer(incoming, known)) {
      // A stale snapshot still tells which account bought it, when the newest one does not.
      if (current.snapshot.billingRef === null && snapshot.billingRef !== null) {
        const record = {
          ...current,
          snapshot: { ...current.snapshot, billingRef: snapshot.billingRef },
        };
        return {
          state: { ...state, subscriptions: { ...state.subscriptions, [key]: record } },
          applied: false,
          transitions: [],
        };
      }
      return { state, applied: false, transitions: [] };
    }
  }
  const record: SubscriptionRecord = {
    snapshot: {
      ...snapshot,
      billingRef: snapshot.billingRef ?? current?.snapshot.billingRef ?? null,
      replaces: snapshot.replaces ?? current?.snapshot.replaces ?? null,
    },
    observedAt: event.observedAt,
    eventId: event.eventId,
    claimedBy: current?.claimedBy ?? null,
    transfers: current?.transfers ?? [],
  };
  const transitions = describeTransition(current?.snapshot ?? null, record.snapshot).map(
    transition => ({ key, transition }),
  );
  return {
    state: { ...state, subscriptions: { ...state.subscriptions, [key]: record } },
    applied: true,
    transitions,
  };
}

/**
 * Applies one event. Idempotent (an event id is applied once) and, for store events, independent of
 * arrival order: the final state only depends on the set of events. Claims, billing references and
 * deletions come from the Moni server itself and are applied in the order it received them.
 */
export function applyEvent(
  state: EntitlementState,
  event: EntitlementEvent,
  policy: EntitlementPolicy,
  now: number,
): ApplyResult {
  const id = seenKey(event);
  if (state.seen[id]) return result(state, { kind: 'duplicate' });
  const markSeen = (s: EntitlementState): EntitlementState => ({
    ...s,
    seen: { ...s.seen, [id]: true },
  });

  switch (event.type) {
    case 'billing-ref-issued': {
      if (!isId(event.billingRef) || !isId(event.accountId)) {
        return result(state, {
          kind: 'rejected',
          reason: 'invalid-snapshot',
          detail: 'identifier',
        });
      }
      if (state.deletedAccounts[event.accountId]) {
        return result(state, { kind: 'rejected', reason: 'account-deleted' });
      }
      const holder = state.billingRefs[event.billingRef];
      if (holder !== undefined && holder !== event.accountId) {
        return result(state, { kind: 'rejected', reason: 'billing-ref-taken' });
      }
      const next = {
        ...state,
        billingRefs: { ...state.billingRefs, [event.billingRef]: event.accountId },
      };
      return result(markSeen(next), { kind: 'applied' });
    }

    case 'account-deleted': {
      if (!isId(event.accountId)) {
        return result(state, {
          kind: 'rejected',
          reason: 'invalid-snapshot',
          detail: 'identifier',
        });
      }
      const owned = Object.keys(state.subscriptions).filter(
        key => ownerOf(state, key) === event.accountId,
      );
      const effects: Effect[] = owned
        .map(key => state.subscriptions[key].snapshot)
        .filter(
          s => s.store === 'web' && s.willRenew && s.status !== 'expired' && s.status !== 'revoked',
        )
        .map(s => ({ type: 'cancel-web-subscription', externalId: s.externalId }));
      const next = {
        ...state,
        deletedAccounts: { ...state.deletedAccounts, [event.accountId]: true as const },
      };
      return result(
        markSeen(next),
        { kind: 'applied' },
        owned.map(key => ({ key, transition: 'unlinked' as const })),
        effects,
      );
    }

    case 'store':
    case 'claim': {
      if (event.evidence !== EVIDENCE_BY_STORE[event.snapshot?.store]) {
        return result(state, { kind: 'rejected', reason: 'unverified' });
      }
      const problem = snapshotProblem(event.snapshot);
      if (problem || !isId(event.eventId) || !isTime(event.observedAt)) {
        return result(state, {
          kind: 'rejected',
          reason: 'invalid-snapshot',
          detail: problem ?? 'event',
        });
      }
      if (event.type === 'claim' && state.deletedAccounts[event.accountId]) {
        return result(state, { kind: 'rejected', reason: 'account-deleted' });
      }

      const key = subscriptionKey(event.snapshot.store, event.snapshot.externalId);
      let link: { claimedBy: string; transfers: number[]; transition: Transition } | null = null;
      if (event.type === 'claim') {
        if (!isId(event.accountId)) {
          return result(state, { kind: 'rejected', reason: 'invalid-snapshot', detail: 'account' });
        }
        const previous = state.subscriptions[key];
        const owner = previous ? ownerOf(state, key) : null;
        const transfers = previous?.transfers ?? [];
        if (owner === null) {
          link = { claimedBy: event.accountId, transfers, transition: 'linked' };
        } else if (owner !== event.accountId) {
          const recent = transfers.filter(t => t > now - policy.transferWindowMs);
          if (recent.length >= policy.maxTransfers) {
            return result(state, { kind: 'rejected', reason: 'transfer-limit' });
          }
          link = {
            claimedBy: event.accountId,
            transfers: [...recent, now],
            transition: 'transferred',
          };
        } else if (previous?.claimedBy !== event.accountId) {
          // Already owned through its billing reference: record the claim, without a transfer.
          link = { claimedBy: event.accountId, transfers, transition: 'linked' };
        }
      }

      const merged = mergeSnapshot(state, event);
      let next = merged.state;
      const transitions = [...merged.transitions];
      if (link) {
        const record = next.subscriptions[key];
        next = {
          ...next,
          subscriptions: {
            ...next.subscriptions,
            [key]: { ...record, claimedBy: link.claimedBy, transfers: link.transfers },
          },
        };
        transitions.push({ key, transition: link.transition });
      }
      const outcome: Outcome = merged.applied || link ? { kind: 'applied' } : { kind: 'stale' };
      return result(markSeen(next), outcome, transitions);
    }
  }
}

/** Applies events in order; convenient for tests and for rebuilding a state from the event log. */
export function replay(
  events: readonly EntitlementEvent[],
  policy: EntitlementPolicy,
  now: number,
  from: EntitlementState = EMPTY_STATE,
): EntitlementState {
  return events.reduce((state, event) => applyEvent(state, event, policy, now).state, from);
}

export interface AccessSource {
  store: Store;
  externalId: string;
  productId: string;
  status: SubscriptionStatus;
  willRenew: boolean;
  /** End of access from this purchase (expiry, end of grace or revocation). */
  until: number | null;
}

export interface AccessDecision {
  /** full: sync allowed; read-only: download only, for a while after the end; none: no service. */
  level: 'full' | 'read-only' | 'none';
  canUpload: boolean;
  canDownload: boolean;
  /** End of the current level (null for none). */
  until: number | null;
  /** Purchases that grant access now. */
  sources: AccessSource[];
  /** Several purchases grant access at once: the app explains how to cancel one (no automatic refund). */
  multipleActive: boolean;
}

function accessEnd(s: SubscriptionSnapshot): number | null {
  switch (s.status) {
    case 'active':
      return s.expiresAt;
    case 'grace':
      return s.graceEndsAt;
    case 'revoked':
      return s.revokedAt;
    default:
      return s.expiresAt;
  }
}

/**
 * Access of an account at server time `now`. A purchase grants access when it belongs to the account,
 * comes from the expected environment, was bought by the holder, is not replaced, and is active or in
 * grace with an end after `now`.
 */
export function decideAccess(
  state: EntitlementState,
  accountId: string,
  policy: EntitlementPolicy,
  now: number,
): AccessDecision {
  const none: AccessDecision = {
    level: 'none',
    canUpload: false,
    canDownload: false,
    until: null,
    sources: [],
    multipleActive: false,
  };
  if (state.deletedAccounts[accountId]) return none;

  const replaced = new Set<string>();
  for (const { snapshot } of Object.values(state.subscriptions)) {
    if (snapshot.replaces && snapshot.status !== 'pending') {
      replaced.add(subscriptionKey(snapshot.store, snapshot.replaces));
    }
  }

  const sources: AccessSource[] = [];
  let lastEnd: number | null = null;
  for (const [key, { snapshot }] of Object.entries(state.subscriptions)) {
    if (ownerOf(state, key) !== accountId || snapshot.environment !== policy.environment) continue;
    const end = accessEnd(snapshot);
    if (snapshot.status !== 'pending' && end !== null) lastEnd = Math.max(lastEnd ?? end, end);
    const grants =
      (snapshot.status === 'active' || snapshot.status === 'grace') &&
      snapshot.ownership === 'purchased' &&
      !replaced.has(key) &&
      end !== null &&
      end > now;
    if (grants) {
      sources.push({
        store: snapshot.store,
        externalId: snapshot.externalId,
        productId: snapshot.productId,
        status: snapshot.status,
        willRenew: snapshot.willRenew,
        until: end,
      });
    }
  }

  if (sources.length > 0) {
    sources.sort((a, b) =>
      a.store === b.store ? (a.externalId < b.externalId ? -1 : 1) : a.store < b.store ? -1 : 1,
    );
    return {
      level: 'full',
      canUpload: true,
      canDownload: true,
      until: Math.max(...sources.map(s => s.until ?? 0)),
      sources,
      multipleActive: sources.length > 1,
    };
  }
  if (lastEnd !== null && now < lastEnd + policy.readOnlyMs) {
    return { ...none, level: 'read-only', canDownload: true, until: lastEnd + policy.readOnlyMs };
  }
  return none;
}

/** Google purchases to acknowledge (within 3 days, or Google refunds them): owned and granting access. */
export function pendingAcknowledgements(state: EntitlementState): string[] {
  return Object.entries(state.subscriptions)
    .filter(
      ([key, { snapshot }]) =>
        snapshot.store === 'google' &&
        snapshot.needsAcknowledgement &&
        (snapshot.status === 'active' || snapshot.status === 'grace') &&
        ownerOf(state, key) !== null,
    )
    .map(([, { snapshot }]) => snapshot.externalId);
}
