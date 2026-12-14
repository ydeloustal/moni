/** Signed out: sign in, create an account, confirm the email, forgotten password. */
import { useState } from 'react';
import {
  AppText,
  Banner,
  Button,
  Card,
  Divider,
  Row,
  Segmented,
  Stack,
  TextField,
} from '@/components';
import { space } from '@/theme';
import {
  confirmEmail,
  googleSignInAvailable,
  requestPasswordReset,
  resendConfirmation,
  resetPassword,
  signIn,
  signInWithGoogle,
  signUp,
  strongEnough,
  type AuthStep,
} from '../services/authService';
import { useAction } from './useAction';

type Mode = 'sign-in' | 'sign-up';
type Pending = { kind: 'confirm'; email: string } | { kind: 'reset'; email: string } | null;

export function SignInForms({ onStep }: { onStep: (step: AuthStep) => void }) {
  const [mode, setMode] = useState<Mode>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState<Pending>(null);
  const { busy, error, setError, run } = useAction();

  async function submit() {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError('Adresse e-mail invalide.');
      return;
    }
    if (mode === 'sign-up') {
      if (!strongEnough(password)) {
        setError('10 caractères au moins, avec majuscules, minuscules et chiffres.');
        return;
      }
      const done = await run(async () => {
        await signUp(email, password);
        return true;
      });
      if (done) setPending({ kind: 'confirm', email: email.trim() });
      return;
    }
    const step = await run(() => signIn(email, password));
    if (step) onStep(step);
  }

  async function google() {
    const step = await run(() => signInWithGoogle());
    if (step) onStep(step);
  }

  async function forgot() {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError('Saisis d’abord ton adresse e-mail.');
      return;
    }
    const done = await run(async () => {
      await requestPasswordReset(email);
      return true;
    });
    if (done) setPending({ kind: 'reset', email: email.trim() });
  }

  if (pending?.kind === 'confirm') {
    return <ConfirmEmail email={pending.email} onStep={onStep} onBack={() => setPending(null)} />;
  }
  if (pending?.kind === 'reset') {
    return <ResetPassword email={pending.email} onStep={onStep} onBack={() => setPending(null)} />;
  }

  return (
    <Card
      title={mode === 'sign-in' ? 'Se connecter' : 'Créer un compte'}
      subtitle="Ton compte sert à synchroniser ton budget, chiffré sur ton appareil, entre tes appareils."
    >
      <Stack gap={space.md}>
        <Segmented<Mode>
          label="Action"
          value={mode}
          onChange={value => {
            setMode(value);
            setError(null);
          }}
          options={[
            { value: 'sign-in', label: 'Se connecter' },
            { value: 'sign-up', label: 'Créer un compte' },
          ]}
        />
        <TextField
          label="Adresse e-mail"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="emailAddress"
        />
        <TextField
          label="Mot de passe"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
          autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'}
          textContentType={mode === 'sign-up' ? 'newPassword' : 'password'}
          hint={
            mode === 'sign-up'
              ? '10 caractères au moins, majuscules, minuscules et chiffres'
              : undefined
          }
          onSubmitEditing={() => void submit()}
        />
        {error ? <Banner tone="bad" title={error} /> : null}
        <Button
          kind="primary"
          label={mode === 'sign-in' ? 'Se connecter' : 'Créer mon compte'}
          busy={busy}
          onPress={() => void submit()}
          testID="account-submit"
        />
        {mode === 'sign-in' ? (
          <Button kind="ghost" label="Mot de passe oublié" onPress={() => void forgot()} />
        ) : null}
        {googleSignInAvailable() ? (
          <>
            <Divider />
            <Button
              label="Continuer avec Google"
              disabled={busy}
              onPress={() => void google()}
              testID="account-google"
            />
          </>
        ) : null}
      </Stack>
    </Card>
  );
}

function ConfirmEmail({
  email,
  onStep,
  onBack,
}: {
  email: string;
  onStep: (step: AuthStep) => void;
  onBack: () => void;
}) {
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();
  return (
    <Card title="Confirme ton adresse" subtitle={`Un code à 6 chiffres a été envoyé à ${email}.`}>
      <Stack gap={space.md}>
        <TextField
          label="Code reçu par e-mail"
          value={code}
          onChangeText={setCode}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          maxLength={6}
        />
        {error ? <Banner tone="bad" title={error} /> : null}
        {sent ? <Banner tone="good" title="Nouveau code envoyé." /> : null}
        <Button
          kind="primary"
          label="Confirmer"
          busy={busy}
          onPress={() =>
            void run(() => confirmEmail(email, code)).then(step => step && onStep(step))
          }
        />
        <Row style={{ justifyContent: 'space-between' }}>
          <Button kind="ghost" label="Retour" onPress={onBack} />
          <Button
            kind="ghost"
            label="Renvoyer le code"
            onPress={() => void run(() => resendConfirmation(email)).then(() => setSent(true))}
          />
        </Row>
      </Stack>
    </Card>
  );
}

function ResetPassword({
  email,
  onStep,
  onBack,
}: {
  email: string;
  onStep: (step: AuthStep) => void;
  onBack: () => void;
}) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, setError, run } = useAction();
  return (
    <Card
      title="Nouveau mot de passe"
      subtitle={`Si un compte existe pour ${email}, un code à 6 chiffres vient d’y être envoyé.`}
    >
      <Stack gap={space.md}>
        <TextField
          label="Code reçu par e-mail"
          value={code}
          onChangeText={setCode}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          maxLength={6}
        />
        <TextField
          label="Nouveau mot de passe"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
          textContentType="newPassword"
          hint="10 caractères au moins, majuscules, minuscules et chiffres"
        />
        <AppText variant="caption" tone="muted">
          Ton budget reste chiffré sur tes appareils : rien n’est perdu. Un appareil déjà connecté
          adaptera la synchronisation au nouveau mot de passe (et te donnera un nouveau code de
          secours) ; sans autre appareil, garde ton code de secours sous la main.
        </AppText>
        {error ? <Banner tone="bad" title={error} /> : null}
        <Button
          kind="primary"
          label="Changer le mot de passe"
          busy={busy}
          onPress={() => {
            if (!strongEnough(password)) {
              setError('10 caractères au moins, avec majuscules, minuscules et chiffres.');
              return;
            }
            void run(() => resetPassword(email, code, password)).then(step => step && onStep(step));
          }}
        />
        <Button kind="ghost" label="Retour" onPress={onBack} />
      </Stack>
    </Card>
  );
}
