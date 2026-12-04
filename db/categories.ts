import { and, asc, eq, sql } from 'drizzle-orm';
import { moveTimestamp } from '../lib/categories';
import type { Category } from '../lib/thoughts';
import type { getDb } from './index';
import { categories, thoughts } from './schema';

export const MAX_CATEGORIES = 100;

export function listCategories(
  db: ReturnType<typeof getDb>,
  ownerId: string,
): Promise<Category[]> {
  return db
    .select({ slug: categories.slug, label: categories.label })
    .from(categories)
    .where(eq(categories.ownerId, ownerId))
    .orderBy(asc(categories.createdAt), asc(categories.slug));
}

// Inserts categories for one owner without ever passing MAX_CATEGORIES: the
// cap is checked inside each INSERT, so concurrent requests cannot overshoot.
// Returns the owner's full list afterwards; callers check what made it in.
export async function addCategories(
  db: ReturnType<typeof getDb>,
  ownerId: string,
  list: Category[],
): Promise<Category[]> {
  const now = new Date().toISOString();
  // Sequential, not db.batch: drizzle's D1 batch cannot take raw db.run statements.
  for (const c of list)
    await db.run(sql`
      insert into categories (owner_id, slug, label, created_at)
      select ${ownerId}, ${c.slug}, ${c.label}, ${now}
      where (select count(*) from categories where owner_id = ${ownerId}) < ${MAX_CATEGORIES}
      on conflict do nothing`);
  return listCategories(db, ownerId);
}

// Updates only the display label; the slug stays stable so thoughts do not move.
export async function renameCategory(
  db: ReturnType<typeof getDb>,
  ownerId: string,
  slug: string,
  label: string,
): Promise<Category[]> {
  const [, all] = await db.batch([
    db
      .update(categories)
      .set({ label })
      .where(and(eq(categories.ownerId, ownerId), eq(categories.slug, slug))),
    db
      .select({ slug: categories.slug, label: categories.label })
      .from(categories)
      .where(eq(categories.ownerId, ownerId))
      .orderBy(asc(categories.createdAt), asc(categories.slug)),
  ]);
  return all;
}

// Atomically moves every thought of `ownerId` in `slug` into `into` (a built-in
// kind or another custom slug) and deletes the `slug` category row.
//
// Sync semantics for devices with an unsynced local edit to a moved thought:
// Setting both `updated_at` (advancing past any stored value) and `synced_at`
// to now ensures every device pulls the moved row and replaces clean copies.
// - If another device edited the thought offline BEFORE this move (T_edit < T_move),
//   its push loses whole-thought last-write-wins on `updated_at`, so the server
//   move wins and that older offline edit is discarded.
// - If another device edits the thought offline AFTER this move (T_edit > T_move),
//   its push wins LWW, preserving its body/due/done edit while carrying the old
//   kind slug; `parseThought` still accepts valid slugs and `kindMeta` renders a
//   readable fallback label so no data is lost or sync broken.
// - The acting device flushes local changes via `syncThoughts()` before calling
//   this endpoint so its own unsynced edits are not clobbered.
export async function moveAndDeleteCategory(
  db: ReturnType<typeof getDb>,
  ownerId: string,
  slug: string,
  into: string,
): Promise<{ moved: number; categories: Category[] }> {
  const [latest] = await db
    .select({ maxUpdatedAt: sql<string | null>`max(${thoughts.updatedAt})` })
    .from(thoughts)
    .where(and(eq(thoughts.ownerId, ownerId), eq(thoughts.kind, slug)));

  const nowMs = Date.now();
  const syncedAt = new Date(nowMs).toISOString();
  const updatedAt = moveTimestamp(nowMs, latest?.maxUpdatedAt);

  const [movedRows, , remaining] = await db.batch([
    db
      .update(thoughts)
      .set({ kind: into, updatedAt, syncedAt })
      .where(and(eq(thoughts.ownerId, ownerId), eq(thoughts.kind, slug)))
      .returning({ id: thoughts.id }),
    db
      .delete(categories)
      .where(and(eq(categories.ownerId, ownerId), eq(categories.slug, slug))),
    db
      .select({ slug: categories.slug, label: categories.label })
      .from(categories)
      .where(eq(categories.ownerId, ownerId))
      .orderBy(asc(categories.createdAt), asc(categories.slug)),
  ]);

  return { moved: movedRows.length, categories: remaining };
}
