import { auto, single } from './fixtures/crumpledCarrefour';
import {
  amountsIn,
  guessDate,
  guessTotal,
  normalize,
  readDate,
  readTotal,
  type TextLine,
} from '../receipt';

/** Lines stacked vertically, one per row, full width. */
const stacked = (...texts: string[]): TextLine[] =>
  texts.map((text, i) => ({ text, box: [0, i * 40, 600, 30] }));

describe('normalize and amountsIn', () => {
  it('fixes O read for 0 in numbers and strips accents', () => {
    expect(normalize('Total à payer 12,5O €')).toBe('TOTAL A PAYER 12,50 €');
    expect(normalize('Carrefour Ouest')).toBe('CARREFOUR OUEST');
  });

  it('reads French and English amounts in cents', () => {
    expect(amountsIn('2 x 3,20  6,40')).toEqual([320, 640]);
    expect(amountsIn('TOTAL 1 234,56 EUR')).toEqual([123456]);
    expect(amountsIn('Total 1.234,56')).toEqual([123456]);
    expect(amountsIn('Amount 12.50')).toEqual([1250]);
    expect(amountsIn('REMISE -3,20')).toEqual([-320]);
  });

  it('ignores quantities, percentages and codes', () => {
    expect(amountsIn('TVA 5,50%')).toEqual([]);
    expect(amountsIn('Ticket 0042 caisse 3')).toEqual([]);
  });
});

describe('guessTotal', () => {
  it('prefers the amount to pay over subtotal, VAT and change', () => {
    const lines = stacked(
      'SUPER U',
      'PAIN 1,20',
      'SOUS-TOTAL 25,40',
      'REMISE FIDELITE -2,00',
      'TOTAL TTC 23,40',
      'TVA 5,5% 1,22',
      'CB 23,40',
      'RENDU 0,00',
    );
    expect(guessTotal(lines)).toEqual({ value: 2340, confidence: 'high', line: 4 });
  });

  it('reads the amount from the right column of the same row', () => {
    const lines: TextLine[] = [
      { text: 'TOTAL', box: [20, 500, 120, 30] },
      { text: 'LAIT 1,05', box: [20, 460, 400, 30] },
      { text: '18,90', box: [450, 504, 100, 28] },
      { text: '1,05', box: [450, 460, 100, 28] },
    ];
    expect(guessTotal(lines)?.value).toBe(1890);
  });

  it('falls back to the card payment line, then to the largest amount', () => {
    expect(guessTotal(stacked('X 3,00', 'CARTE BANCAIRE 9,99'))).toEqual({
      value: 999,
      confidence: 'medium',
      line: 1,
    });
    expect(guessTotal(stacked('ARTICLE 3,00', 'ARTICLE 12,00'))).toEqual({
      value: 1200,
      confidence: 'low',
      line: 1,
    });
    expect(guessTotal(stacked('BONJOUR'))).toBeNull();
  });
});

describe('guessDate', () => {
  it('reads day/month/year in French order', () => {
    expect(guessDate(stacked('MAGASIN', '21/11/2026 14:32'))?.value).toBe('2026-11-21');
    expect(guessDate(stacked('LE 03.02.26'))?.value).toBe('2026-02-03');
  });

  it('skips impossible dates', () => {
    expect(guessDate(stacked('REF 45/13/2026', '01-12-2026'))?.value).toBe('2026-12-01');
    expect(guessDate(stacked('AUCUNE DATE'))).toBeNull();
  });
});

describe('French formats and OCR errors', () => {
  it('reads the euro sign as a decimal separator, EUR prefixes and trailing minus', () => {
    expect(amountsIn('TOTAL 12€50')).toEqual([1250]);
    expect(amountsIn('TOTAL 12 € 50')).toEqual([1250]);
    expect(amountsIn('EUR 12.50')).toEqual([1250]);
    expect(amountsIn('12,50 €')).toEqual([1250]);
    expect(amountsIn('REMISE 3,20-')).toEqual([-320]);
  });

  it('completes a decimal lost before the currency', () => {
    expect(amountsIn('TOTAL 12,5 €')).toEqual([1250]);
    expect(amountsIn('TOTAL 12,5 EUR')).toEqual([1250]);
  });

  it('fixes letters read for digits inside numbers and dates, not in words', () => {
    expect(amountsIn('TOTAL 1Z,5O')).toEqual([1250]);
    expect(amountsIn('CB 2S,4O')).toEqual([2540]);
    expect(normalize('LE 2I/11/2O26')).toBe('LE 21/11/2026');
    expect(normalize('SOLDES BIO')).toBe('SOLDES BIO');
  });

  it('does not read dates, times or percentages as amounts', () => {
    expect(amountsIn('21.11.26')).toEqual([]);
    expect(amountsIn('21/11/2026 14:32')).toEqual([]);
    expect(amountsIn('TVA 20,00%')).toEqual([]);
  });
});

describe('readTotal', () => {
  it('keeps the total when the VAT is on the same line, in either order', () => {
    expect(guessTotal(stacked('TOTAL TTC 23,40 DONT TVA 2,10'))?.value).toBe(2340);
    expect(guessTotal(stacked('TOTAL TTC DONT TVA 2,10 23,40'))?.value).toBe(2340);
    expect(guessTotal(stacked('TOTAL TTC 23,40 TVA 20% 3,90 HT 19,50'))?.value).toBe(2340);
  });

  it('ignores subtotal, VAT and HT totals, discounts and loyalty lines', () => {
    const reading = readTotal(
      stacked(
        'SOUS TOTAL 30,00',
        'SOUS - TOTAL 30,00',
        'S/TOTAL 30,00',
        'TOTAL HT 21,27',
        'TOTAL TVA 4,25',
        'TOTAL REMISES 4,48',
        'CAGNOTTE FIDELITE 1,20',
        'TOTAL 25,52',
      ),
    );
    expect(reading.best).toEqual({ value: 2552, confidence: 'medium', line: 7 });
    expect(reading.ambiguous).toBe(false);
    expect(reading.candidates.map(c => c.value)).toEqual([2552]);
  });

  it('confirms the total with the card payment', () => {
    const reading = readTotal(stacked('TOTAL 23,40', 'CB SANS CONTACT 23,40'));
    expect(reading.best).toEqual({ value: 2340, confidence: 'high', line: 0 });
  });

  it('computes cash given minus change, and never takes the cash given', () => {
    expect(readTotal(stacked('ESPECES 50,00', 'RENDU 26,60')).best?.value).toBe(2340);
    const withTotal = readTotal(stacked('TOTAL 23,40', 'ESPECES 50,00', 'A RENDRE 26,60'));
    expect(withTotal.best).toEqual({ value: 2340, confidence: 'high', line: 0 });
    expect(withTotal.candidates.map(c => c.value)).not.toContain(5000);
  });

  it('recognises a split payment that adds up to the total', () => {
    const reading = readTotal(stacked('TOTAL 25,40', 'CB 15,40', 'TICKET RESTAURANT 10,00'));
    expect(reading.best?.value).toBe(2540);
    expect(reading.best?.confidence).toBe('high');
    expect(reading.ambiguous).toBe(false);
  });

  it('flags two different totals as ambiguous and lists both', () => {
    const reading = readTotal(stacked('TOTAL 23,40', 'TOTAL 32,40'));
    expect(reading.ambiguous).toBe(true);
    expect(reading.best?.confidence).toBe('medium');
    expect(reading.candidates.map(c => c.value).sort()).toEqual([2340, 3240]);
  });

  it('reads an amount printed under its label', () => {
    const lines: TextLine[] = [
      { text: 'TOTAL A PAYER', box: [20, 400, 300, 30] },
      { text: '42,00 €', box: [40, 440, 200, 40] },
      { text: 'MERCI', box: [20, 500, 120, 30] },
    ];
    expect(guessTotal(lines)).toEqual({ value: 4200, confidence: 'high', line: 0 });
  });

  it('pairs a label with its amount on a tilted photo', () => {
    // The row drifts 30 px down over 600 px: more than the line height.
    const lines: TextLine[] = [
      { text: 'TOTAL', box: [20, 500, 120, 30] },
      { text: '18,90', box: [620, 530, 100, 30] },
      { text: '2,50', box: [620, 590, 100, 30] },
    ];
    expect(guessTotal(lines)?.value).toBe(1890);
  });

  it('falls back to the largest amount that is not VAT or change', () => {
    const reading = readTotal(stacked('ARTICLE 3,00', 'TVA 20,00', 'ARTICLE 5,00'));
    expect(reading.best).toEqual({ value: 500, confidence: 'low', line: 2 });
    expect(reading.candidates.map(c => c.value)).toEqual([500, 300]);
  });
});

describe('readDate', () => {
  it('prefers the purchase date over best-before and due dates', () => {
    const reading = readDate(
      stacked('A CONSOMMER AVANT 30/11/2026', 'LE 21/11/2026 A 14:32'),
      '2026-11-25',
    );
    expect(reading.best).toEqual({ value: '2026-11-21', confidence: 'high', line: 1 });
  });

  it('reads ISO dates, month names and "1er"', () => {
    expect(guessDate(stacked('Date: 2026-11-21'))?.value).toBe('2026-11-21');
    expect(guessDate(stacked('1er mars 2026'))?.value).toBe('2026-03-01');
    expect(guessDate(stacked('21 novembre 2026'))?.value).toBe('2026-11-21');
  });

  it('rejects impossible days and keeps a future date only as a low guess', () => {
    expect(guessDate(stacked('31/02/2026'))).toBeNull();
    expect(guessDate(stacked('15/01/2027'), '2026-11-25')).toEqual({
      value: '2027-01-15',
      confidence: 'low',
      line: 0,
    });
  });

  it('is only "medium" for a date more than a year old', () => {
    expect(guessDate(stacked('03/02/2024'), '2026-11-25')?.confidence).toBe('medium');
  });
});

describe('a real crumpled receipt (Tesseract output)', () => {
  it('finds the total to pay in the one-column reading ("TOTAL A A PAVER 16,54,")', () => {
    expect(readTotal(single).best).toEqual({ value: 1654, confidence: 'high', line: 17 });
  });

  it('confirms it with the card line in the automatic reading ("16,546": € read as a digit)', () => {
    const reading = readTotal(auto);
    expect(reading.best?.value).toBe(1654);
    expect(reading.best?.confidence).toBe('high');
    expect(reading.ambiguous).toBe(false);
  });

  it('is sure of the total when both readings are merged', () => {
    const reading = readTotal([...single, ...auto]);
    expect(reading.best?.value).toBe(1654);
    expect(reading.best?.confidence).toBe('high');
    expect(reading.ambiguous).toBe(false);
  });

  it('does not invent a date from the unreadable one', () => {
    expect(readDate([...single, ...auto], '2026-12-09').best).toBeNull();
  });

  it('reads a weight as a weight', () => {
    expect(amountsIn('POMMES 0,546 KG 1,64')).toEqual([164]);
  });
});
