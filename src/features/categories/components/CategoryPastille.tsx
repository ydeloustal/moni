import { Pastille } from '@/components/Pastille';
import { useColors } from '@/theme';
import type { Category } from '@/types/domain';
import { categoryIcon } from '../categoryIcon';

/** Category icon in its colour; income (no category) gets the euro sign in green. */
export function CategoryPastille({
  category,
  size,
}: {
  category: Pick<Category, 'name' | 'color'> | null | undefined;
  size?: number;
}) {
  const c = useColors();
  if (!category) return <Pastille icon="euro" color={c.good} size={size} />;
  return <Pastille icon={categoryIcon(category.name)} color={category.color} size={size} />;
}
