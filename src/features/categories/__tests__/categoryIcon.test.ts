import { categoryIcon } from '../categoryIcon';

describe('categoryIcon', () => {
  it.each([
    ['Logement', 'home'],
    ['Alimentation', 'cart'],
    ['Transport', 'car'],
    ['Assurances', 'shield'],
    ['Santé', 'heart'],
    ['Abonnements', 'music'],
    ['Crédit auto', 'car'],
    ['Prêt immobilier', 'bank'],
  ])('%s → %s', (name, icon) => expect(categoryIcon(name)).toBe(icon));

  it('falls back to a tag for unknown names', () => expect(categoryIcon('Divers')).toBe('tag'));
});
