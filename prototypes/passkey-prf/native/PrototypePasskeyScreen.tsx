/**
 * PROTOTYPE test screen (docs/PROTOTYPE_PASSKEY_PRF.md § Protocole appareils). Not routed in the app: on a
 * throwaway branch, copy the native module into modules/ and add a one-line route
 * `app/prototype-passkey.tsx`: `export { default } from '../prototypes/passkey-prf/native/PrototypePasskeyScreen';`
 *
 * Fictitious data only: a random RK is sealed, and only fingerprints are displayed.
 */
import { getRandomBytes } from 'expo-crypto';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  demoCreationJson,
  demoOpen,
  demoRequestJson,
  demoSeal,
  demoSealCredentialId,
  fingerprint,
} from '../src/demo';
import { readPrfResponse } from '../src/webauthnJson';
import { createPasskeyJson, getPasskeyJson, isPasskeyModuleAvailable } from './moni-passkey';

/** Test relying party (never the production one): serves the page, assetlinks.json and the AASA file. */
const RP_ID = 'prf-test.ydeloustal.fr';

const describe = (error: unknown): string => {
  const { code, message } = error as { code?: string; message?: string };
  return `${code ?? 'Erreur'} : ${message ?? String(error)}`;
};

export default function PrototypePasskeyScreen() {
  const [log, setLog] = useState<string[]>([]);
  const [seal, setSeal] = useState('');
  const add = (line: string) =>
    setLog(previous => [`${new Date().toLocaleTimeString()} ${line}`, ...previous]);

  const create = async () => {
    try {
      const response = await createPasskeyJson(demoCreationJson(RP_ID, getRandomBytes));
      const credential = readPrfResponse(response);
      add(
        `Passkey créée, id ${fingerprint(credential.credentialId)}, prf.enabled=${String(credential.prfEnabled)}, ` +
          `résultat PRF à la création : ${credential.prfFirst ? fingerprint(credential.prfFirst) : 'aucun'}`,
      );
      if (credential.prfFirst) {
        const sealed = demoSeal(credential, getRandomBytes);
        setSeal(sealed.seal);
        add(`RK fictive scellée, empreinte RK ${sealed.recoveryKeyFingerprint}`);
      } else {
        add('Pas de PRF à la création : utiliser « Authentifier et sceller ».');
      }
    } catch (error) {
      add(describe(error));
    }
  };

  /** Without a seal: any passkey of this RP (discoverable), then seal. With a seal: that passkey, then open. */
  const authenticate = async () => {
    try {
      const credentialIds = seal ? [demoSealCredentialId(seal)] : [];
      const response = await getPasskeyJson(demoRequestJson(RP_ID, getRandomBytes, credentialIds));
      const credential = readPrfResponse(response);
      add(
        `Authentifié, id ${fingerprint(credential.credentialId)}, ` +
          `empreinte PRF ${credential.prfFirst ? fingerprint(credential.prfFirst) : 'AUCUNE (PRF non pris en charge)'}`,
      );
      if (seal) {
        add(`Ouverture réussie, empreinte RK ${demoOpen(seal, response)}`);
      } else {
        const sealed = demoSeal(credential, getRandomBytes);
        setSeal(sealed.seal);
        add(`RK fictive scellée, empreinte RK ${sealed.recoveryKeyFingerprint}`);
      }
    } catch (error) {
      add(describe(error));
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Prototype passkey PRF</Text>
      <Text>
        Module natif : {isPasskeyModuleAvailable() ? 'présent' : 'absent ou OS trop ancien'}
      </Text>
      <Text>rpId : {RP_ID}</Text>
      <View style={styles.row}>
        <Pressable style={styles.button} onPress={create}>
          <Text>Créer une passkey</Text>
        </Pressable>
        <Pressable style={styles.button} onPress={authenticate}>
          <Text>{seal ? 'Authentifier et ouvrir' : 'Authentifier et sceller'}</Text>
        </Pressable>
      </View>
      <Text>Scellé (à copier vers l’autre appareil, ou coller ici) :</Text>
      <TextInput
        style={styles.input}
        multiline
        value={seal}
        onChangeText={setSeal}
        autoCapitalize="none"
        autoCorrect={false}
      />
      {log.map((line, index) => (
        <Text key={index} style={styles.log} selectable>
          {line}
        </Text>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 8 },
  title: { fontSize: 20, fontWeight: '600' },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  button: { padding: 12, borderWidth: 1, borderRadius: 8 },
  input: { borderWidth: 1, borderRadius: 8, minHeight: 80, padding: 8, fontFamily: 'monospace' },
  log: { fontFamily: 'monospace', fontSize: 12 },
});
