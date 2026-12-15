/**
 * New device whose account already lives on another device, and which could not join on its own (Google
 * account, password changed elsewhere, keys no longer in memory). Choices, simplest first: the password,
 * the recovery kit (recovery code). Last resort only, behind « Je n’arrive pas à retrouver mes données »:
 * a request approved on another device (same 6-digit code on both screens). No QR code with an account
 * (the local QR transfer is for the no-account mode only, docs/ARCHITECTURE_CLES_COMPTE.md § 4.4).
 */
import { useEffect, useState } from 'react';
import { AppText, Banner, Button, Card, LoadingState, Stack, TextField } from '@/components';
import { space } from '@/theme';
import { unlockWithPassword } from '../services/authService';
import {
  cancelDeviceRequest,
  checkDeviceRequest,
  joinWithPassword,
  requestDevice,
  restoreWithCode,
} from '../services/syncService';
import { useAction } from './useAction';

type Mode = 'choose' | 'password' | 'code' | 'help' | 'request';
const POLL_MS = 3000;

export function JoinCard({
  email,
  passwordAccount,
  onJoined,
}: {
  email: string;
  passwordAccount: boolean;
  /** `recoveryCode`: a new code to show once (the recovery key had to be replaced). */
  onJoined: (result: { recoveryCode?: string }) => void;
}) {
  const [mode, setMode] = useState<Mode>('choose');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [shown, setShown] = useState<string | null>(null);
  const { busy, error, setError, run } = useAction();

  // Request to another device: create it, then follow it until approved.
  useEffect(() => {
    if (mode !== 'request') return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      try {
        const progress = await checkDeviceRequest();
        if (!alive) return;
        if (progress.state === 'confirm') setShown(progress.code);
        if (progress.state === 'paired') {
          onJoined({
            recoveryCode: 'recoveryCode' in progress ? progress.recoveryCode : undefined,
          });
          return;
        }
        if (progress.state === 'declined') {
          setShown(null);
          setError('La demande a été refusée ou a expiré. Tu peux recommencer.');
          setMode('choose');
          return;
        }
      } catch {
        // Offline for a moment: the next poll retries.
      }
      if (alive) timer = setTimeout(() => void poll(), POLL_MS);
    };
    void run(async () => {
      await requestDevice();
      return true;
    }).then(started => {
      if (started && alive) void poll();
    });
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [mode, run, onJoined, setError]);

  const back = async () => {
    if (mode === 'request') {
      const result = await cancelDeviceRequest().catch(() => 'cancelled' as const);
      // Approved meanwhile: this device is already in the account, so it finishes joining.
      if (result === 'paired') {
        onJoined({});
        return;
      }
      if (result === 'approving') {
        setError('Ton autre appareil est en train d’autoriser celui-ci : attends un instant.');
        return;
      }
    }
    setShown(null);
    setMode('choose');
  };

  return (
    <Card
      title="Retrouver ton budget sur cet appareil"
      subtitle="Ton compte est déjà synchronisé sur un autre appareil. Ton budget y est chiffré : cet appareil doit recevoir la clé."
    >
      <Stack gap={space.md}>
        {mode === 'choose' ? (
          <>
            {passwordAccount ? (
              <Button
                kind="primary"
                label="Saisir mon mot de passe"
                onPress={() => setMode('password')}
              />
            ) : null}
            <Button
              kind={passwordAccount ? 'secondary' : 'primary'}
              label="J’ai mon kit de secours"
              onPress={() => setMode('code')}
              testID="join-code"
            />
            <Button
              kind="ghost"
              label="Je n’arrive pas à retrouver mes données"
              onPress={() => setMode('help')}
              testID="join-help"
            />
            <AppText variant="caption" tone="muted">
              Le budget de cet appareil sera fusionné avec celui du compte : rien n’est perdu.
            </AppText>
          </>
        ) : null}

        {mode === 'help' ? (
          <>
            <AppText tone="ink2">
              {passwordAccount
                ? 'Sans ton mot de passe actuel ni ton kit de secours, il reste une solution : autoriser cet appareil depuis un autre appareil déjà connecté à ton compte, que tu as en main.'
                : 'Sans ton kit de secours, il reste une solution : autoriser cet appareil depuis un autre appareil déjà connecté à ton compte, que tu as en main.'}
            </AppText>
            <Button
              label="Autoriser depuis un autre appareil"
              onPress={() => setMode('request')}
              testID="join-request"
            />
            <AppText variant="caption" tone="muted">
              Sans aucun de ces moyens, tes données synchronisées ne peuvent pas être déchiffrées,
              même par Moni : c’est le prix du chiffrement de bout en bout.
            </AppText>
          </>
        ) : null}

        {mode === 'password' ? (
          <>
            <TextField
              label="Mot de passe"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoCapitalize="none"
              autoComplete="current-password"
              textContentType="password"
            />
            <Button
              kind="primary"
              label="Continuer"
              busy={busy}
              onPress={() =>
                void run(async () => {
                  await unlockWithPassword(email, password);
                  return joinWithPassword();
                }).then(result => {
                  if (result === 'joined') onJoined({});
                  else if (result) {
                    setError(
                      'Ton mot de passe a changé depuis la dernière synchronisation : utilise ton kit de secours.',
                    );
                    setMode('choose');
                  }
                })
              }
            />
          </>
        ) : null}

        {mode === 'request' ? (
          shown ? (
            <>
              <AppText tone="ink2">
                Sur ton autre appareil, ouvre Moni : il te demande d’autoriser cet appareil. Vérifie
                que le même code s’affiche des deux côtés.
              </AppText>
              <AppText variant="title" align="center" selectable testID="request-code">
                {`${shown.slice(0, 3)} ${shown.slice(3)}`}
              </AppText>
              <LoadingState label="En attente de l’autorisation…" />
            </>
          ) : (
            <LoadingState label="Ouvre Moni sur ton autre appareil (connecté au même compte)…" />
          )
        ) : null}

        {mode === 'code' ? (
          <>
            <TextField
              label="Code de secours (dans ton kit de secours)"
              value={code}
              onChangeText={setCode}
              autoCapitalize="characters"
              autoCorrect={false}
            />
            <Button
              kind="primary"
              label="Restaurer"
              busy={busy}
              onPress={() =>
                void run(() => restoreWithCode(code)).then(result => result && onJoined(result))
              }
              testID="sync-restore"
            />
          </>
        ) : null}

        {error ? <Banner tone="bad" title={error} /> : null}
        {mode !== 'choose' ? (
          <Button kind="ghost" label="Retour" onPress={() => void back()} />
        ) : null}
      </Stack>
    </Card>
  );
}
