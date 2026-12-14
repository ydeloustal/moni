/**
 * App Store → common snapshot. The input is what the Apple adapter got from the App Store Server API
 * ("Get All Subscription Statuses") after verifying the signatures (JWS). Field names and values are
 * Apple's (documentation read on 10/12/2026, see docs/DROITS_ABONNEMENT.md § 4.1).
 */
import type { RevocationReason, SubscriptionSnapshot, SubscriptionStatus } from './types';

export interface AppleVerifiedStatus {
  /** `status`: 1 active, 2 expired, 3 billing retry, 4 billing grace period, 5 revoked. */
  status: 1 | 2 | 3 | 4 | 5;
  /** Decoded `JWSTransactionDecodedPayload` (only the fields used here). */
  transaction: {
    originalTransactionId: string;
    productId: string;
    expiresDate?: number;
    revocationDate?: number;
    /** 0: refunded for another reason; 1: refunded for an issue in the app. */
    revocationReason?: number;
    appAccountToken?: string;
    environment: 'Sandbox' | 'Production';
    inAppOwnershipType: 'PURCHASED' | 'FAMILY_SHARED' | 'ASSIGNED';
  };
  /** Decoded `JWSRenewalInfoDecodedPayload`. */
  renewal: {
    /** 0: off, 1: on. */
    autoRenewStatus: 0 | 1;
    gracePeriodExpiresDate?: number;
  };
}

const STATUS: Record<AppleVerifiedStatus['status'], SubscriptionStatus> = {
  1: 'active',
  2: 'expired',
  3: 'on-hold',
  4: 'grace',
  5: 'revoked',
};

export function fromApple(input: AppleVerifiedStatus): SubscriptionSnapshot | null {
  const { transaction: t, renewal: r } = input;
  let status: SubscriptionStatus | undefined = STATUS[input.status];
  if (!status) return null;
  // A revocation date wins over any other status: access must stop at once.
  if (t.revocationDate !== undefined) status = 'revoked';
  const ownership =
    t.inAppOwnershipType === 'PURCHASED'
      ? 'purchased'
      : t.inAppOwnershipType === 'FAMILY_SHARED'
        ? 'family-shared'
        : 'other';
  let revocationReason: RevocationReason | null = null;
  if (status === 'revoked') {
    revocationReason =
      ownership === 'family-shared'
        ? 'family-sharing'
        : t.revocationReason === 0 || t.revocationReason === 1
          ? 'refund'
          : 'other';
  }
  return {
    store: 'apple',
    externalId: t.originalTransactionId,
    productId: t.productId,
    status,
    expiresAt: t.expiresDate ?? null,
    graceEndsAt: status === 'grace' ? (r.gracePeriodExpiresDate ?? null) : null,
    willRenew: r.autoRenewStatus === 1,
    revokedAt: status === 'revoked' ? (t.revocationDate ?? null) : null,
    revocationReason,
    environment: t.environment === 'Production' ? 'production' : 'sandbox',
    ownership,
    billingRef: t.appAccountToken ?? null,
    replaces: null,
    needsAcknowledgement: false,
  };
}
