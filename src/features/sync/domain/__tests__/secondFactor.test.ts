/**
 * The Moni TOTP applies to password sign-ins only (amr claim of the Supabase token).
 * @jest-environment node
 */
import { amrMethods, totpAppliesTo } from '../secondFactor';

describe('totpAppliesTo', () => {
  it('reads the Supabase amr format and RFC 8176 strings', () => {
    expect(amrMethods([{ method: 'oauth', timestamp: 1 }, 'totp'])).toEqual(['oauth', 'totp']);
    expect(amrMethods([{ method: 3 }])).toBeNull();
    expect(amrMethods({ method: 'oauth' })).toBeNull();
  });

  it('exempts Google sessions only', () => {
    expect(totpAppliesTo([{ method: 'oauth', timestamp: 1 }])).toBe(false);
    expect(totpAppliesTo(['oauth', 'totp', 'token_refresh'])).toBe(false);
    expect(totpAppliesTo([{ method: 'password', timestamp: 1 }])).toBe(true);
    expect(totpAppliesTo(['password', 'totp'])).toBe(true);
    expect(totpAppliesTo(['oauth', 'password'])).toBe(true);
    expect(totpAppliesTo(['recovery'])).toBe(true);
    expect(totpAppliesTo(['otp'])).toBe(true);
    expect(totpAppliesTo(['totp'])).toBe(true);
    expect(totpAppliesTo([])).toBe(true);
    expect(totpAppliesTo(undefined)).toBe(true);
    expect(totpAppliesTo(null)).toBe(true);
  });
});
