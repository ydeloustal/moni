/**
 * Google Play → common snapshot. The input is the `SubscriptionPurchaseV2` resource read with
 * `purchases.subscriptionsv2.get` (a notification only says that something changed), plus a revocation
 * known from a REVOKED notification or the Voided Purchases API. Field names and values are Google's
 * (documentation read on 10/12/2026, see docs/DROITS_ABONNEMENT.md § 4.2).
 */
import type { RevocationReason, SubscriptionSnapshot, SubscriptionStatus } from './types';

export type GoogleSubscriptionState =
  | 'SUBSCRIPTION_STATE_UNSPECIFIED'
  | 'SUBSCRIPTION_STATE_PENDING'
  | 'SUBSCRIPTION_STATE_ACTIVE'
  | 'SUBSCRIPTION_STATE_PAUSED'
  | 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD'
  | 'SUBSCRIPTION_STATE_ON_HOLD'
  | 'SUBSCRIPTION_STATE_CANCELED'
  | 'SUBSCRIPTION_STATE_EXPIRED'
  | 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED';

export interface GoogleSubscriptionPurchaseV2 {
  subscriptionState: GoogleSubscriptionState;
  lineItems: {
    productId: string;
    /** RFC 3339 timestamp, e.g. "2027-01-10T08:00:00.123Z". */
    expiryTime?: string;
    autoRenewingPlan?: { autoRenewEnabled?: boolean };
  }[];
  linkedPurchaseToken?: string;
  acknowledgementState?:
    | 'ACKNOWLEDGEMENT_STATE_UNSPECIFIED'
    | 'ACKNOWLEDGEMENT_STATE_PENDING'
    | 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED';
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
  /** Present only for test purchases. */
  testPurchase?: object;
}

const STATUS: Record<GoogleSubscriptionState, SubscriptionStatus | null> = {
  SUBSCRIPTION_STATE_UNSPECIFIED: null,
  SUBSCRIPTION_STATE_PENDING: 'pending',
  SUBSCRIPTION_STATE_ACTIVE: 'active',
  SUBSCRIPTION_STATE_PAUSED: 'paused',
  SUBSCRIPTION_STATE_IN_GRACE_PERIOD: 'grace',
  SUBSCRIPTION_STATE_ON_HOLD: 'on-hold',
  // Cancelled but not expired: access until the end of the period, no renewal.
  SUBSCRIPTION_STATE_CANCELED: 'active',
  SUBSCRIPTION_STATE_EXPIRED: 'expired',
  // A pending upgrade was cancelled: it never gave access, and the old subscription stays valid.
  SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED: 'expired',
};

const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/;

/** UNIX milliseconds of a UTC RFC 3339 timestamp, or null. Pure (no clock). */
export function parseTimestamp(text: string): number | null {
  const m = RFC3339.exec(text);
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number);
  const ms = Number((m[7] ?? '0').padEnd(3, '0').slice(0, 3));
  const t = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const back = new Date(t);
  return back.getUTCMonth() === month - 1 && back.getUTCDate() === day ? t : null;
}

export function fromGoogle(
  purchaseToken: string,
  resource: GoogleSubscriptionPurchaseV2,
  revocation: { at: number; reason: RevocationReason } | null,
): SubscriptionSnapshot | null {
  let status = STATUS[resource.subscriptionState];
  const items = resource.lineItems;
  if (!status || items.length === 0) return null;
  if (revocation) status = 'revoked';

  let expiresAt: number | null = null;
  for (const item of items) {
    if (item.expiryTime === undefined) continue;
    const t = parseTimestamp(item.expiryTime);
    if (t === null) return null;
    expiresAt = Math.max(expiresAt ?? t, t);
  }
  const renews =
    resource.subscriptionState !== 'SUBSCRIPTION_STATE_CANCELED' &&
    items.some(item => item.autoRenewingPlan?.autoRenewEnabled === true);
  const replaces =
    resource.subscriptionState === 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED'
      ? null
      : (resource.linkedPurchaseToken ?? null);

  return {
    store: 'google',
    externalId: purchaseToken,
    productId: items[0].productId,
    status,
    expiresAt,
    // To confirm (§ 4.2): during the grace period, Google is assumed to report its end in `expiryTime`.
    graceEndsAt: status === 'grace' ? expiresAt : null,
    willRenew: renews,
    revokedAt: revocation?.at ?? null,
    revocationReason: revocation?.reason ?? null,
    environment: resource.testPurchase ? 'sandbox' : 'production',
    ownership: 'purchased',
    billingRef: resource.externalAccountIdentifiers?.obfuscatedExternalAccountId ?? null,
    replaces,
    needsAcknowledgement: resource.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING',
  };
}
