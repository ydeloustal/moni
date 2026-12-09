/**
 * Receipt extraction from OCR lines: amount paid and date, each with ranked alternatives.
 * Pure: no React, no clock, no storage.
 *
 * Amount: every amount of the receipt is tied to the label that introduces it on the same line
 * ("TOTAL TTC 23,40 dont TVA 2,10": 23,40 → TOTAL TTC, 2,10 → TVA), or to a label alone on its
 * row when the amount is printed in a separate column. Labels say what an amount is: to pay,
 * total, card payment, cash given, change, VAT, subtotal… Candidates are then ranked; a card
 * payment equal to the total confirms it, cash given minus change gives it back.
 */
import type { Day } from '@/utils/dates';
import type { Cents } from '@/utils/money';

export interface TextLine {
  text: string;
  /** [x, y, width, height], top-left origin. */
  box: [number, number, number, number];
  /** 0–1 when the OCR engine gives one (0 can mean "no estimate"). */
  confidence?: number;
}

export type Confidence = 'high' | 'medium' | 'low';

export interface Guess<T> {
  value: T;
  confidence: Confidence;
  /** Index of the line the value was read from. */
  line: number;
}

/** One plausible value, with what it was read as ("Total TTC", "Carte bancaire"…). */
export interface Candidate<T> extends Guess<T> {
  label: string;
}

export interface Reading<T> {
  best: Guess<T> | null;
  /** Distinct values, most plausible first (best included), at most MAX_CANDIDATES. */
  candidates: Candidate<T>[];
  /** Another value is about as plausible as the best one: the user must choose. */
  ambiguous: boolean;
}

const MAX_CANDIDATES = 4;

// --- Normalisation ---------------------------------------------------------------------------------

/** Letters OCR engines read instead of digits, inside numbers. */
const LOOKALIKES: Record<string, string> = {
  O: '0',
  Q: '0',
  D: '0',
  I: '1',
  L: '1',
  '|': '1',
  '!': '1',
  S: '5',
  B: '8',
  Z: '2',
};
const LOOK = '0-9OQDILSBZ|!';
// A number with two decimals made of digits and look-alikes, not glued to a word.
const NUMBERISH = new RegExp(
  `(?<![A-Z0-9])([${LOOK}]{1,7})(\\s?[.,]\\s?)([${LOOK}]{2})(?![A-Z0-9])`,
  'g',
);
// A date made of digits and look-alikes ("2I/11/2O26").
const DATEISH = new RegExp(
  `(?<![A-Z0-9])([${LOOK}]{1,2})([/.-])([${LOOK}]{1,2})([/.-])([${LOOK}]{2,4})(?![A-Z0-9])`,
  'g',
);
const digits = (s: string) => s.replace(/[^0-9]/g, '').length;
const fixDigits = (s: string) => s.replace(/[OQDILSBZ|!]/g, c => LOOKALIKES[c] ?? c);

/**
 * Uppercase, no accents, OCR look-alikes fixed inside numbers ("12,5O" → "12,50", "2I/11/26" →
 * "21/11/26"), euro sign used as a decimal separator ("12€50" → "12,50 €").
 */
export function normalize(text: string): string {
  return (
    text
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toUpperCase()
      .replace(/Œ/g, 'OE')
      .replace(/Æ/g, 'AE')
      .replace(/[‚]/g, ',')
      .replace(/\s+/g, ' ')
      .trim()
      // "12€50", "12 € 50" (but not "12 € 50,00").
      .replace(/(\d)\s?€\s?(\d{2})(?![\d,.])/g, '$1,$2 €')
      .replace(NUMBERISH, (m, int: string, sep: string, dec: string) =>
        digits(int + dec) >= 2 ? fixDigits(int) + sep + fixDigits(dec) : m,
      )
      .replace(DATEISH, (m, d: string, s1: string, mo: string, s2: string, y: string) =>
        digits(d + mo + y) >= 4 ? [fixDigits(d), s1, fixDigits(mo), s2, fixDigits(y)].join('') : m,
      )
      // One decimal before a currency: "12,5 €" (the last digit was lost).
      .replace(/(\d[.,]\d)(?=\s?(?:€|EUR\b))/g, '$10')
  );
}

// --- Amounts ---------------------------------------------------------------------------------------

// "12,50" "1 234,56" "1.234,56" "12.50" "-3,20" "3,20-". Two decimals required: avoids quantities
// and codes. Not part of a date or a time ("21.11.26", "14.32.05"). A third decimal after a comma is
// the currency sign misread ("16,54€" → "16,546"), unless a unit follows ("0,546 KG").
const AMOUNT =
  /(?<![\d.,/:])(-\s?)?(\d{1,3}(?:[ .]\d{3})+|\d+)\s?([,.])\s?(\d{2})(\d)?(?![\d%]|[.,/:]\d)(\s?(?:KG|K|G|GR|L|ML|CL)\b)?(\s?-(?!\d))?/g;
/** Above this, a "number" is a reference or a phone number, not a receipt amount (1 000 000 €). */
const MAX_AMOUNT = 100_000_000;

interface AmountAt {
  cents: Cents;
  start: number;
}

function amountsAt(normalized: string): AmountAt[] {
  const out: AmountAt[] = [];
  for (const m of normalized.matchAll(AMOUNT)) {
    const [, minus, int, sep, dec, stray, unit, trailingMinus] = m;
    if (stray && (sep !== ',' || unit)) continue;
    const cents = Number(int!.replace(/[ .]/g, '')) * 100 + Number(dec);
    if (cents > MAX_AMOUNT) continue;
    out.push({ cents: minus || trailingMinus ? -cents : cents, start: m.index });
  }
  return out;
}

/** Every amount of a line, in cents, in reading order (negative amounts kept as negative). */
export function amountsIn(text: string): Cents[] {
  return amountsAt(normalize(text)).map(a => a.cents);
}

type Kind = 'due' | 'total' | 'payment' | 'cash' | 'change' | 'other';

interface LabelRule {
  re: RegExp;
  kind: Kind;
  label: string;
}

/**
 * Labels, most specific first: a match hides any later, overlapping one ("SOUS-TOTAL" hides
 * "TOTAL", "TOTAL TTC" hides "TOTAL").
 */
const LABELS: LabelRule[] = [
  { re: /SOUS ?[-–]? ?TOTAL|S ?\/ ?TOTAL|S\/T\b/g, kind: 'other', label: 'Sous-total' },
  {
    re: /\b(?:TOTAL|MONTANT|MT|BASE) ?(?:H\.?T\.?|TVA|T\.V\.A\.?)\b/g,
    kind: 'other',
    label: 'TVA ou HT',
  },
  {
    re: /\bTOTAL (?:DES )?(?:REMISES?|ECONOMIES?|AVANTAGES?|ARTICLES?|POINTS?)\b/g,
    kind: 'other',
    label: 'Total remises',
  },
  {
    re: /NET A PA[YVI]ER|(?:RESTE |TOTAL |MONTANT )?A (?:PA[YVI]ER|REGLER)|TOTAL T\.?T\.?C\.?|MONTANT T\.?T\.?C\.?|PRIX T\.?T\.?C\.?|TOTAL (?:EUR(?:OS?)?|€)|TOTAL DU\b|SOMME DUE|TOTAL TICKET|TOTAL GENERAL/g,
    kind: 'due',
    label: 'Total à payer',
  },
  {
    re: /\b(?:RENDU|A RENDRE|MONNAIE(?: RENDUE)?|RENDU MONNAIE)\b/g,
    kind: 'change',
    label: 'Monnaie rendue',
  },
  { re: /\bESPECES?\b|\bCASH\b/g, kind: 'cash', label: 'Espèces' },
  {
    re: /\bCARTE BANCAIRE\b|\bC\.?B\.?\b|\bCARTE\b|\bVISA\b|\bMASTERCARD\b|\bMAESTRO\b|\bAMEX\b|\bSANS CONTACT\b|\bCONTACTLESS\b|\bAPPLE PAY\b|\bGOOGLE PAY\b|\bPAIEMENT\b|\bREGLEMENT\b|\bDEBIT\b|\bPAYE\b|\bMONTANT\b|\bCHEQUE\b|\bTITRE[- ]RESTAURANT\b|\bTICKET[- ]RESTAURANT\b/g,
    kind: 'payment',
    label: 'Paiement',
  },
  { re: /\bTO[TI]A[L1I]\b/g, kind: 'total', label: 'Total' },
  {
    re: /\bT\.?V\.?A\.?\b|\bH\.?T\.?\b|\bREMISES?\b|\bECONOMI\w*|\bFIDELITE\b|\bPOINTS?\b|\bCAGNOTTE\b|\bAVANTAGE\w*|\bBON D.?ACHAT\b|\bNB\.? ?ART\w*|\bQTE\b|\bARRONDI\b|\bPOURBOIRE\b|\bDONT\b|\bSOLDE\b/g,
    kind: 'other',
    label: 'Autre',
  },
];

interface LabelAt {
  kind: Kind;
  label: string;
  start: number;
  end: number;
}

function labelsAt(normalized: string): LabelAt[] {
  const found: LabelAt[] = [];
  for (const rule of LABELS) {
    for (const m of normalized.matchAll(rule.re)) {
      const start = m.index;
      const end = start + m[0].length;
      if (found.some(f => start < f.end && end > f.start)) continue;
      found.push({ kind: rule.kind, label: rule.label, start, end });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

interface Tagged {
  cents: Cents;
  kind: Kind | null;
  line: number;
}

/**
 * Amounts of one line with the label they belong to. A label takes the first amount after it;
 * further amounts go back to the last "useful" label (due, total, payment…) of the line, so that
 * "TOTAL TTC dont TVA 2,10 23,40" gives 2,10 → TVA and 23,40 → TOTAL TTC.
 */
function tagLine(text: string, line: number): { amounts: Tagged[]; labels: LabelAt[] } {
  const t = normalize(text);
  const labels = labelsAt(t);
  const amounts = amountsAt(t);
  const used = new Set<LabelAt>();
  const tagged = amounts.map(a => {
    const before = labels.filter(l => l.end <= a.start);
    const last = before.at(-1);
    let kind: Kind | null = null;
    if (last && !used.has(last)) {
      used.add(last);
      kind = last.kind;
    } else {
      const useful = [...before].reverse().find(l => l.kind !== 'other');
      kind = useful?.kind ?? last?.kind ?? null;
    }
    return { cents: a.cents, kind, line };
  });
  return { amounts: tagged, labels };
}

const centerY = (l: TextLine) => l.box[1] + l.box[3] / 2;

/**
 * Amount printed to the right of a label, on the same visual row (columns come out as separate
 * lines), or just below it when nothing is on its right. The tolerance grows with the distance:
 * a photo taken slightly askew tilts the rows.
 */
function amountNear(lines: readonly TextLine[], tagged: Tagged[][], index: number): Cents | null {
  const [x, y, w, h] = lines[index]!.box;
  const center = y + h / 2;
  let best: { cents: Cents; dy: number } | undefined;
  lines.forEach((other, i) => {
    if (i === index) return;
    const [ox, , , oh] = other.box;
    const dx = ox - x;
    if (ox < x + w * 0.5) return;
    const dy = Math.abs(centerY(other) - center);
    if (dy > Math.max(h, oh) * 0.6 + dx * 0.05) return;
    const free = tagged[i]!.filter(a => a.kind === null).at(-1);
    if (free && (!best || dy < best.dy)) best = { cents: free.cents, dy };
  });
  if (best) return best.cents;
  // Just below: a line that is only an amount, starting under the label.
  let below: { cents: Cents; dy: number } | undefined;
  lines.forEach((other, i) => {
    const [ox, oy, ow] = other.box;
    const dy = oy - (y + h);
    if (i === index || dy < -h * 0.3 || dy > h * 1.2 || ox + ow < x) return;
    if (!/^[-\s€0-9.,EUR]+$/.test(normalize(other.text))) return;
    const free = tagged[i]!.filter(a => a.kind === null).at(-1);
    if (free && (!below || dy < below.dy)) below = { cents: free.cents, dy };
  });
  return below?.cents ?? null;
}

const SCORES: Record<Kind, number> = {
  due: 3,
  total: 2,
  payment: 1.5,
  cash: 0.75,
  change: 0,
  other: 0,
};

const LABEL_TEXT: Record<Kind, string> = {
  due: 'Total à payer',
  total: 'Total',
  payment: 'Paiement',
  cash: 'Espèces',
  change: 'Monnaie rendue',
  other: 'Autre',
};

interface Pool {
  cents: Cents;
  kinds: Set<Kind>;
  score: number;
  line: number;
  label: string;
}

/** Amount paid, with alternatives. */
export function readTotal(lines: readonly TextLine[]): Reading<Cents> {
  const perLine = lines.map((l, i) => tagLine(l.text, i));
  const tagged = perLine.map(p => p.amounts);

  // A label with no amount of its own takes the one beside or below it.
  perLine.forEach((p, i) => {
    const useful = p.labels.filter(l => l.kind !== 'other' && l.kind !== 'change');
    if (p.amounts.length || !useful.length) return;
    const cents = amountNear(lines, tagged, i);
    if (cents !== null) p.amounts.push({ cents, kind: useful.at(-1)!.kind, line: i });
  });
  // Amounts borrowed by a label line are no longer "free" for the largest-amount fallback.
  const all = perLine.flatMap(p => p.amounts);

  const pool = new Map<Cents, Pool>();
  const add = (cents: Cents, kind: Kind, line: number, label = LABEL_TEXT[kind]) => {
    if (cents <= 0) return;
    const score = SCORES[kind];
    const entry = pool.get(cents);
    if (!entry) {
      pool.set(cents, { cents, kinds: new Set([kind]), score, line, label });
      return;
    }
    entry.kinds.add(kind);
    if (score > entry.score) Object.assign(entry, { score, line, label });
  };
  for (const a of all) if (a.kind && SCORES[a.kind] > 0) add(a.cents, a.kind, a.line);

  // Cash given minus change = amount paid.
  const cash = all.filter(a => a.kind === 'cash' && a.cents > 0);
  const change = all.filter(a => a.kind === 'change' && a.cents > 0);
  for (const c of cash) {
    for (const r of change) {
      if (c.cents <= r.cents) continue;
      add(c.cents - r.cents, 'total', c.line, 'Espèces − monnaie rendue');
      pool.get(c.cents - r.cents)!.kinds.add('cash'); // what was actually paid
    }
  }
  if (change.length) {
    // The cash given is not the amount paid.
    for (const c of cash) {
      const entry = pool.get(c.cents);
      if (entry && entry.kinds.size === 1) pool.delete(c.cents);
    }
  }

  // Agreement between a total and a payment line is the strongest sign.
  for (const entry of pool.values()) {
    const isTotal = entry.kinds.has('due') || entry.kinds.has('total');
    const isPaid = entry.kinds.has('payment') || entry.kinds.has('cash');
    if (isTotal && isPaid) entry.score += 1.5;
  }
  // Split payment (card + meal voucher…): the payments add up to the total.
  const paid = all.filter(a => a.kind === 'payment' && a.cents > 0);
  const given = change.length ? [] : cash;
  if (paid.length + given.length >= 2) {
    const sum = [...paid, ...given].reduce((s, a) => s + a.cents, 0);
    const entry = pool.get(sum);
    if (entry && (entry.kinds.has('due') || entry.kinds.has('total'))) entry.score += 1.5;
  }

  const ranked = [...pool.values()].sort((a, b) => b.score - a.score || b.cents - a.cents);
  if (ranked.length) {
    const top = ranked[0]!;
    const second = ranked[1];
    const ambiguous = !!second && second.score >= 1.5 && top.score - second.score < 0.75;
    const confidence: Confidence = ambiguous
      ? 'medium'
      : top.score >= 3
        ? 'high'
        : top.score >= 1.5
          ? 'medium'
          : 'low';
    const candidates = ranked.slice(0, MAX_CANDIDATES).map((p, i) => ({
      value: p.cents,
      confidence: i === 0 ? confidence : ('low' as const),
      line: p.line,
      label: p.label,
    }));
    return {
      best: { value: top.cents, confidence, line: top.line },
      candidates,
      ambiguous,
    };
  }

  // No label at all: the largest amounts that are not VAT, change, discounts…
  const free = new Map<Cents, number>();
  for (const a of all) {
    if (a.cents > 0 && (a.kind === null || a.kind === 'total') && !free.has(a.cents)) {
      free.set(a.cents, a.line);
    }
  }
  const largest = [...free.entries()].sort((a, b) => b[0] - a[0]).slice(0, 3);
  if (!largest.length) return { best: null, candidates: [], ambiguous: false };
  const candidates = largest.map(([value, line]) => ({
    value,
    line,
    confidence: 'low' as const,
    label: 'Montant le plus élevé',
  }));
  candidates.slice(1).forEach(c => (c.label = 'Autre montant lu'));
  const [first] = candidates;
  return {
    best: { value: first!.value, confidence: 'low', line: first!.line },
    candidates,
    ambiguous: false,
  };
}

/** Best guess of the amount paid, or null when the text holds no amount at all. */
export function guessTotal(lines: readonly TextLine[]): Guess<Cents> | null {
  return readTotal(lines).best;
}

// --- Dates -----------------------------------------------------------------------------------------

const NUMERIC_DATE = /(?<!\d)(\d{1,2}) ?[/.-] ?(\d{1,2}) ?[/.-] ?(\d{4}|\d{2})(?!\d)/g;
const ISO_DATE = /(?<!\d)(20\d{2})-(\d{2})-(\d{2})(?!\d)/g;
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
// "21 NOV 2026", "21 novembre 2026", "3 févr. 26", "1er mars 2026" (normalized: no accents, uppercase).
const WORD_DATE =
  /\b(\d{1,2})(?:ER)? (JANV|JAN|FEVR|FEV|MARS|MAR|AVR|MAI|JUIN|JUIL|AOUT|SEPT|SEP|OCT|NOV|DEC)[A-Z]*\.? (\d{4}|\d{2})\b/g;
const MONTH_ALIASES: Record<string, string> = {
  JAN: 'JANV',
  FEV: 'FEVR',
  MAR: 'MARS',
  SEP: 'SEPT',
};
/** Dates that are not the purchase date: best before, due date, validity, birth… */
const OTHER_DATE =
  /\bDLC\b|\bDLUO\b|\bDDM\b|A CONSOMMER|CONSOMMER AVANT|VALABLE|VALIDITE|JUSQU|EXPIR|ECHEANCE|LIMITE|NAISSANCE|\bNE LE\b|DEPUIS|PROCHAIN|RETOUR|GARANTIE/;
const PURCHASE_DATE = /\bDATE\b|\bLE \d|\bEMIS|\bACHAT\b|\bVENTE\b|\bTRANSACTION\b|\bFACTURE\b/;

function toDay(day: number, month: number, yearText: string): Day | null {
  const year = yearText.length === 2 ? 2000 + Number(yearText) : Number(yearText);
  if (day < 1 || month < 1 || month > 12 || year < 2000 || year > 2099) return null;
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > length) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** Whole days from a to b (both "YYYY-MM-DD"). */
const daysFrom = (a: Day, b: Day) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

/**
 * Purchase date (day/month/year, French order), with alternatives. With `today`, a date in the
 * future (a misread, or a due date) is only kept when nothing else exists, with a low confidence;
 * a date more than a year old is only "medium".
 */
export function readDate(lines: readonly TextLine[], today?: Day): Reading<Day> {
  const found = new Map<Day, { score: number; line: number }>();
  lines.forEach((l, i) => {
    const text = normalize(l.text);
    const days: (Day | null)[] = [];
    for (const m of text.matchAll(NUMERIC_DATE)) {
      days.push(toDay(Number(m[1]), Number(m[2]), m[3]!));
    }
    for (const m of text.matchAll(ISO_DATE)) days.push(toDay(Number(m[3]), Number(m[2]), m[1]!));
    for (const m of text.matchAll(WORD_DATE)) {
      const month = MONTHS.indexOf(MONTH_ALIASES[m[2]!] ?? m[2]!) + 1;
      days.push(toDay(Number(m[1]), month, m[3]!));
    }
    for (const day of days) {
      if (!day) continue;
      let score = 2;
      if (PURCHASE_DATE.test(text)) score += 1;
      if (OTHER_DATE.test(text)) score -= 2;
      if (/\d{1,2}[:H]\d{2}/.test(text)) score += 0.5; // printed with the time of purchase
      if (today && day > today) score = -1;
      else if (today && daysFrom(day, today) > 400) score -= 1;
      const entry = found.get(day);
      // The same date printed twice (header and card slip) is more likely the purchase date.
      if (entry) entry.score = Math.max(entry.score, score) + 0.5;
      else found.set(day, { score, line: i });
    }
  });
  const ranked = [...found.entries()]
    .map(([value, f]) => ({ value, ...f }))
    .sort((a, b) => b.score - a.score || a.line - b.line);
  if (!ranked.length) return { best: null, candidates: [], ambiguous: false };
  const top = ranked[0]!;
  const second = ranked[1];
  const ambiguous = !!second && second.score >= 1 && top.score - second.score < 0.5;
  const confidence: Confidence =
    top.score < 0 ? 'low' : ambiguous || top.score < 2 ? 'medium' : 'high';
  const label = (score: number) =>
    score < 0 ? 'Date dans le futur' : score < 1 ? 'Autre date' : 'Date du ticket';
  return {
    best: { value: top.value, confidence, line: top.line },
    candidates: ranked.slice(0, MAX_CANDIDATES).map((r, i) => ({
      value: r.value,
      line: r.line,
      confidence: i === 0 ? confidence : 'low',
      label: label(r.score),
    })),
    ambiguous,
  };
}

/** Best guess of the purchase date, or null. */
export function guessDate(lines: readonly TextLine[], today?: Day): Guess<Day> | null {
  return readDate(lines, today).best;
}
