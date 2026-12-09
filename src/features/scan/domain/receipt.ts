/**
 * Receipt extraction from OCR lines: amount paid and date.
 * Pure: no React, no clock, no storage.
 */
import type { Day } from '@/utils/dates';
import type { Cents } from '@/utils/money';

export interface TextLine {
  text: string;
  /** [x, y, width, height], top-left origin. */
  box: [number, number, number, number];
}

export type Confidence = 'high' | 'medium' | 'low';

export interface Guess<T> {
  value: T;
  confidence: Confidence;
  /** Index of the line the value was read from. */
  line: number;
}

/** Uppercase, no accents, OCR look-alikes fixed inside numbers ("12,5O" → "12,50"). */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/Œ/g, 'OE')
    .replace(/Æ/g, 'AE')
    .replace(/(?<=\d[.,]?)[O]|[O](?=[.,]?\d)/g, '0')
    .replace(/\s+/g, ' ')
    .trim();
}

// "12,50" "1 234,56" "1.234,56" "12.50" "-3,20". Two decimals required: avoids quantities and codes.
const AMOUNT = /(-?)(\d{1,3}(?:[ .]\d{3})+|\d+)\s?[,.]\s?(\d{2})(?![\d%])/g;

/** Every amount of a line, in cents, in reading order (negative amounts kept as negative). */
export function amountsIn(text: string): Cents[] {
  const out: Cents[] = [];
  for (const m of normalize(text).matchAll(AMOUNT)) {
    const euros = Number(m[2]!.replace(/[ .]/g, ''));
    const cents = euros * 100 + Number(m[3]);
    out.push(m[1] ? -cents : cents);
  }
  return out;
}

/** Score of a line as the "amount paid" label; 0 = not a total line. */
function totalScore(text: string): number {
  const t = normalize(text);
  if (
    /SOUS[- ]?TOTAL|\bHT\b|\bTVA\b|RENDU|REMISE|ECONOMI|FIDELITE|POINTS|TOTAL ARTICLES?/.test(t)
  ) {
    return 0;
  }
  if (/NET A PAYER|A PAYER|TOTAL TTC|MONTANT TTC/.test(t)) return 3;
  if (/\bTOTAL\b/.test(t)) return 2;
  if (/\b(CB|CARTE|CARTE BANCAIRE|VISA|MASTERCARD|PAIEMENT|ESPECES)\b/.test(t)) return 1;
  return 0;
}

/** Amount written to the right of a label line, on the same visual row (columns read as separate lines). */
function amountOnSameRow(lines: readonly TextLine[], index: number): Cents | undefined {
  const [x, y, w, h] = lines[index]!.box;
  const center = y + h / 2;
  let best: { amount: Cents; dx: number } | undefined;
  lines.forEach((other, i) => {
    if (i === index) return;
    const [ox, oy, , oh] = other.box;
    if (ox < x + w * 0.5 || Math.abs(oy + oh / 2 - center) > Math.max(h, oh) * 0.6) return;
    const amount = amountsIn(other.text).at(-1);
    if (amount !== undefined && (!best || ox - x < best.dx)) best = { amount, dx: ox - x };
  });
  return best?.amount;
}

/** Best guess of the amount paid, or null when the text holds no amount at all. */
export function guessTotal(lines: readonly TextLine[]): Guess<Cents> | null {
  let best: { amount: Cents; score: number; line: number } | undefined;
  lines.forEach((line, i) => {
    const score = totalScore(line.text);
    if (score === 0) return;
    const amount = amountsIn(line.text).at(-1) ?? amountOnSameRow(lines, i);
    if (amount === undefined || amount <= 0) return;
    if (!best || score > best.score || (score === best.score && amount > best.amount)) {
      best = { amount, score, line: i };
    }
  });
  if (best) {
    return { value: best.amount, confidence: best.score >= 2 ? 'high' : 'medium', line: best.line };
  }
  // Fallback: the largest amount on the receipt.
  let max: Guess<Cents> | null = null;
  lines.forEach((line, i) => {
    for (const amount of amountsIn(line.text)) {
      if (amount > 0 && (!max || amount > max.value))
        max = { value: amount, confidence: 'low', line: i };
    }
  });
  return max;
}

const NUMERIC_DATE = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/;
const MONTHS = [
  'JANV',
  'FEVR',
  'MARS',
  'AVR',
  'MAI',
  'JUIN',
  'JUIL',
  'AOUT',
  'SEPT',
  'OCT',
  'NOV',
  'DEC',
];
// "21 NOV 2026", "21 novembre 2026", "3 févr. 26" (normalized: no accents, uppercase).
const WORD_DATE =
  /\b(\d{1,2}) (JANV|JAN|FEVR|FEV|MARS|MAR|AVR|MAI|JUIN|JUIL|AOUT|SEPT|SEP|OCT|NOV|DEC)[A-Z]*\.? (\d{4}|\d{2})\b/;
const MONTH_ALIASES: Record<string, string> = {
  JAN: 'JANV',
  FEV: 'FEVR',
  MAR: 'MARS',
  SEP: 'SEPT',
};

function toDay(day: number, month: number, yearText: string): Day | null {
  const year = yearText.length === 2 ? 2000 + Number(yearText) : Number(yearText);
  if (day < 1 || day > 31 || month < 1 || month > 12 || year < 2000 || year > 2099) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}`;
}

/**
 * First plausible date (day/month/year, French order). With `today`, a date in the future
 * (a misread, or a due date) is only kept when no past date exists, with a low confidence.
 */
export function guessDate(lines: readonly TextLine[], today?: Day): Guess<Day> | null {
  let future: Guess<Day> | null = null;
  for (let i = 0; i < lines.length; i++) {
    const text = normalize(lines[i]!.text);
    const candidates: (Day | null)[] = [];
    for (const m of text.matchAll(new RegExp(NUMERIC_DATE, 'g'))) {
      candidates.push(toDay(Number(m[1]), Number(m[2]), m[3]!));
    }
    for (const m of text.matchAll(new RegExp(WORD_DATE, 'g'))) {
      const month = MONTHS.indexOf(MONTH_ALIASES[m[2]!] ?? m[2]!) + 1;
      candidates.push(toDay(Number(m[1]), month, m[3]!));
    }
    for (const day of candidates) {
      if (!day) continue;
      if (today && day > today) {
        future ??= { value: day, confidence: 'low', line: i };
        continue;
      }
      return { value: day, confidence: 'high', line: i };
    }
  }
  return future;
}
