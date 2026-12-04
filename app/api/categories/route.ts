import { getDb } from '@/db';
import {
  addCategories,
  listCategories,
  MAX_CATEGORIES,
  moveAndDeleteCategory,
  renameCategory,
} from '@/db/categories';
import {
  findMatchingCategory,
  normalizeCategoryLabel,
  validateRemoveCategory,
  validateRenameCategory,
} from '@/lib/categories';
import { apiError, json } from '../response';
import { invalidInput, readJson, withTaskUser } from '../tasks/task-route';

export const dynamic = 'force-dynamic';

function readObject(body: unknown): Record<string, unknown> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    invalidInput('Send a JSON object.');
  }
  return body as Record<string, unknown>;
}

// Lists the signed-in user's custom categories.
export function GET(request: Request): Promise<Response> {
  return withTaskUser(request, async (ownerId) => {
    const db = getDb();
    return json({ categories: await listCategories(db, ownerId) });
  });
}

// Creates a category from a label. Idempotent: an existing match is returned.
export function POST(request: Request): Promise<Response> {
  return withTaskUser(request, async (ownerId) => {
    const body = readObject(await readJson(request));
    const normalized = normalizeCategoryLabel(body.label);
    if (!normalized.ok) {
      return apiError(normalized.status, normalized.code, normalized.message);
    }
    const { label, slug } = normalized;

    const db = getDb();
    const existing = await listCategories(db, ownerId);
    const found = findMatchingCategory(existing, label, slug);
    if (found) return json({ category: found, categories: existing });

    const all = await addCategories(db, ownerId, [{ slug, label }]);
    const category = all.find((c) => c.slug === slug);
    if (!category)
      invalidInput(`You can have up to ${MAX_CATEGORIES} categories.`);
    return json({ category, categories: all }, 201);
  });
}

// Renames a custom category's display label; its slug stays stable.
export function PATCH(request: Request): Promise<Response> {
  return withTaskUser(request, async (ownerId) => {
    const body = readObject(await readJson(request));
    const db = getDb();
    const existing = await listCategories(db, ownerId);
    const result = validateRenameCategory(body.slug, body.label, existing);
    if (!result.ok) {
      return apiError(result.status, result.code, result.message);
    }

    const all = await renameCategory(db, ownerId, result.slug, result.label);
    const category = all.find((c) => c.slug === result.slug) ?? {
      slug: result.slug,
      label: result.label,
    };
    return json({ category, categories: all });
  });
}

// Deletes a custom category, moving its thoughts to `into` (built-in or custom)
// or to 'inbox' (Unsorted) when `into` is omitted.
export function DELETE(request: Request): Promise<Response> {
  return withTaskUser(request, async (ownerId) => {
    const body = readObject(await readJson(request));
    const db = getDb();
    const existing = await listCategories(db, ownerId);
    const result = validateRemoveCategory(body.slug, body.into, existing);
    if (!result.ok) {
      return apiError(result.status, result.code, result.message);
    }

    const { moved, categories: all } = await moveAndDeleteCategory(
      db,
      ownerId,
      result.slug,
      result.into,
    );
    return json({
      deleted: result.slug,
      into: result.into,
      moved,
      categories: all,
    });
  });
}
