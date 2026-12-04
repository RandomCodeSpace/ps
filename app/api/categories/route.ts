import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { addCategories, MAX_CATEGORIES } from '@/db/categories';
import { categories } from '@/db/schema';
import {
  CATEGORY_LABEL_MAX,
  categorySlug,
  KIND_SLUG,
  RESERVED_SLUGS,
} from '@/lib/thoughts';
import { json } from '../response';
import { invalidInput, readJson, withTaskUser } from '../tasks/task-route';

export const dynamic = 'force-dynamic';

// Creates a category from a label. Idempotent: an existing slug is returned.
export function POST(request: Request): Promise<Response> {
  return withTaskUser(request, async (ownerId) => {
    const body = await readJson(request);
    const label =
      body && typeof body === 'object' && 'label' in body
        ? body.label
        : undefined;
    if (typeof label !== 'string') invalidInput('label must be a string.');
    const clean = label.trim().replace(/\s+/g, ' ');
    const slug = categorySlug(clean);
    if (!clean || clean.length > CATEGORY_LABEL_MAX || !KIND_SLUG.test(slug))
      invalidInput(
        `Use 1 to ${CATEGORY_LABEL_MAX} characters, with letters or numbers.`,
      );
    if (RESERVED_SLUGS.has(slug))
      invalidInput(`${clean} is already a category.`);

    const db = getDb();
    const owned = eq(categories.ownerId, ownerId);
    const existing = await db
      .select({ slug: categories.slug, label: categories.label })
      .from(categories)
      .where(owned);
    const found = existing.find((c) => c.slug === slug);
    if (found) return json({ category: found, categories: existing });

    const all = await addCategories(db, ownerId, [{ slug, label: clean }]);
    const category = all.find((c) => c.slug === slug);
    if (!category)
      invalidInput(`You can have up to ${MAX_CATEGORIES} categories.`);
    return json({ category, categories: all }, 201);
  });
}
