import { fromApple, type AppleVerifiedStatus } from '../apple';
import { fromGoogle, parseTimestamp, type GoogleSubscriptionPurchaseV2 } from '../google';
import { snapshotProblem } from '../machine';
import { DAY, T0 } from './fixtures';

const apple = (overrides: Partial<AppleVerifiedStatus> = {}): AppleVerifiedStatus => ({
  status: 1,
  transaction: {
    originalTransactionId: '2000000123',
    productId: 'moni.sync.monthly',
    expiresDate: T0 + 30 * DAY,
    appAccountToken: '7f0c2a52-6a4e-4d1f-9a43-0d5c1e2b9f10',
    environment: 'Production',
    inAppOwnershipType: 'PURCHASED',
  },
  renewal: { autoRenewStatus: 1 },
  ...overrides,
});

describe('App Store statuses', () => {
  it('maps the five documented statuses', () => {
    expect(fromApple(apple())).toMatchObject({
      status: 'active',
      willRenew: true,
      billingRef: expect.any(String),
    });
    expect(fromApple(apple({ status: 2 }))?.status).toBe('expired');
    expect(fromApple(apple({ status: 3 }))?.status).toBe('on-hold');
    expect(
      fromApple(
        apple({
          status: 4,
          renewal: { autoRenewStatus: 1, gracePeriodExpiresDate: T0 + 46 * DAY },
        }),
      ),
    ).toMatchObject({ status: 'grace', graceEndsAt: T0 + 46 * DAY });
    const refunded = apple({
      status: 5,
      transaction: { ...apple().transaction, revocationDate: T0 + DAY, revocationReason: 1 },
    });
    expect(fromApple(refunded)).toMatchObject({
      status: 'revoked',
      revokedAt: T0 + DAY,
      revocationReason: 'refund',
    });
    for (const status of [1, 2, 3, 5] as const) {
      const s = fromApple(status === 5 ? refunded : apple({ status }));
      expect(s && snapshotProblem(s)).toBeNull();
    }
  });

  it('treats a revocation date as a revocation whatever the status', () => {
    const t = { ...apple().transaction, revocationDate: T0, revocationReason: 0 };
    expect(fromApple(apple({ transaction: t }))?.status).toBe('revoked');
  });

  it('marks sandbox and family-shared purchases', () => {
    const t = apple().transaction;
    expect(fromApple(apple({ transaction: { ...t, environment: 'Sandbox' } }))?.environment).toBe(
      'sandbox',
    );
    const shared = fromApple(
      apple({
        status: 5,
        transaction: { ...t, inAppOwnershipType: 'FAMILY_SHARED', revocationDate: T0 },
      }),
    );
    expect(shared).toMatchObject({
      ownership: 'family-shared',
      revocationReason: 'family-sharing',
    });
    expect(
      fromApple(apple({ transaction: { ...t, inAppOwnershipType: 'ASSIGNED' } }))?.ownership,
    ).toBe('other');
  });

  it('refuses an unknown status', () => {
    expect(fromApple(apple({ status: 9 as never }))).toBeNull();
  });
});

const google = (
  overrides: Partial<GoogleSubscriptionPurchaseV2> = {},
): GoogleSubscriptionPurchaseV2 => ({
  subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
  lineItems: [
    {
      productId: 'moni.sync.monthly',
      expiryTime: '2027-01-31T00:00:00.500Z',
      autoRenewingPlan: { autoRenewEnabled: true },
    },
  ],
  acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
  externalAccountIdentifiers: { obfuscatedExternalAccountId: 'ref-a' },
  ...overrides,
});

describe('Google Play states', () => {
  it('parses RFC 3339 timestamps without a clock', () => {
    expect(parseTimestamp('2027-01-01T00:00:00Z')).toBe(T0);
    expect(parseTimestamp('2027-01-01T00:00:00.123456789Z')).toBe(T0 + 123);
    expect(parseTimestamp('2027-02-30T00:00:00Z')).toBeNull();
    expect(parseTimestamp('2027-01-01 00:00:00')).toBeNull();
  });

  it('maps every documented state', () => {
    const expected = {
      SUBSCRIPTION_STATE_PENDING: 'pending',
      SUBSCRIPTION_STATE_ACTIVE: 'active',
      SUBSCRIPTION_STATE_PAUSED: 'paused',
      SUBSCRIPTION_STATE_IN_GRACE_PERIOD: 'grace',
      SUBSCRIPTION_STATE_ON_HOLD: 'on-hold',
      SUBSCRIPTION_STATE_CANCELED: 'active',
      SUBSCRIPTION_STATE_EXPIRED: 'expired',
      SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED: 'expired',
    } as const;
    for (const [state, status] of Object.entries(expected)) {
      const s = fromGoogle('token', google({ subscriptionState: state as never }), null);
      expect(s?.status).toBe(status);
      expect(s && snapshotProblem(s)).toBeNull();
    }
    expect(
      fromGoogle('token', google({ subscriptionState: 'SUBSCRIPTION_STATE_UNSPECIFIED' }), null),
    ).toBeNull();
  });

  it('keeps access without renewal after a cancellation', () => {
    expect(
      fromGoogle('token', google({ subscriptionState: 'SUBSCRIPTION_STATE_CANCELED' }), null),
    ).toMatchObject({
      status: 'active',
      willRenew: false,
      expiresAt: Date.UTC(2027, 0, 31, 0, 0, 0, 500),
    });
  });

  it('uses the linked token, except for a cancelled pending upgrade', () => {
    expect(fromGoogle('t2', google({ linkedPurchaseToken: 't1' }), null)?.replaces).toBe('t1');
    const cancelled = google({
      subscriptionState: 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED',
      linkedPurchaseToken: 't1',
    });
    expect(fromGoogle('t2', cancelled, null)?.replaces).toBeNull();
  });

  it('applies a known revocation and detects test purchases', () => {
    expect(fromGoogle('token', google(), { at: T0, reason: 'chargeback' })).toMatchObject({
      status: 'revoked',
      revokedAt: T0,
      revocationReason: 'chargeback',
    });
    expect(fromGoogle('token', google({ testPurchase: {} }), null)?.environment).toBe('sandbox');
    expect(fromGoogle('token', google(), null)).toMatchObject({
      needsAcknowledgement: true,
      billingRef: 'ref-a',
    });
  });

  it('refuses malformed resources', () => {
    expect(fromGoogle('token', google({ lineItems: [] }), null)).toBeNull();
    const bad = google({ lineItems: [{ productId: 'p', expiryTime: 'tomorrow' }] });
    expect(fromGoogle('token', bad, null)).toBeNull();
  });
});
