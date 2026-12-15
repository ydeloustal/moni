/**
 * Optional second factor and 2FA recovery codes (docs/SECURITE.md).
 * @jest-environment node
 */
import {
  createAccountSecurity,
  hashMfaCode,
  memoryRecoveryCodes,
  normalizeMfaCode,
  type MfaAdmin,
} from '../accountSecurity';

function setup() {
  let clock = 1_000_000;
  const factors = new Map<string, string[]>();
  let lookups = 0;
  const mfa: MfaAdmin = {
    async verifiedFactors(userId) {
      lookups += 1;
      return factors.get(userId) ?? [];
    },
    async deleteFactor(userId, id) {
      factors.set(
        userId,
        (factors.get(userId) ?? []).filter(f => f !== id),
      );
    },
  };
  const codes = memoryRecoveryCodes();
  let seed = 7;
  const security = createAccountSecurity({
    mfa,
    codes,
    random: length =>
      Uint8Array.from({ length }, () => {
        seed = (seed * 1103515245 + 12345) >>> 0;
        return (seed >>> 16) & 0xff;
      }),
    now: () => clock,
    cacheMs: 10_000,
  });
  return {
    security,
    factors,
    codes,
    lookups: () => lookups,
    advance: (ms: number) => (clock += ms),
  };
}

describe('optional second factor', () => {
  it('accepts aal1 from users without a factor, requires aal2 from the others', async () => {
    const { security, factors } = setup();
    factors.set('totp-user', ['f1']);
    expect(await security.allows('plain-user', 'aal1', '/v0/accounts/mine')).toBe(true);
    expect(await security.allows('totp-user', 'aal1', '/v0/accounts/mine')).toBe(false);
    expect(await security.allows('totp-user', 'aal2', '/v0/accounts/mine')).toBe(true);
    // The 2FA recovery route is the one way out without the phone.
    expect(await security.allows('totp-user', 'aal1', '/mfa/recover')).toBe(true);
  });

  it('never asks for the TOTP of a Google session, keeps it for the password one', async () => {
    const { security, factors } = setup();
    factors.set('u', ['f1']);
    const at = 1_700_000_000;
    const google = [{ method: 'oauth', timestamp: at }];
    const password = [{ method: 'password', timestamp: at }];
    expect(await security.allows('u', 'aal1', '/v0/log', google)).toBe(true);
    // Refreshed Google session: still Google.
    expect(
      await security.allows('u', 'aal1', '/v0/log', [
        { method: 'token_refresh', timestamp: at + 60 },
        { method: 'oauth', timestamp: at },
      ]),
    ).toBe(true);
    expect(await security.allows('u', 'aal1', '/v0/log', password)).toBe(false);
    expect(await security.allows('u', 'aal2', '/v0/log', password)).toBe(true);
    // Mixed account: the password sign-in still needs the code.
    expect(await security.allows('u', 'aal1', '/v0/log', [...google, ...password])).toBe(false);
    // "Forgotten password" codes, unknown methods and missing claims: fail closed.
    for (const amr of [
      [{ method: 'recovery', timestamp: at }],
      [{ method: 'otp', timestamp: at }],
      [{ method: 'magiclink', timestamp: at }],
      [{ method: 'something-new', timestamp: at }],
      [{ method: 'token_refresh', timestamp: at }],
      [],
      undefined,
      'oauth',
      [{ timestamp: at }],
      [null],
    ]) {
      expect(await security.allows('u', 'aal1', '/v0/log', amr)).toBe(false);
    }
    // The factor is never removed by a Google session.
    expect(factors.get('u')).toEqual(['f1']);
  });

  it('withholds the password seal from a Google session that skipped an existing TOTP (M2)', async () => {
    const { security, factors } = setup();
    const google = [{ method: 'oauth', timestamp: 1 }];
    expect(await security.withholdsSeal('u', 'aal1', google)).toBe(false);
    factors.set('u', ['f1']);
    security.forget('u');
    expect(await security.withholdsSeal('u', 'aal1', google)).toBe(true);
    expect(await security.withholdsSeal('u', 'aal2', google)).toBe(false);
    expect(await security.withholdsSeal('u', 'aal1', [{ method: 'password', timestamp: 1 }])).toBe(
      false,
    );
  });

  it('caches the answer for a few seconds only', async () => {
    const { security, factors, lookups, advance } = setup();
    await security.allows('u', 'aal1', '/x');
    await security.allows('u', 'aal1', '/x');
    expect(lookups()).toBe(1);
    factors.set('u', ['f1']);
    expect(await security.allows('u', 'aal1', '/x')).toBe(true);
    advance(10_001);
    expect(await security.allows('u', 'aal1', '/x')).toBe(false);
  });
});

describe('2FA recovery codes', () => {
  const post = (path: string, body?: unknown) => ({ method: 'POST', path, body });

  it('are generated at aal2 only, ten of 80 bits, stored hashed', async () => {
    const { security, factors, codes } = setup();
    const refused = await security.handle(post('/mfa/recovery-codes'), {
      userId: 'u',
      aal: 'aal2',
    });
    expect(refused?.status).toBe(403);
    factors.set('u', ['f1']);
    expect(
      (await security.handle(post('/mfa/recovery-codes'), { userId: 'u', aal: 'aal1' }))?.status,
    ).toBe(403);
    const created = await security.handle(post('/mfa/recovery-codes'), {
      userId: 'u',
      aal: 'aal2',
    });
    const list = (created?.body as { codes: string[] }).codes;
    expect(list).toHaveLength(10);
    expect(new Set(list).size).toBe(10);
    for (const code of list)
      expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/);
    const stored = [...codes.hashes.get('u')!];
    expect(stored).toEqual(list.map(hashMfaCode));
    expect(stored.join()).not.toContain(list[0].replace(/-/g, ''));
    const remaining = await security.handle(
      { method: 'GET', path: '/mfa/recovery-codes' },
      { userId: 'u', aal: 'aal2' },
    );
    expect(remaining?.body).toEqual({ remaining: 10 });
  });

  it('one code removes the factor, once; the others go with it', async () => {
    const { security, factors, codes } = setup();
    factors.set('u', ['f1']);
    const created = await security.handle(post('/mfa/recovery-codes'), {
      userId: 'u',
      aal: 'aal2',
    });
    const [first, second] = (created?.body as { codes: string[] }).codes;
    expect(await security.allows('u', 'aal1', '/v0/log')).toBe(false);

    const wrong = await security.handle(post('/mfa/recover', { code: 'AAAA-BBBB-CCCC-DDDD' }), {
      userId: 'u',
      aal: 'aal1',
    });
    expect(wrong?.status).toBe(403);
    expect(factors.get('u')).toEqual(['f1']);

    // Typed loosely: lower case, spaces, O for 0.
    const typed = first.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o');
    const ok = await security.handle(post('/mfa/recover', { code: typed }), {
      userId: 'u',
      aal: 'aal1',
    });
    expect(ok).toEqual({ status: 200, body: { recovered: true } });
    expect(factors.get('u')).toEqual([]);
    expect(await codes.count('u')).toBe(0);
    // No cache delay after a recovery.
    expect(await security.allows('u', 'aal1', '/v0/log')).toBe(true);
    const again = await security.handle(post('/mfa/recover', { code: second }), {
      userId: 'u',
      aal: 'aal1',
    });
    expect(again?.status).toBe(409);
  });

  it('are deleted when the factor is gone, and ignore other routes', async () => {
    const { security, factors, codes } = setup();
    factors.set('u', ['f1']);
    await security.handle(post('/mfa/recovery-codes'), { userId: 'u', aal: 'aal2' });
    expect(
      (await security.handle(post('/mfa/recovery-codes/delete'), { userId: 'u', aal: 'aal1' }))
        ?.status,
    ).toBe(403);
    factors.set('u', []);
    await security.handle(post('/mfa/recovery-codes/delete'), { userId: 'u', aal: 'aal1' });
    expect(await codes.count('u')).toBe(0);
    expect(await security.handle(post('/v0/log'), { userId: 'u', aal: 'aal2' })).toBeNull();
    expect(normalizeMfaCode(' ab-cd oil ')).toBe('ABCD011');
  });
});
