import type { IconName } from '@/components/Icon';

/** Keyword → icon, checked in order on the lowercased name without accents. */
const RULES: [RegExp, IconName][] = [
  [/course|aliment|supermarch|epicerie|repas/, 'cart'],
  [/logement|loyer|maison|habitat|charges|energie|electric/, 'home'],
  [/abonnement|streaming|musique|telecom|internet|mobile/, 'music'],
  [/transport|voiture|auto|essence|carburant|train|velo/, 'car'],
  [/sante|medec|pharma|mutuelle|soin/, 'heart'],
  [/pret|credit|emprunt|banque|frais bancaires|impot/, 'bank'],
  [/assurance/, 'shield'],
  [/revenu|salaire|prime|allocation/, 'euro'],
  [/epargne|livret/, 'leaf'],
];

/** Icon for a category, guessed from its name (the user can name categories freely). */
export function categoryIcon(name: string): IconName {
  const n = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return RULES.find(([re]) => re.test(n))?.[1] ?? 'tag';
}
