/**
 * From OCR lines to a pre-filled expense: store name, amount, date, category, possible duplicates.
 * Pure: no React, no clock, no storage. "Learning" uses the user's own operations (a store already
 * entered with a category gets that category again), so nothing new is stored.
 */
import type { Category, Tx } from '@/types/domain';
import { daysBetween, isDay, type Day } from '@/utils/dates';
import type { Cents } from '@/utils/money';
import { normalize, readDate, readTotal, type Guess, type Reading, type TextLine } from './receipt';

/** Known French stores and services → default category id (used only if that category exists). */
const BRANDS: { pattern: RegExp; name: string; categoryId: string }[] = [
  { pattern: /\bCARREFOUR\b/, name: 'Carrefour', categoryId: 'alimentation' },
  { pattern: /\bE\.? ?LECLERC\b|\bLECLERC\b/, name: 'E.Leclerc', categoryId: 'alimentation' },
  { pattern: /\bAUCHAN\b/, name: 'Auchan', categoryId: 'alimentation' },
  { pattern: /\bLIDL\b/, name: 'Lidl', categoryId: 'alimentation' },
  { pattern: /\bALDI\b/, name: 'Aldi', categoryId: 'alimentation' },
  { pattern: /\bINTERMARCHE\b/, name: 'Intermarché', categoryId: 'alimentation' },
  {
    pattern: /\b(SUPER|HYPER|SYSTEME) U\b|\bU EXPRESS\b/,
    name: 'Super U',
    categoryId: 'alimentation',
  },
  { pattern: /\bMONOPRIX\b/, name: 'Monoprix', categoryId: 'alimentation' },
  { pattern: /\bFRANPRIX\b/, name: 'Franprix', categoryId: 'alimentation' },
  {
    pattern: /\bGEANT CASINO\b|\bCASINO SHOP\b|\bCASINO\b/,
    name: 'Casino',
    categoryId: 'alimentation',
  },
  { pattern: /\bNETTO\b/, name: 'Netto', categoryId: 'alimentation' },
  { pattern: /\bCORA\b/, name: 'Cora', categoryId: 'alimentation' },
  { pattern: /\bGRAND FRAIS\b/, name: 'Grand Frais', categoryId: 'alimentation' },
  { pattern: /\bPICARD\b/, name: 'Picard', categoryId: 'alimentation' },
  { pattern: /\bBIOCOOP\b/, name: 'Biocoop', categoryId: 'alimentation' },
  { pattern: /\bBOULANGERIE\b/, name: 'Boulangerie', categoryId: 'alimentation' },
  {
    pattern: /\bTOTAL ?ENERGIES\b|\bTOTAL ACCESS\b/,
    name: 'TotalEnergies',
    categoryId: 'transport',
  },
  { pattern: /\bESSO\b/, name: 'Esso', categoryId: 'transport' },
  { pattern: /\bSHELL\b/, name: 'Shell', categoryId: 'transport' },
  { pattern: /\bSNCF\b|\bTGV INOUI\b|\bOUIGO\b/, name: 'SNCF', categoryId: 'transport' },
  { pattern: /\bRATP\b/, name: 'RATP', categoryId: 'transport' },
  { pattern: /\bUBER\b/, name: 'Uber', categoryId: 'transport' },
  { pattern: /\bBLABLACAR\b/, name: 'BlaBlaCar', categoryId: 'transport' },
  { pattern: /\bPHARMACIE\b/, name: 'Pharmacie', categoryId: 'sante' },
  { pattern: /\bDECATHLON\b/, name: 'Decathlon', categoryId: 'sante' },
  { pattern: /\bMC ?DONALD'?S?\b/, name: 'McDonald’s', categoryId: 'loisirs' },
  { pattern: /\bBURGER KING\b/, name: 'Burger King', categoryId: 'loisirs' },
  { pattern: /\bKFC\b/, name: 'KFC', categoryId: 'loisirs' },
  { pattern: /\bSTARBUCKS\b/, name: 'Starbucks', categoryId: 'loisirs' },
  { pattern: /\bFNAC\b/, name: 'Fnac', categoryId: 'loisirs' },
  { pattern: /\bDARTY\b/, name: 'Darty', categoryId: 'loisirs' },
  { pattern: /\bBOULANGER\b/, name: 'Boulanger', categoryId: 'loisirs' },
  { pattern: /\bIKEA\b/, name: 'IKEA', categoryId: 'loisirs' },
  { pattern: /\bACTION\b/, name: 'Action', categoryId: 'loisirs' },
  { pattern: /\bLEROY MERLIN\b/, name: 'Leroy Merlin', categoryId: 'logement' },
  { pattern: /\bCASTORAMA\b/, name: 'Castorama', categoryId: 'logement' },
  { pattern: /\bBOUYGUES TELECOM\b/, name: 'Bouygues Telecom', categoryId: 'abonnements' },
  { pattern: /\bSFR\b/, name: 'SFR', categoryId: 'abonnements' },
  { pattern: /\bFREE MOBILE\b/, name: 'Free Mobile', categoryId: 'abonnements' },
  { pattern: /\bORANGE\b/, name: 'Orange', categoryId: 'abonnements' },
];

/** Lines that are never the store name: greetings, legal mentions, addresses, phone, dates… */
const NOT_A_NAME =
  /BIENVENUE|MERCI|A BIENTOT|TICKET|FACTURE|DEVIS|RECU|CAISSE|SIRET|SIREN|TVA|\bTEL\b|TELEPHONE|WWW|HTTP|@|\bRUE\b|\bAVENUE\b|\bAV\b|\bBD\b|\bBOULEVARD\b|\bPLACE\b|\bROUTE\b|\bCHEMIN\b|\bZ\.?A\.?C?\b|\bCEDEX\b|\b\d{5}\b|\bDATE\b|\bHEURE\b|\bCLIENT\b|\bMAGASIN\b|\bCOPIE\b|\bDUPLICATA\b/;

/** "CARREFOUR MARKET 0123" → "CARREFOUR MARKET": the key used to recognise a store between receipts. */
export function merchantKey(name: string): string {
  return normalize(name)
    .replace(/\bN ?[°º] ?\d+/g, ' ')
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\b\d+\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const titleCase = (text: string): string =>
  text
    .toLowerCase()
    .replace(
      /(^|[\s'’-])(\p{L})/gu,
      (_, sep: string, letter: string) => sep + letter.toUpperCase(),
    );

/** Store name: a known brand anywhere on the receipt, otherwise the first meaningful line near the top. */
export function guessMerchant(lines: readonly TextLine[]): Guess<string> | null {
  for (let i = 0; i < lines.length; i++) {
    const text = normalize(lines[i]!.text);
    const brand = BRANDS.find(b => b.pattern.test(text));
    if (brand) return { value: brand.name, confidence: 'high', line: i };
  }
  // The name is printed first; only the first lines are considered (lines are in reading order).
  const top = [...lines.keys()].sort((a, b) => lines[a]!.box[1] - lines[b]!.box[1]).slice(0, 6);
  for (const i of top) {
    const raw = lines[i]!.text.trim();
    const text = normalize(raw);
    const letters = text.replace(/[^A-Z]/g, '').length;
    if (letters < 3 || letters < text.replace(/\s/g, '').length / 2 || NOT_A_NAME.test(text))
      continue;
    return {
      value: titleCase(raw.replace(/\s+/g, ' ')).slice(0, 40),
      confidence: 'medium',
      line: i,
    };
  }
  return null;
}

/**
 * Category for a store: the one the user gave last time for the same store (their own history wins),
 * else the default category of a known brand, else null (the form keeps its default).
 */
export function suggestCategory(
  merchant: string,
  txs: readonly Tx[],
  categories: readonly Category[],
): string | null {
  const exists = (id: string | null): id is string => !!id && categories.some(c => c.id === id);
  const key = merchantKey(merchant);
  if (key) {
    const past = txs
      .filter(t => t.kind === 'exp' && exists(t.categoryId) && merchantKey(t.name) === key)
      .sort((a, b) => (a.date < b.date ? 1 : -1));
    if (past[0]) return past[0].categoryId;
  }
  const brand = BRANDS.find(b => b.pattern.test(normalize(merchant)));
  return brand && exists(brand.categoryId) ? brand.categoryId : null;
}

/** Expenses already entered that look like this receipt: same amount, within 2 days. */
export function findDuplicates(amount: Cents, date: Day | null, txs: readonly Tx[]): Tx[] {
  return txs.filter(
    t =>
      t.kind === 'exp' &&
      t.amount === amount &&
      (date === null || Math.abs(daysBetween(t.date, date)) <= 2),
  );
}

export interface ScanDraft {
  merchant: Guess<string> | null;
  amount: Guess<Cents> | null;
  date: Guess<Day> | null;
  /** Amount paid with its alternatives (`amount` is `amounts.best`). */
  amounts: Reading<Cents>;
  /** Purchase date with its alternatives (`date` is `dates.best`). */
  dates: Reading<Day>;
  categoryId: string | null;
  duplicates: Tx[];
  /** The raw text, for the "what was read" section. */
  text: string[];
}

/** Everything Moni can pre-fill from one receipt, invoice or screenshot. */
export function buildDraft(
  lines: readonly TextLine[],
  context: { txs: readonly Tx[]; categories: readonly Category[]; today: Day },
): ScanDraft {
  const merchant = guessMerchant(lines);
  const amounts = readTotal(lines);
  const dates = readDate(lines, context.today);
  const amount = amounts.best;
  const date = dates.best;
  return {
    merchant,
    amount,
    date,
    amounts,
    dates,
    categoryId: merchant ? suggestCategory(merchant.value, context.txs, context.categories) : null,
    duplicates: amount ? findDuplicates(amount.value, date?.value ?? null, context.txs) : [],
    text: lines.map(l => l.text),
  };
}

// --- Hand-over to the operation form ---------------------------------------------------------------

/** A value found on the receipt, as shown to the user to pick from. */
export interface Found<T> {
  value: T;
  /** What it was read as: "Total à payer", "Paiement", "Date du ticket"… */
  label: string;
  /** The receipt line it comes from, as read (shortened). */
  source: string;
}

/** What the form needs to let the user check and correct the scan. */
export interface ScanHints {
  amounts: Found<Cents>[];
  dates: Found<Day>[];
  /** Pre-fill the amount: one clear answer. Otherwise the user picks one of `amounts`. */
  amountSure: boolean;
  /** Pre-fill the date: one clear answer. Otherwise the form keeps today and offers `dates`. */
  dateSure: boolean;
}

const sure = <T>(r: Reading<T>) => !!r.best && !r.ambiguous && r.best.confidence !== 'low';
const source = (text: string | undefined) => {
  const t = (text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > 60 ? `${t.slice(0, 59)}…` : t;
};

export function scanHints(draft: ScanDraft): ScanHints {
  return {
    amounts: draft.amounts.candidates.map(c => ({
      value: c.value,
      label: c.label,
      source: source(draft.text[c.line]),
    })),
    dates: draft.dates.candidates.map(c => ({
      value: c.value,
      label: c.label,
      source: source(draft.text[c.line]),
    })),
    amountSure: sure(draft.amounts),
    dateSure: sure(draft.dates),
  };
}

/** Compact JSON for a route parameter. */
export function encodeHints(hints: ScanHints): string {
  return JSON.stringify(hints);
}

const isFound = (f: unknown): f is { value: unknown; label: string; source: string } =>
  !!f &&
  typeof f === 'object' &&
  typeof (f as Found<unknown>).label === 'string' &&
  typeof (f as Found<unknown>).source === 'string';

/** Reads hints back from a route parameter; anything malformed is dropped. */
export function decodeHints(raw: string | undefined): ScanHints | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter(isFound) : []);
  return {
    amounts: list(d.amounts).filter(
      (f): f is Found<Cents> => Number.isSafeInteger(f.value) && (f.value as number) > 0,
    ),
    dates: list(d.dates).filter((f): f is Found<Day> => isDay(f.value)),
    amountSure: d.amountSure === true,
    dateSure: d.dateSure === true,
  };
}
