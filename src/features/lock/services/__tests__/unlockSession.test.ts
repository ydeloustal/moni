import { clearUnlockSession, hasValidUnlockSession, saveUnlockSession } from '../unlockSession';

describe('web unlock session', () => {
  afterEach(() => {
    delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
  });

  it('does nothing without sessionStorage (iOS / Android): a cold start is locked', () => {
    saveUnlockSession(Date.now() + 60_000);
    expect(hasValidUnlockSession()).toBe(false);
  });

  it('keeps a deadline in the tab and forgets it on demand', () => {
    const items = new Map<string, string>();
    (globalThis as { sessionStorage?: unknown }).sessionStorage = {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
      removeItem: (k: string) => void items.delete(k),
    };
    saveUnlockSession(10_000);
    expect(items.get('moni.lock.session.v1')).toBe('{"v":1,"until":10000}');
    expect(hasValidUnlockSession(9_000)).toBe(true);
    expect(hasValidUnlockSession(10_000)).toBe(false);
    clearUnlockSession();
    expect(hasValidUnlockSession(9_000)).toBe(false);
  });
});
