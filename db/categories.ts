import { eq, sql } from 'drizzle-orm';
import type { Category } from '../lib/thoughts';
import type { getDb } from './index';
import { categories } from './schema';

export const MAX_CATEGORIES = 100;

// Inserts categories for one owner without ever passing MAX_CATEGORIES: the
// cap is checked inside each INSERT, so concurrent requests cannot overshoot.
// Returns the owner's full list afterwards; callers check what made it in.
export async function addCategories(
  db: ReturnType<typeof getDb>,
  ownerId: string,
  list: Category[],
): Promise<Category[]> {
  const now = new Date().toISOString();
  const inserts = list.map((c) =>
    db.run(sql`
      insert into categories (owner_id, slug, label, created_at)
      select ${ownerId}, ${c.slug}, ${c.label}, ${now}
      where (select count(*) from categories where owner_id = ${ownerId}) < ${MAX_CATEGORIES}
      on conflict do nothing`),
  );
  if (inserts.length > 0)
    await db.batch(inserts as [(typeof inserts)[0], ...typeof inserts]);
  return db
    .select({ slug: categories.slug, label: categories.label })
    .from(categories)
    .where(eq(categories.ownerId, ownerId));
}
