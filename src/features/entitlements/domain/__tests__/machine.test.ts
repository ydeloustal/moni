import {
  applyEvent,
  decideAccess,
  EMPTY_STATE,
  ownerOf,
  pendingAcknowledgements,
  replay,
  subscriptionKey,
} from '../machine';
import { DEFAULT_POLICY, type EntitlementEvent, type EntitlementState } from '../types';
import { claimEvent, DAY, seeded, snapshot, storeEvent, T0 } from './fixtures';

const policy = DEFAULT_POLICY;
const issueRef = (
  billingRef: string,
  accountId: string,
  eventId = `ref-${billingRef}`,
): EntitlementEvent => ({
  type: 'billing-ref-issued',
  eventId,
  billingRef,
  accountId,
});
const withRefs = replay([issueRef('ref-a', 'acc-a'), issueRef('ref-b', 'acc-b')], policy, T0);
const run = (events: EntitlementEvent[], from: EntitlementState = withRefs, now = T0) =>
  replay(events, policy, now, from);

describe('purchase, renewal, cancellation, expiry', () => {
  it('grants access from a verified purchase linked by its billing reference', () => {
    const r = applyEvent(withRefs, storeEvent('n1', T0), policy, T0);
    expect(r.outcome).toEqual({ kind: 'applied' });
    expect(r.transitions).toEqual([{ key: 'apple:tx-1', transition: 'purchased' }]);
    const access = decideAccess(r.state, 'acc-a', policy, T0 + DAY);
    expect(access).toMatchObject({ level: 'full', canUpload: true, until: T0 + 30 * DAY });
    expect(decideAccess(r.state, 'acc-b', policy, T0 + DAY).level).toBe('none');
  });

  it('extends access on renewal and keeps it until the end after a cancellation', () => {
    const renewed = storeEvent('n2', T0 + 30 * DAY, { expiresAt: T0 + 60 * DAY });
    const cancelled = storeEvent('n3', T0 + 40 * DAY, {
      expiresAt: T0 + 60 * DAY,
      willRenew: false,
    });
    let state = run([storeEvent('n1', T0)]);
    const r1 = applyEvent(state, renewed, policy, T0 + 30 * DAY);
    expect(r1.transitions.map(t => t.transition)).toEqual(['renewed']);
    const r2 = applyEvent(r1.state, cancelled, policy, T0 + 40 * DAY);
    expect(r2.transitions.map(t => t.transition)).toEqual(['renewal-disabled']);
    state = r2.state;
    expect(decideAccess(state, 'acc-a', policy, T0 + 59 * DAY)).toMatchObject({
      level: 'full',
      sources: [expect.objectContaining({ willRenew: false })],
    });
    // The end of the period is enough: no expiry notification needed to stop access.
    expect(decideAccess(state, 'acc-a', policy, T0 + 60 * DAY)).toMatchObject({
      level: 'read-only',
      canUpload: false,
      canDownload: true,
      until: T0 + 120 * DAY,
    });
    expect(decideAccess(state, 'acc-a', policy, T0 + 120 * DAY).level).toBe('none');
  });

  it('keeps access during the grace period only, then stops on hold', () => {
    const grace = storeEvent('n2', T0 + 30 * DAY, { status: 'grace', graceEndsAt: T0 + 46 * DAY });
    const hold = storeEvent('n3', T0 + 46 * DAY, { status: 'on-hold' });
    const r = applyEvent(run([storeEvent('n1', T0)]), grace, policy, T0);
    expect(r.transitions.map(t => t.transition)).toEqual(['grace-started']);
    expect(decideAccess(r.state, 'acc-a', policy, T0 + 45 * DAY).level).toBe('full');
    expect(decideAccess(r.state, 'acc-a', policy, T0 + 46 * DAY).level).toBe('read-only');
    const held = applyEvent(r.state, hold, policy, T0);
    expect(held.transitions.map(t => t.transition)).toEqual(['on-hold']);
    expect(decideAccess(held.state, 'acc-a', policy, T0 + 31 * DAY).level).toBe('read-only');
    const back = storeEvent('n4', T0 + 50 * DAY, { expiresAt: T0 + 80 * DAY });
    expect(applyEvent(held.state, back, policy, T0).transitions.map(t => t.transition)).toEqual([
      'recovered',
    ]);
  });

  it('removes access at once on a refund, even before the end of the period', () => {
    const refund = storeEvent('n2', T0 + 2 * DAY, {
      status: 'revoked',
      revokedAt: T0 + 2 * DAY,
      revocationReason: 'refund',
    });
    const r = applyEvent(run([storeEvent('n1', T0)]), refund, policy, T0 + 2 * DAY);
    expect(r.transitions.map(t => t.transition)).toEqual(['refunded']);
    expect(decideAccess(r.state, 'acc-a', policy, T0 + 3 * DAY)).toMatchObject({
      level: 'read-only',
      until: T0 + 62 * DAY,
    });
  });

  it('never grants access from sandbox, family-shared, pending or paused purchases', () => {
    for (const overrides of [
      { environment: 'sandbox' as const },
      { ownership: 'family-shared' as const },
      { status: 'pending' as const },
      { status: 'paused' as const },
    ]) {
      const state = run([storeEvent('n1', T0, overrides)]);
      expect(decideAccess(state, 'acc-a', policy, T0 + DAY).level).not.toBe('full');
    }
  });
});

describe('idempotence and order', () => {
  it('applies an event once', () => {
    const event = storeEvent('n1', T0);
    const once = applyEvent(withRefs, event, policy, T0);
    const twice = applyEvent(once.state, event, policy, T0);
    expect(twice.outcome).toEqual({ kind: 'duplicate' });
    expect(twice.state).toBe(once.state);
    expect(twice.transitions).toEqual([]);
  });

  it('ignores an older snapshot that arrives late', () => {
    const renewed = storeEvent('n2', T0 + 30 * DAY, { expiresAt: T0 + 60 * DAY });
    const r1 = applyEvent(withRefs, renewed, policy, T0);
    const late = applyEvent(r1.state, storeEvent('n1', T0), policy, T0);
    expect(late.outcome).toEqual({ kind: 'stale' });
    expect(late.state.subscriptions['apple:tx-1'].snapshot.expiresAt).toBe(T0 + 60 * DAY);
    // A late copy is still recorded, so it cannot be replayed later.
    expect(applyEvent(late.state, storeEvent('n1', T0), policy, T0).outcome.kind).toBe('duplicate');
  });

  it('keeps the most restrictive snapshot when two were read at the same time', () => {
    const active = storeEvent('z-active', T0);
    const refunded = storeEvent('a-refund', T0, {
      status: 'revoked',
      revokedAt: T0,
      revocationReason: 'refund',
    });
    for (const order of [
      [active, refunded],
      [refunded, active],
    ]) {
      const state = run(order);
      expect(state.subscriptions['apple:tx-1'].snapshot.status).toBe('revoked');
    }
  });

  it('reaches the same state and decision whatever the arrival order and duplicates', () => {
    const random = seeded(42);
    const statuses = ['active', 'grace', 'on-hold', 'expired', 'revoked', 'paused'] as const;
    for (let round = 0; round < 200; round++) {
      const events: EntitlementEvent[] = [];
      for (let i = 0; i < 8; i++) {
        const status = statuses[Math.floor(random() * statuses.length)];
        const store = random() < 0.5 ? 'apple' : 'google';
        const at = T0 + Math.floor(random() * 5) * DAY;
        events.push(
          storeEvent(`e${i}`, at, {
            store,
            externalId: random() < 0.5 ? 'tx-1' : 'tx-2',
            status,
            expiresAt: at + 30 * DAY,
            graceEndsAt: status === 'grace' ? at + 10 * DAY : null,
            revokedAt: status === 'revoked' ? at : null,
            revocationReason: status === 'revoked' ? 'refund' : null,
            billingRef: random() < 0.3 ? null : 'ref-a',
            willRenew: random() < 0.5,
          }),
        );
      }
      const shuffled = [...events, ...events.slice(0, 3)].sort(() => random() - 0.5);
      const a = run(events);
      const b = run(shuffled);
      expect(b.subscriptions).toEqual(a.subscriptions);
      for (const now of [T0, T0 + 20 * DAY, T0 + 40 * DAY]) {
        expect(decideAccess(b, 'acc-a', policy, now)).toEqual(
          decideAccess(a, 'acc-a', policy, now),
        );
      }
    }
  });
});

describe('verification', () => {
  it('rejects any state that was not verified with the store', () => {
    const forged = { ...storeEvent('n1', T0), evidence: 'client' } as unknown as EntitlementEvent;
    const wrongStore = {
      ...storeEvent('n2', T0),
      evidence: 'google-developer-api',
    } as EntitlementEvent;
    for (const event of [forged, wrongStore]) {
      const r = applyEvent(withRefs, event, policy, T0);
      expect(r.outcome).toEqual({ kind: 'rejected', reason: 'unverified' });
      expect(r.state).toBe(withRefs);
    }
  });

  it('rejects inconsistent snapshots from a faulty adapter', () => {
    for (const overrides of [
      { status: 'active' as const, expiresAt: null },
      { status: 'grace' as const, graceEndsAt: null },
      { status: 'revoked' as const, revokedAt: null, revocationReason: 'refund' as const },
      { revokedAt: T0, revocationReason: 'refund' as const },
      { expiresAt: -1 },
      { externalId: '' },
      { replaces: 'tx-1' },
    ]) {
      const r = applyEvent(withRefs, storeEvent('n1', T0, overrides), policy, T0);
      expect(r.outcome).toMatchObject({ kind: 'rejected', reason: 'invalid-snapshot' });
    }
  });
});

describe('attaching purchases to accounts', () => {
  const promo = { billingRef: null };

  it('attaches a purchase made outside the app to the account that restores it', () => {
    const state = run([storeEvent('n1', T0, promo)]);
    expect(ownerOf(state, 'apple:tx-1')).toBeNull();
    const r = applyEvent(state, claimEvent('c1', 'acc-b', T0 + DAY, promo), policy, T0 + DAY);
    expect(r.transitions.map(t => t.transition)).toEqual(['linked']);
    expect(decideAccess(r.state, 'acc-b', policy, T0 + DAY).level).toBe('full');
    // Restoring again on the same account changes nothing.
    const again = applyEvent(r.state, claimEvent('c2', 'acc-b', T0 + DAY, promo), policy, T0 + DAY);
    expect(again.transitions.filter(t => t.transition !== 'renewed')).toEqual([]);
  });

  it('transfers a purchase to the account that proves it, within a limit', () => {
    let state = run([storeEvent('n1', T0)]);
    const claim = (id: string, account: string, at: number) =>
      applyEvent(state, claimEvent(id, account, at), policy, at);
    let r = claim('c1', 'acc-b', T0 + DAY);
    expect(r.transitions.map(t => t.transition)).toEqual(['transferred']);
    expect(decideAccess(r.state, 'acc-a', policy, T0 + DAY).sources).toEqual([]);
    expect(decideAccess(r.state, 'acc-b', policy, T0 + DAY).level).toBe('full');
    state = r.state;
    r = claim('c2', 'acc-c', T0 + 2 * DAY);
    state = r.state;
    r = claim('c3', 'acc-a', T0 + 3 * DAY);
    expect(r.outcome).toEqual({ kind: 'rejected', reason: 'transfer-limit' });
    expect(ownerOf(r.state, 'apple:tx-1')).toBe('acc-c');
    r = claim('c4', 'acc-a', T0 + 32 * DAY);
    expect(r.outcome).toEqual({ kind: 'applied' });
    expect(ownerOf(r.state, 'apple:tx-1')).toBe('acc-a');
  });

  it('refuses a billing reference already given to another account', () => {
    const r = applyEvent(withRefs, issueRef('ref-a', 'acc-b', 'other'), policy, T0);
    expect(r.outcome).toEqual({ kind: 'rejected', reason: 'billing-ref-taken' });
  });

  it('links a purchase seen before its billing reference', () => {
    const state = run([
      storeEvent('n1', T0, { billingRef: 'ref-late' }),
      issueRef('ref-late', 'acc-z'),
    ]);
    expect(decideAccess(state, 'acc-z', policy, T0 + DAY).level).toBe('full');
  });

  it('moves access to the new purchase on a Google upgrade', () => {
    const google = { store: 'google' as const, externalId: 'token-1' };
    const upgrade = storeEvent('g2', T0 + 5 * DAY, {
      store: 'google',
      externalId: 'token-2',
      productId: 'moni.sync.yearly',
      expiresAt: T0 + 370 * DAY,
      billingRef: null,
      replaces: 'token-1',
    });
    const state = run([storeEvent('g1', T0, google), upgrade]);
    const access = decideAccess(state, 'acc-a', policy, T0 + 6 * DAY);
    expect(access.sources.map(s => s.externalId)).toEqual(['token-2']);
    expect(access.multipleActive).toBe(false);
    // A pending upgrade does not replace anything yet.
    const pending = run([
      storeEvent('g1', T0, google),
      storeEvent('g3', T0 + DAY, { ...upgrade.snapshot, status: 'pending' }),
    ]);
    expect(
      decideAccess(pending, 'acc-a', policy, T0 + 2 * DAY).sources.map(s => s.externalId),
    ).toEqual(['token-1']);
  });

  it('flags two purchases granting access at once', () => {
    const state = run([
      storeEvent('n1', T0),
      storeEvent('g1', T0, { store: 'google', externalId: 'token-1' }),
    ]);
    expect(decideAccess(state, 'acc-a', policy, T0 + DAY)).toMatchObject({ multipleActive: true });
  });
});

describe('account deletion', () => {
  it('detaches purchases, cancels the Web subscription and allows a new account to restore', () => {
    const web = { store: 'web' as const, externalId: 'sub_1' };
    const state = run([storeEvent('n1', T0), storeEvent('w1', T0, web)]);
    const r = applyEvent(
      state,
      { type: 'account-deleted', eventId: 'd1', accountId: 'acc-a' },
      policy,
      T0,
    );
    expect(r.effects).toEqual([{ type: 'cancel-web-subscription', externalId: 'sub_1' }]);
    expect(r.transitions.map(t => t.transition)).toEqual(['unlinked', 'unlinked']);
    expect(decideAccess(r.state, 'acc-a', policy, T0 + DAY).level).toBe('none');
    expect(applyEvent(r.state, claimEvent('c1', 'acc-a', T0), policy, T0).outcome).toEqual({
      kind: 'rejected',
      reason: 'account-deleted',
    });
    // Another account restores the Apple purchase without using up a transfer.
    const restored = applyEvent(r.state, claimEvent('c2', 'acc-n', T0 + DAY), policy, T0 + DAY);
    expect(restored.transitions.map(t => t.transition)).toEqual(['linked']);
    expect(restored.state.subscriptions[subscriptionKey('apple', 'tx-1')].transfers).toEqual([]);
  });
});

describe('Google acknowledgement', () => {
  it('lists owned Google purchases waiting for acknowledgement', () => {
    const google = { store: 'google' as const, externalId: 'token-1', needsAcknowledgement: true };
    expect(pendingAcknowledgements(run([storeEvent('g1', T0, google)]))).toEqual(['token-1']);
    expect(
      pendingAcknowledgements(run([storeEvent('g1', T0, { ...google, billingRef: null })])),
    ).toEqual([]);
    expect(
      pendingAcknowledgements(run([storeEvent('g1', T0, { ...google, status: 'pending' })])),
    ).toEqual([]);
  });
});

it('starts from an empty state', () => {
  expect(decideAccess(EMPTY_STATE, 'acc-a', policy, T0)).toMatchObject({
    level: 'none',
    until: null,
  });
  expect(snapshot().store).toBe('apple');
});
