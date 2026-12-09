import { auto, single } from './fixtures/crumpledCarrefour';
import { DEFAULT_CATEGORIES } from '@/features/categories/domain/defaults';
import { tx } from '@/test/fixtures';
import {
  buildDraft,
  decodeHints,
  encodeHints,
  findDuplicates,
  guessMerchant,
  merchantKey,
  scanHints,
  suggestCategory,
} from '../draft';
import { guessDate, type TextLine } from '../receipt';

const stacked = (...texts: string[]): TextLine[] =>
  texts.map((text, i) => ({ text, box: [0, i * 40, 600, 30] }));

describe('guessMerchant', () => {
  it('recognises a known brand anywhere on the receipt', () => {
    expect(guessMerchant(stacked('Bienvenue', 'CARREFOUR MARKET', '12 rue de Paris'))).toEqual({
      value: 'Carrefour',
      confidence: 'high',
      line: 1,
    });
    expect(guessMerchant(stacked('SAS DISTRIBUTION', 'Hyper U Troyes'))?.value).toBe('Super U');
  });

  it('otherwise takes the first meaningful line at the top', () => {
    const lines = stacked(
      'BIENVENUE',
      'Chez Paulette',
      '3 place du Marché',
      '10000 TROYES',
      'Café 2,20',
    );
    expect(guessMerchant(lines)).toEqual({ value: 'Chez Paulette', confidence: 'medium', line: 1 });
  });

  it('skips addresses, phone numbers and codes', () => {
    expect(guessMerchant(stacked('TEL 03 25 00 00 00', '0123456789', '12 AVENUE FOCH'))).toBeNull();
  });
});

describe('merchantKey', () => {
  it('ignores case, accents, punctuation and store numbers', () => {
    expect(merchantKey('Boulangerie Ducœur n°12')).toBe(merchantKey('BOULANGERIE DUCŒUR'));
  });
});

describe('suggestCategory', () => {
  it('prefers the category the user gave last time for the same store', () => {
    const txs = [
      tx({
        id: 'a',
        name: 'Chez Paulette',
        amount: 500,
        date: '2026-10-01',
        categoryId: 'alimentation',
      }),
      tx({
        id: 'b',
        name: 'CHEZ PAULETTE',
        amount: 900,
        date: '2026-11-01',
        categoryId: 'loisirs',
      }),
    ];
    expect(suggestCategory('Chez Paulette', txs, DEFAULT_CATEGORIES)).toBe('loisirs');
  });

  it('falls back to the brand default, only if that category still exists', () => {
    expect(suggestCategory('SNCF', [], DEFAULT_CATEGORIES)).toBe('transport');
    expect(
      suggestCategory(
        'SNCF',
        [],
        DEFAULT_CATEGORIES.filter(c => c.id !== 'transport'),
      ),
    ).toBeNull();
    expect(suggestCategory('Inconnu', [], DEFAULT_CATEGORIES)).toBeNull();
  });
});

describe('findDuplicates', () => {
  const txs = [
    tx({ id: 'a', amount: 2340, date: '2026-11-20' }),
    tx({ id: 'b', amount: 2340, date: '2026-11-01' }),
    tx({ id: 'c', amount: 2340, date: '2026-11-21', kind: 'inc' }),
    tx({ id: 'd', amount: 999, date: '2026-11-21' }),
  ];

  it('keeps expenses with the same amount within 2 days', () => {
    expect(findDuplicates(2340, '2026-11-21', txs).map(t => t.id)).toEqual(['a']);
  });

  it('compares the amount only when the date is unknown', () => {
    expect(findDuplicates(2340, null, txs).map(t => t.id)).toEqual(['a', 'b']);
  });
});

describe('guessDate with today', () => {
  it('prefers a past date over a future one (due date, misread)', () => {
    expect(guessDate(stacked('Échéance 15/12/2026', 'Le 21/11/2026'), '2026-11-25')?.value).toBe(
      '2026-11-21',
    );
    expect(guessDate(stacked('Échéance 15/12/2026'), '2026-11-25')).toEqual({
      value: '2026-12-15',
      confidence: 'low',
      line: 0,
    });
  });

  it('reads month names', () => {
    expect(guessDate(stacked('Commande du 3 févr. 2026'))?.value).toBe('2026-02-03');
    expect(guessDate(stacked('21 NOVEMBRE 2026 14:02'))?.value).toBe('2026-11-21');
  });
});

describe('buildDraft', () => {
  it('pre-fills an expense from a supermarket receipt', () => {
    const lines = stacked(
      'CARREFOUR CITY',
      '21/11/2026 18:42',
      'LAIT 1,05',
      'PAIN 1,20',
      'TOTAL TTC 23,40',
      'CB 23,40',
    );
    const draft = buildDraft(lines, {
      txs: [tx({ id: 'dup', amount: 2340, date: '2026-11-22' })],
      categories: DEFAULT_CATEGORIES,
      today: '2026-11-25',
    });
    expect(draft.merchant?.value).toBe('Carrefour');
    expect(draft.amount?.value).toBe(2340);
    expect(draft.date?.value).toBe('2026-11-21');
    expect(draft.categoryId).toBe('alimentation');
    expect(draft.duplicates.map(t => t.id)).toEqual(['dup']);
    expect(draft.text).toHaveLength(6);
  });

  it('returns empty guesses when nothing could be read', () => {
    const draft = buildDraft([], { txs: [], categories: DEFAULT_CATEGORIES, today: '2026-11-25' });
    expect(draft).toMatchObject({ merchant: null, amount: null, date: null, categoryId: null });
  });
});

describe('scan hints', () => {
  const context = { txs: [], categories: [], today: '2026-11-25' as const };
  const lines = (...texts: string[]) =>
    texts.map((text, i) => ({
      text,
      box: [0, i * 40, 600, 30] as [number, number, number, number],
    }));

  it('pre-fills a clear total and date', () => {
    const hints = scanHints(
      buildDraft(lines('TOTAL TTC 23,40', 'CB 23,40', 'LE 21/11/2026'), context),
    );
    expect(hints.amountSure).toBe(true);
    expect(hints.dateSure).toBe(true);
    expect(hints.amounts[0]).toEqual({
      value: 2340,
      label: 'Total à payer',
      source: 'TOTAL TTC 23,40',
    });
  });

  it('asks to choose when two totals compete or only a guess exists', () => {
    expect(scanHints(buildDraft(lines('TOTAL 23,40', 'TOTAL 32,40'), context)).amountSure).toBe(
      false,
    );
    const guess = scanHints(buildDraft(lines('ARTICLE 3,00', 'ARTICLE 5,00'), context));
    expect(guess.amountSure).toBe(false);
    expect(guess.amounts.map(a => a.value)).toEqual([500, 300]);
  });

  it('round-trips through a route parameter and drops malformed values', () => {
    const hints = scanHints(buildDraft(lines('TOTAL 23,40', 'LE 21/11/2026'), context));
    expect(decodeHints(encodeHints(hints))).toEqual(hints);
    expect(decodeHints('not json')).toBeNull();
    expect(
      decodeHints(
        JSON.stringify({
          amounts: [
            { value: -1, label: 'x', source: '' },
            { value: 100, label: 'ok', source: '' },
          ],
          dates: [{ value: '2026-13-40', label: 'x', source: '' }],
          amountSure: 'yes',
        }),
      ),
    ).toEqual({
      amounts: [{ value: 100, label: 'ok', source: '' }],
      dates: [],
      amountSure: false,
      dateSure: false,
    });
  });
});

describe('store name on a hard photo', () => {
  const at = (text: string, confidence?: number) => ({
    text,
    confidence,
    box: [0, 0, 300, 30] as [number, number, number, number],
  });

  it('gives no name rather than OCR noise', () => {
    expect(guessMerchant(single)).toBeNull();
    expect(guessMerchant(auto)).toBeNull();
    expect(guessMerchant([at('El : Eee')])).toBeNull();
    expect(guessMerchant([at('suc ie8   Drges', 0)])).toBeNull();
    expect(guessMerchant([at('DU LUNDI AU SAMEDI DE 8H00 A 21H00')])).toBeNull();
  });

  it('recognises a brand with a letter or two misread', () => {
    expect(guessMerchant([at('CARREF0UR MARKET')])?.value).toBe('Carrefour');
    expect(guessMerchant([at('Carrefur market')])?.value).toBe('Carrefour');
    expect(guessMerchant([at('INTERMARCHF CONTACT')])?.value).toBe('Intermarché');
  });

  it('still takes a clean first line as the name', () => {
    expect(guessMerchant([at('Le Fournil du Centre', 0.9)])?.value).toBe('Le Fournil Du Centre');
  });
});
