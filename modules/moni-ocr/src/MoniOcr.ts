import { requireOptionalNativeModule } from 'expo';
import {
  MAX_PDF_PAGES,
  type OcrOptions,
  type OcrProgress,
  type OcrResult,
  type OcrSource,
} from './MoniOcr.types';

/** A second reading with another layout only exists on the web (Tesseract). */
export const hasSecondLayout = false;

interface MoniOcrNative {
  recognize(uri: string): Promise<OcrResult>;
  recognizePdf(uri: string, maxPages: number): Promise<OcrResult>;
}

// null in Expo Go: the module needs a development or store build.
const native = requireOptionalNativeModule<MoniOcrNative>('MoniOcr');

export const isOcrAvailable = native !== null;

const unavailable = () => Promise.reject(new Error('OCR indisponible dans cette version de l’app'));

/** Reads the text of a local image (file:// or content:// URI), entirely on the device. */
export function recognizeImage(
  source: OcrSource,
  _onProgress?: OcrProgress,
  _options?: OcrOptions,
): Promise<OcrResult> {
  return native ? native.recognize(source.uri) : unavailable();
}

/** Reads the first pages of a local PDF, entirely on the device. */
export function recognizePdf(source: OcrSource, _onProgress?: OcrProgress): Promise<OcrResult> {
  return native ? native.recognizePdf(source.uri, MAX_PDF_PAGES) : unavailable();
}
