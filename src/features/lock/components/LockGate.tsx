import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform, View } from 'react-native';
import { LoadingState } from '@/components';
import { useColors } from '@/theme';
import { DEFAULT_AUTO_LOCK_MS, shouldRelock } from '../domain/pin';
import { readLockConfig, type LockConfig } from '../hooks/useLockConfig';
import { biometricKind, type BiometricKind } from '../services/biometrics';
import {
  hasPin,
  isBiometricsEnabled,
  subscribeLockChanges,
  subscribeLockRequests,
} from '../services/lockService';
import {
  clearUnlockSession,
  hasValidUnlockSession,
  saveUnlockSession,
} from '../services/unlockSession';
import { PinUnlock } from './LockScreen';

type Phase = 'checking' | 'locked' | 'unlocked';

/**
 * The lock is optional: without a PIN, the app opens directly. With a PIN, nothing of the app is rendered until
 * it is unlocked (no budget data in the view tree, the accessibility tree or the app switcher snapshot).
 *
 * It locks again after the chosen delay in the background, at a cold start, and on "Verrouiller maintenant".
 * Web: a reload keeps the tab unlocked until the delay has passed (deadline kept in sessionStorage).
 */
export function LockGate({ children }: { children: ReactNode }) {
  const c = useColors();
  const [phase, setPhase] = useState<Phase>('checking');
  const [biometric, setBiometric] = useState<BiometricKind | null>(null);
  const [unlockId, setUnlockId] = useState(0);
  const phaseRef = useRef<Phase>('checking');
  const config = useRef<LockConfig>({ pin: false, delayMs: DEFAULT_AUTO_LOCK_MS });
  const backgroundedAt = useRef<number | null>(null);

  const show = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const lock = useCallback(async () => {
    clearUnlockSession();
    const [kind, enabled] = await Promise.all([biometricKind(), isBiometricsEnabled()]);
    setBiometric(enabled ? kind : null);
    setUnlockId(n => n + 1);
    show('locked');
  }, [show]);

  /** Web: the tab stays unlocked until `delay` after now (reload, tab hidden). */
  const keepSession = useCallback(() => {
    if (config.current.pin && phaseRef.current === 'unlocked') {
      saveUnlockSession(Date.now() + config.current.delayMs);
    }
  }, []);

  // Start: open directly without a PIN, or with a still valid web session; otherwise lock.
  useEffect(() => {
    let alive = true;
    void readLockConfig()
      .then(state => {
        if (!alive) return;
        config.current = state;
        if (!state.pin || hasValidUnlockSession()) {
          show('unlocked');
          keepSession();
        } else {
          void lock();
        }
      })
      .catch(() => {
        // Unreadable lock settings: safer to ask for the PIN (the lock screen offers the way out).
        if (alive) void lock();
      });
    return () => {
      alive = false;
    };
  }, [keepSession, lock, show]);

  // Settings changed (PIN added or removed, delay): follow them.
  useEffect(
    () =>
      subscribeLockChanges(() => {
        void readLockConfig().then(state => {
          config.current = state;
          if (!state.pin) {
            clearUnlockSession();
            if (phaseRef.current === 'locked') show('unlocked');
          } else {
            keepSession();
          }
        });
      }),
    [keepSession, show],
  );

  // "Verrouiller maintenant".
  useEffect(
    () =>
      subscribeLockRequests(() => {
        void hasPin().then(pin => {
          if (pin) void lock();
        });
      }),
    [lock],
  );

  // Background / foreground (web: tab hidden / visible).
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        const away = backgroundedAt.current;
        backgroundedAt.current = null;
        if (
          config.current.pin &&
          phaseRef.current === 'unlocked' &&
          shouldRelock(away, Date.now(), config.current.delayMs)
        ) {
          void lock();
        }
      } else if (backgroundedAt.current === null) {
        backgroundedAt.current = Date.now();
        keepSession();
      }
    });
    return () => sub.remove();
  }, [keepSession, lock]);

  // Web: a reload or a closed tab also counts as leaving the app.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    window.addEventListener('pagehide', keepSession);
    return () => window.removeEventListener('pagehide', keepSession);
  }, [keepSession]);

  if (phase === 'unlocked') return <>{children}</>;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {phase === 'checking' ? <LoadingState label="Verrouillage…" /> : null}
      {phase === 'locked' ? (
        <PinUnlock
          key={unlockId}
          biometric={biometric}
          autoBiometric
          onUnlocked={() => {
            // "Forgotten PIN" erases the PIN with all the data: the app then opens without a lock.
            void readLockConfig().then(state => {
              config.current = state;
              show('unlocked');
              keepSession();
            });
          }}
        />
      ) : null}
    </View>
  );
}
