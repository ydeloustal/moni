/**
 * Subscription entitlements of a Moni Sync account (docs/COMPTES_ABONNEMENTS.md § 6, docs/DROITS_ABONNEMENT.md).
 *
 * Meant to run on the SERVER: access is decided from states verified with Apple, Google or the Web payment
 * provider, never from a value sent by the app. Pure: no network, no storage, no clock, no payment SDK.
 * Times are UNIX milliseconds given by the caller (server clock or provider timestamps).
 */

export type Store = 'apple' | 'google' | 'web';
export type Environment = 'production' | 'sandbox';

/**
 * Status common to the three stores.
 * - pending: payment not completed at signup (Google). No access.
 * - active: paid period running, renewal on or off (a cancelled subscription stays active until `expiresAt`).
 * - grace: renewal failed, the store retries and keeps access until `graceEndsAt`.
 * - on-hold: renewal failed without grace (Apple billing retry, Google on hold). No access.
 * - paused: paused by the user (Google). No access.
 * - expired: no access.
 * - revoked: refunded, charged back or withdrawn (family sharing). No access, immediately.
 */
export type SubscriptionStatus =
  'pending' | 'active' | 'grace' | 'on-hold' | 'paused' | 'expired' | 'revoked';

export type RevocationReason = 'refund' | 'chargeback' | 'family-sharing' | 'other';

/** Who paid: only a subscription bought by the account holder grants access (family sharing stays off). */
export type Ownership = 'purchased' | 'family-shared' | 'other';

/**
 * How the state was verified. Every value is a check done by the server with the provider; there is
 * deliberately no value for "the app said so".
 */
export type Evidence = 'apple-server-api' | 'google-developer-api' | 'web-provider-api';

export const EVIDENCE_BY_STORE: Readonly<Record<Store, Evidence>> = {
  apple: 'apple-server-api',
  google: 'google-developer-api',
  web: 'web-provider-api',
};

/** State of one subscription at the store, as read from the store's server API. */
export interface SubscriptionSnapshot {
  store: Store;
  /** Apple `originalTransactionId`, Google `purchaseToken`, identifier of the Web subscription. */
  externalId: string;
  productId: string;
  status: SubscriptionStatus;
  /** End of the paid period. Required when active. */
  expiresAt: number | null;
  /** End of the billing grace period. Required in grace. */
  graceEndsAt: number | null;
  willRenew: boolean;
  /** Required when revoked. */
  revokedAt: number | null;
  revocationReason: RevocationReason | null;
  environment: Environment;
  ownership: Ownership;
  /**
   * Billing reference issued by the Moni server before the purchase: Apple `appAccountToken`, Google
   * `obfuscatedExternalAccountId`, custom data of the Web order. Null for a purchase made outside the app.
   */
  billingRef: string | null;
  /** Subscription this one replaces (Google `linkedPurchaseToken`: upgrade, downgrade, resubscription). */
  replaces: string | null;
  /** Google: initial purchase not acknowledged yet (refunded by Google after 3 days). */
  needsAcknowledgement: boolean;
}

/**
 * A store notification or a periodic reconciliation, AFTER the server authenticated it and re-read the
 * subscription from the store API. Notifications only signal a change; the snapshot is the truth.
 */
export interface StoreEvent {
  type: 'store';
  /** Apple `notificationUUID`, Pub/Sub `messageId`, webhook id, or an id chosen for a reconciliation. */
  eventId: string;
  /** When the snapshot was read from the store API (server clock). Orders the snapshots. */
  observedAt: number;
  evidence: Evidence;
  snapshot: SubscriptionSnapshot;
}

/**
 * Attaching a purchase to an account ("Restaurer mes achats", promo code, change of account): the app sent
 * a proof (Apple JWS, Google purchase token, Web order), the server verified it with the store and read the
 * snapshot. The account is the one authenticated by its device key.
 */
export interface ClaimEvent {
  type: 'claim';
  eventId: string;
  accountId: string;
  observedAt: number;
  evidence: Evidence;
  snapshot: SubscriptionSnapshot;
}

/** The server issued a billing reference for an account, before a purchase. */
export interface BillingRefIssuedEvent {
  type: 'billing-ref-issued';
  eventId: string;
  billingRef: string;
  accountId: string;
}

/** The account was deleted: its purchases are detached (they still exist at the store). */
export interface AccountDeletedEvent {
  type: 'account-deleted';
  eventId: string;
  accountId: string;
}

export type EntitlementEvent =
  StoreEvent | ClaimEvent | BillingRefIssuedEvent | AccountDeletedEvent;

export interface SubscriptionRecord {
  snapshot: SubscriptionSnapshot;
  observedAt: number;
  /** Event that produced `snapshot`; breaks ties between snapshots read at the same time. */
  eventId: string;
  /** Account that claimed the purchase last; wins over the billing reference. */
  claimedBy: string | null;
  /** Times of the transfers from one account to another, for the transfer limit. */
  transfers: number[];
}

export interface EntitlementState {
  /** Key: `${store}:${externalId}`. */
  subscriptions: Record<string, SubscriptionRecord>;
  /** Billing reference → account. */
  billingRefs: Record<string, string>;
  deletedAccounts: Record<string, true>;
  /** Events already applied (namespaced ids). Pruning old ids is the storage layer's job. */
  seen: Record<string, true>;
}

export interface EntitlementPolicy {
  /** Snapshots from another environment never grant access (no sandbox purchase in production). */
  environment: Environment;
  /** At most `maxTransfers` transfers of one purchase between accounts per `transferWindowMs`. */
  maxTransfers: number;
  transferWindowMs: number;
  /** After the end of access, encrypted versions stay downloadable (read-only) for this long. */
  readOnlyMs: number;
}

const DAY = 24 * 60 * 60 * 1000;

/** Proposed defaults (§ 6.6 and 6.7 of COMPTES_ABONNEMENTS.md); to be set in the terms of service. */
export const DEFAULT_POLICY: EntitlementPolicy = {
  environment: 'production',
  maxTransfers: 2,
  transferWindowMs: 30 * DAY,
  readOnlyMs: 60 * DAY,
};
