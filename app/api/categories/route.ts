import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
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

const MAX_CATEGORIES = 100;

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
    if (existing.length >= MAX_CATEGORIES)
      invalidInput(`You can have up to ${MAX_CATEGORIES} categories.`);

    const category = { slug, label: clean };
    await db
      .insert(categories)
      .values({ ...category, ownerId, createdAt: new Date().toISOString() })
      .onConflictDoNothing();
    return json({ category, categories: [...existing, category] }, 201);
  });
}
