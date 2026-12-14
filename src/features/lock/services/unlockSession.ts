/**
 * Web: the tab's "unlocked" state survives a reload until its deadline. It lives in sessionStorage, private to
 * the tab and erased when the tab is closed, and holds a deadline only (never the PIN nor its hash).
 * iOS / Android have no sessionStorage: every functions here do nothing, a cold start is always locked.
 */
import { isSessionValid, parseUnlockSession, type UnlockSession } from '../domain/pin';

const KEY = 'moni.lock.session.v1';

function storage(): Storage | null {
  try {
    return typeof globalThis.sessionStorage !== 'undefined' ? globalThis.sessionStorage : null;
  } catch {
    return null;
  }
}

export function hasValidUnlockSession(now = Date.now()): boolean {
  try {
    return isSessionValid(parseUnlockSession(storage()?.getItem(KEY) ?? null), now);
  } catch {
    return false;
  }
}

/** Keeps the tab unlocked until `until` (epoch ms). */
export function saveUnlockSession(until: number): void {
  const session: UnlockSession = { v: 1, until };
  try {
    storage()?.setItem(KEY, JSON.stringify(session));
  } catch {
    // Storage full or blocked: the next reload simply asks for the PIN.
  }
}

export function clearUnlockSession(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    // Nothing to forget.
  }
}
