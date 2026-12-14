import type { ClaimEvent, StoreEvent, SubscriptionSnapshot } from '../types';

export const DAY = 24 * 60 * 60 * 1000;
/** 2027-01-01T00:00:00Z. */
export const T0 = 1_798_761_600_000;

export function snapshot(overrides: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot {
  return {
    store: 'apple',
    externalId: 'tx-1',
    productId: 'moni.sync.monthly',
    status: 'active',
    expiresAt: T0 + 30 * DAY,
    graceEndsAt: null,
    willRenew: true,
    revokedAt: null,
    revocationReason: null,
    environment: 'production',
    ownership: 'purchased',
    billingRef: 'ref-a',
    replaces: null,
    needsAcknowledgement: false,
    ...overrides,
  };
}

const EVIDENCE = {
  apple: 'apple-server-api',
  google: 'google-developer-api',
  web: 'web-provider-api',
} as const;

export function storeEvent(
  eventId: string,
  observedAt: number,
  overrides: Partial<SubscriptionSnapshot> = {},
): StoreEvent {
  const s = snapshot(overrides);
  return { type: 'store', eventId, observedAt, evidence: EVIDENCE[s.store], snapshot: s };
}

export function claimEvent(
  eventId: string,
  accountId: string,
  observedAt: number,
  overrides: Partial<SubscriptionSnapshot> = {},
): ClaimEvent {
  const s = snapshot(overrides);
  return {
    type: 'claim',
    eventId,
    accountId,
    observedAt,
    evidence: EVIDENCE[s.store],
    snapshot: s,
  };
}

/** Deterministic pseudo-random generator (tests only). */
export function seeded(seed: number): () => number {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 2 ** 32;
  };
}
