/**
 * New device whose account already lives on another device, and which could not join on its own (Google
 * account, password changed elsewhere, keys no longer in memory). Choices, simplest first: the password,
 * a request approved on another device (same 6-digit code on both screens), the recovery code, the QR code.
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { AppText, Banner, Button, Card, LoadingState, Stack, TextField } from '@/components';
import { QrCode } from '@/features/transfer/components/QrCode';
import { space } from '@/theme';
import { unlockWithPassword } from '../services/authService';
import {
  cancelDeviceRequest,
  checkDeviceRequest,
  completePairing,
  createPairingOffer,
  joinWithPassword,
  requestDevice,
  restoreWithCode,
} from '../services/syncService';
import { useAction } from './useAction';

type Mode = 'choose' | 'password' | 'request' | 'code' | 'qr';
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
  const [offer, setOffer] = useState<string | null>(null);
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

  // QR code (advanced): shown here, scanned on the other device.
  useEffect(() => {
    if (mode !== 'qr') return;
    let alive = true;
    void run(() => createPairingOffer()).then(value => alive && value && setOffer(value));
    const timer = setInterval(() => {
      void completePairing()
        .then(result => {
          if (alive && result === 'paired') onJoined({});
        })
        .catch(() => undefined);
    }, POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [mode, run, onJoined]);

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
              label="Autoriser depuis un autre appareil"
              onPress={() => setMode('request')}
              testID="join-request"
            />
            <Button label="J’ai mon code de secours" onPress={() => setMode('code')} />
            <Button kind="ghost" label="Avancé : QR code" onPress={() => setMode('qr')} />
            <AppText variant="caption" tone="muted">
              Le budget de cet appareil sera fusionné avec celui du compte : rien n’est perdu.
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
                      'Ton mot de passe a changé depuis la dernière synchronisation : autorise cet appareil depuis un autre, ou utilise ton code de secours.',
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
              label="Code de secours"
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

        {mode === 'qr' ? (
          <>
            <AppText tone="ink2">
              Sur ton autre appareil : Réglages → Compte Moni → Ajouter un appareil par QR code,
              puis scanne ce code.
            </AppText>
            <View style={{ alignItems: 'center' }}>
              {offer ? <QrCode value={offer} size={240} label="QR code d’appairage" /> : null}
            </View>
            <LoadingState label="En attente de l’autre appareil…" />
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
