/**
 * Scan a receipt, an invoice or a screenshot: take a photo, pick an image or import a PDF,
 * read it on the device, then open the operation form pre-filled with what was found.
 * The picked file is a temporary copy, deleted right after reading.
 */
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import { AppText, Banner, Button, closeModal, ModalScreen, ProgressBar } from '@/components';
import { useBudget } from '@/hooks/useBudget';
import { useToday } from '@/hooks/useToday';
import { space } from '@/theme';
import { centsToInput } from '@/utils/money';
import {
  isOcrAvailable,
  recognizeImage,
  recognizePdf,
  type OcrResult,
  type OcrSource,
} from '../../../../modules/moni-ocr';
import { buildDraft } from '../domain/draft';

type Status =
  | { kind: 'idle' }
  | { kind: 'reading'; step: 'loading' | 'reading'; progress: number }
  | { kind: 'error'; message: string };

interface Picked extends OcrSource {
  pdf: boolean;
}

/** Temporary copies made by the pickers on iOS/Android: deleted once read. */
function discard(picked: Picked) {
  if (Platform.OS === 'web') return;
  try {
    const file = new File(picked.uri);
    if (file.exists) file.delete();
  } catch {
    // Not a file we own (e.g. a content:// URI): nothing to clean.
  }
}

export function ScanScreen() {
  const state = useBudget();
  const today = useToday();
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const busy = status.kind === 'reading';
  const close = () => closeModal('/operations');

  async function read(picked: Picked) {
    setStatus({ kind: 'reading', step: 'reading', progress: 0 });
    let result: OcrResult;
    try {
      const onProgress = (step: 'loading' | 'reading', progress: number) =>
        setStatus({ kind: 'reading', step, progress });
      result = await (picked.pdf
        ? recognizePdf(picked, onProgress)
        : recognizeImage(picked, onProgress));
    } catch (e) {
      setStatus({
        kind: 'error',
        message:
          e instanceof Error && e.message
            ? `Lecture impossible : ${e.message}`
            : 'Lecture impossible. Essaie avec une autre image.',
      });
      return;
    } finally {
      discard(picked);
    }

    const draft = buildDraft(result.lines, {
      txs: state.txs,
      categories: state.categories,
      today,
    });
    if (!draft.amount && !draft.merchant && !draft.date) {
      setStatus({
        kind: 'error',
        message:
          'Aucun texte lisible. Prends la photo bien à plat, avec de la lumière, le ticket entier dans le cadre.',
      });
      return;
    }
    setStatus({ kind: 'idle' });
    router.replace({
      pathname: '/operation',
      params: {
        source: 'tx',
        kind: 'exp',
        scan: '1',
        name: draft.merchant?.value ?? '',
        amount: draft.amount ? centsToInput(draft.amount.value) : '',
        date: draft.date?.value ?? '',
        categoryId: draft.categoryId ?? '',
        // Fields to double-check: not found, or found with low confidence.
        check: [
          !draft.merchant || draft.merchant.confidence !== 'high' ? 'name' : '',
          !draft.amount || draft.amount.confidence === 'low' ? 'amount' : '',
          !draft.date || draft.date.confidence === 'low' ? 'date' : '',
        ]
          .filter(Boolean)
          .join(','),
      },
    });
  }

  async function takePhoto() {
    if (Platform.OS !== 'web') {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setStatus({
          kind: 'error',
          message:
            'Moni n’a pas accès à l’appareil photo. Autorise-le dans les réglages du téléphone, ou importe une image.',
        });
        return;
      }
    }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.9 });
    const asset = result.canceled ? undefined : result.assets[0];
    if (asset) await read({ uri: asset.uri, file: asset.file, pdf: false });
  }

  async function pickImage() {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.9,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (asset) await read({ uri: asset.uri, file: asset.file, pdf: false });
  }

  async function pickFile() {
    const result = await DocumentPicker.getDocumentAsync({
      type: ['application/pdf', 'image/*'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return;
    const pdf = asset.mimeType === 'application/pdf' || asset.name.toLowerCase().endsWith('.pdf');
    await read({ uri: asset.uri, file: asset.file, pdf });
  }

  const run = (action: () => Promise<void>) => () => {
    setStatus({ kind: 'idle' });
    action().catch(e =>
      setStatus({ kind: 'error', message: e instanceof Error ? e.message : String(e) }),
    );
  };

  return (
    <ModalScreen title="Scanner un ticket" onClose={close}>
      <AppText tone="ink2">
        Ticket de caisse, facture, devis ou capture d’écran : Moni lit le montant, la date et le
        magasin, puis tu vérifies avant d’enregistrer.
      </AppText>

      {isOcrAvailable ? (
        <View style={{ gap: space.md }}>
          <Button
            kind="primary"
            icon="camera"
            label="Prendre une photo"
            onPress={run(takePhoto)}
            disabled={busy}
            testID="scan-camera"
          />
          <Button
            icon="upload"
            label="Choisir une image"
            onPress={run(pickImage)}
            disabled={busy}
            testID="scan-image"
          />
          <Button
            icon="file"
            label="Importer un PDF ou un fichier"
            onPress={run(pickFile)}
            disabled={busy}
            testID="scan-file"
          />
        </View>
      ) : (
        <Banner tone="warn" title="Lecture indisponible">
          Cette version de l’app ne contient pas le module de lecture. Mets l’app à jour, ou saisis
          l’opération à la main.
        </Banner>
      )}

      {status.kind === 'reading' ? (
        <View style={{ gap: space.sm }} accessibilityLiveRegion="polite">
          <AppText>
            {status.step === 'loading'
              ? 'Préparation de la lecture (la première fois seulement)…'
              : 'Lecture en cours…'}
          </AppText>
          {Platform.OS === 'web' ? (
            <ProgressBar value={status.progress * 100} label="Avancement de la lecture" />
          ) : null}
        </View>
      ) : null}
      {status.kind === 'error' ? (
        <Banner tone="bad" title="Pas de chance">
          {status.message}
        </Banner>
      ) : null}

      <AppText variant="caption" tone="muted">
        La lecture se fait sur ton appareil, sans connexion. L’image n’est pas conservée.
      </AppText>
    </ModalScreen>
  );
}
