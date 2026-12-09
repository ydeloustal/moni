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
  hasSecondLayout,
  isOcrAvailable,
  recognizeImage,
  recognizePdf,
  type OcrResult,
  type OcrSource,
} from '../../../../modules/moni-ocr';
import { buildDraft, encodeHints, scanHints, type ScanDraft } from '../domain/draft';

type Status =
  | { kind: 'idle' }
  | { kind: 'reading'; step: 'loading' | 'reading'; progress: number; second: boolean }
  | { kind: 'error'; title: string; message: string }
  /** Text was read but no amount: retry, or go on and type it. */
  | { kind: 'weak'; draft: ScanDraft };

/** On Android the picker can crop and rotate freely (on iOS its crop is a fixed square). */
const canCrop = Platform.OS === 'android';

const TIPS =
  'Pose le ticket à plat, bien éclairé et sans ombre, cadre-le en entier et tiens le téléphone parallèle au ticket.';

/** A message the user can act on, whatever the engine said. */
function readError(e: unknown, pdf: boolean): { title: string; message: string } {
  const code = (e as { code?: unknown } | null)?.code;
  const text = e instanceof Error ? e.message : '';
  if (code === 'E_PDF' || (pdf && !code)) {
    return {
      title: 'PDF illisible',
      message:
        'Ce PDF n’a pas pu être ouvert (protégé par un mot de passe ou abîmé ?). Essaie une capture d’écran de la facture.',
    };
  }
  if (code === 'E_IMAGE' || /illisible|decode|image/i.test(text)) {
    return {
      title: 'Image illisible',
      message: 'Ce fichier n’a pas pu être ouvert. Essaie une photo au format JPEG ou PNG.',
    };
  }
  if (Platform.OS === 'web' && /worker|wasm|load|fetch|network/i.test(text)) {
    return {
      title: 'Lecture indisponible',
      message:
        'Le moteur de lecture n’a pas pu démarrer. Recharge la page puis réessaie ; s’il manque, ouvre une fois Moni avec une connexion pour qu’il soit mis en cache.',
    };
  }
  return { title: 'Lecture impossible', message: `La lecture a échoué. ${TIPS}` };
}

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
    setStatus({ kind: 'reading', step: 'reading', progress: 0, second: false });
    const context = { txs: state.txs, categories: state.categories, today };
    let draft: ScanDraft;
    try {
      const onProgress = (second: boolean) => (step: 'loading' | 'reading', progress: number) =>
        setStatus({ kind: 'reading', step, progress, second });
      const result: OcrResult = await (picked.pdf
        ? recognizePdf(picked, onProgress(false))
        : recognizeImage(picked, onProgress(false)));
      draft = buildDraft(result.lines, context);
      // Web: a hard photo (crumpled, shadowed) reads differently with another layout. When the
      // first reading leaves something unsure, a second one is merged in: the same total read
      // twice, or next to its card payment, becomes certain.
      const hints = scanHints(draft);
      if (
        hasSecondLayout &&
        !picked.pdf &&
        result.lines.length &&
        (!hints.amountSure || !hints.dateSure || !draft.merchant)
      ) {
        const second = await recognizeImage(picked, onProgress(true), {
          layout: 'auto',
          quarterTurns: result.quarterTurns,
        });
        draft = buildDraft([...result.lines, ...second.lines], context);
      }
    } catch (e) {
      setStatus({ kind: 'error', ...readError(e, picked.pdf) });
      return;
    } finally {
      discard(picked);
    }

    if (!draft.text.length) {
      setStatus({ kind: 'error', title: 'Aucun texte trouvé', message: TIPS });
      return;
    }
    if (!draft.amount) {
      setStatus({ kind: 'weak', draft });
      return;
    }
    openForm(draft);
  }

  function openForm(draft: ScanDraft) {
    setStatus({ kind: 'idle' });
    const hints = scanHints(draft);
    router.replace({
      pathname: '/operation',
      params: {
        source: 'tx',
        kind: 'exp',
        scan: '1',
        name: draft.merchant?.value ?? '',
        // An uncertain amount is not pre-filled: the user picks it among those found.
        amount: hints.amountSure && draft.amount ? centsToInput(draft.amount.value) : '',
        date: hints.dateSure ? (draft.date?.value ?? '') : '',
        categoryId: draft.categoryId ?? '',
        hints: encodeHints(hints),
        // Fields to double-check: not found, or found with low confidence.
        check: [
          !draft.merchant || draft.merchant.confidence !== 'high' ? 'name' : '',
          !hints.amountSure ? 'amount' : '',
          !hints.dateSure ? 'date' : '',
        ]
          .filter(Boolean)
          .join(','),
      },
    });
  }

  async function takePhoto(crop = false) {
    if (Platform.OS !== 'web') {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setStatus({
          kind: 'error',
          title: 'Appareil photo inaccessible',
          message:
            'Moni n’a pas accès à l’appareil photo. Autorise-le dans les réglages du téléphone, ou importe une image.',
        });
        return;
      }
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 1,
      allowsEditing: crop && canCrop,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (asset) await read({ uri: asset.uri, file: asset.file, pdf: false });
  }

  async function pickImage(crop = false) {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 1,
      allowsEditing: crop && canCrop,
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
    action().catch(e => setStatus({ kind: 'error', ...readError(e, false) }));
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
            onPress={run(() => takePhoto())}
            disabled={busy}
            testID="scan-camera"
          />
          <Button
            icon="upload"
            label="Choisir une image"
            onPress={run(() => pickImage())}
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
              : status.second
                ? 'Seconde lecture pour vérifier…'
                : 'Lecture en cours…'}
          </AppText>
          {Platform.OS === 'web' ? (
            <ProgressBar value={status.progress * 100} label="Avancement de la lecture" />
          ) : null}
        </View>
      ) : null}
      {status.kind === 'error' || status.kind === 'weak' ? (
        <View style={{ gap: space.md }}>
          {status.kind === 'error' ? (
            <Banner tone="bad" title={status.title}>
              {status.message}
            </Banner>
          ) : (
            <Banner tone="warn" title="Aucun montant trouvé">
              {`Le texte a été lu, mais pas le total. ${TIPS}`}
            </Banner>
          )}
          {isOcrAvailable && canCrop ? (
            <Button
              icon="camera"
              label="Reprendre et recadrer la photo"
              onPress={run(() => takePhoto(true))}
              testID="scan-retry-crop"
            />
          ) : null}
          {isOcrAvailable && canCrop ? (
            <Button
              icon="upload"
              label="Recadrer une image"
              onPress={run(() => pickImage(true))}
              testID="scan-image-crop"
            />
          ) : null}
          {status.kind === 'weak' ? (
            <Button
              kind="ghost"
              label="Continuer et saisir le montant"
              onPress={() => openForm(status.draft)}
              testID="scan-continue"
            />
          ) : null}
        </View>
      ) : null}

      <AppText variant="caption" tone="muted">
        La lecture se fait sur ton appareil, sans connexion. L’image n’est pas conservée.
      </AppText>
    </ModalScreen>
  );
}
