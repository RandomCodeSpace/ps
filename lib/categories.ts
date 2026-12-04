// .ts extension so Node's test runner can resolve it without a bundler.
import {
  type BuiltinKind,
  type Category,
  CATEGORY_LABEL_MAX,
  categorySlug,
  KIND_SLUG,
  RESERVED_SLUGS,
  THOUGHT_KINDS,
} from './thoughts.ts';

export type CategoryValidationError = {
  ok: false;
  status: 400 | 404 | 409;
  code:
    | 'invalid_input'
    | 'category_not_found'
    | 'category_exists'
    | 'target_not_found';
  message: string;
};

export type NormalizedCategoryLabel =
  | { ok: true; label: string; slug: string }
  | CategoryValidationError;

export type RenameValidation =
  | { ok: true; slug: string; label: string }
  | CategoryValidationError;

export type RemoveValidation =
  | { ok: true; slug: string; into: string }
  | CategoryValidationError;

export function isBuiltinKind(slug: string): slug is BuiltinKind {
  return (THOUGHT_KINDS as readonly string[]).includes(slug);
}

export function isCustomSlug(slug: string): boolean {
  return KIND_SLUG.test(slug) && !RESERVED_SLUGS.has(slug);
}

// Validates and normalizes a custom category label (shared by POST and PATCH).
export function normalizeCategoryLabel(raw: unknown): NormalizedCategoryLabel {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      status: 400,
      code: 'invalid_input',
      message: 'label must be a string.',
    };
  }
  const label = raw.trim().replace(/\s+/g, ' ');
  const slug = categorySlug(label);
  if (!label || label.length > CATEGORY_LABEL_MAX || !KIND_SLUG.test(slug)) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_input',
      message: `Use 1 to ${CATEGORY_LABEL_MAX} characters, with letters or numbers.`,
    };
  }
  if (RESERVED_SLUGS.has(slug)) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_input',
      message: `${label} is already a category.`,
    };
  }
  return { ok: true, label, slug };
}

function labelsCollide(a: Category, label: string, labelSlug: string): boolean {
  return (
    a.slug === labelSlug ||
    categorySlug(a.label) === labelSlug ||
    a.label.toLowerCase() === label.toLowerCase()
  );
}

// Finds an existing custom category matching a proposed label/slug (including
// categories whose label was previously renamed away from their original slug).
export function findMatchingCategory(
  existing: readonly Category[],
  label: string,
  slug: string,
): Category | undefined {
  return existing.find((c) => labelsCollide(c, label, slug));
}

// Validates renaming a custom category. Only the display label changes; the
// slug stays stable so thoughts do not need to move.
export function validateRenameCategory(
  slug: unknown,
  label: unknown,
  existing: readonly Category[],
): RenameValidation {
  if (typeof slug !== 'string' || !KIND_SLUG.test(slug)) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_input',
      message: 'Choose a valid category to rename.',
    };
  }
  if (RESERVED_SLUGS.has(slug)) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_input',
      message: 'Built-in categories cannot be renamed.',
    };
  }
  if (!existing.some((c) => c.slug === slug)) {
    return {
      ok: false,
      status: 404,
      code: 'category_not_found',
      message: 'Category not found.',
    };
  }

  const normalized = normalizeCategoryLabel(label);
  if (!normalized.ok) return normalized;

  const conflict = existing.find(
    (c) =>
      c.slug !== slug && labelsCollide(c, normalized.label, normalized.slug),
  );
  if (conflict) {
    return {
      ok: false,
      status: 409,
      code: 'category_exists',
      message: `${normalized.label} is already a category.`,
    };
  }

  return { ok: true, slug, label: normalized.label };
}

// Validates deleting a custom category (into omitted -> 'inbox') or merging it
// into another category (built-in or custom).
export function validateRemoveCategory(
  slug: unknown,
  into: unknown,
  existing: readonly Category[],
): RemoveValidation {
  if (typeof slug !== 'string' || !KIND_SLUG.test(slug)) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_input',
      message: 'Choose a valid category to remove.',
    };
  }
  if (RESERVED_SLUGS.has(slug)) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_input',
      message: 'Built-in categories cannot be merged or deleted.',
    };
  }
  if (!existing.some((c) => c.slug === slug)) {
    return {
      ok: false,
      status: 404,
      code: 'category_not_found',
      message: 'Category not found.',
    };
  }

  if (into === undefined || into === null || into === '') {
    return { ok: true, slug, into: 'inbox' };
  }
  if (typeof into !== 'string' || !KIND_SLUG.test(into)) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_input',
      message: 'Choose a valid target category.',
    };
  }
  if (into === slug) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_input',
      message: 'Choose a different category to merge into.',
    };
  }
  if (!isBuiltinKind(into) && !existing.some((c) => c.slug === into)) {
    return {
      ok: false,
      status: 404,
      code: 'target_not_found',
      message: 'Target category not found.',
    };
  }

  return { ok: true, slug, into };
}

// Returns valid merge targets for a custom category: other custom categories
// first, then built-ins (with Unsorted last).
export function mergeTargetsFor(
  slug: string,
  existing: readonly Category[],
): { custom: Category[]; builtin: BuiltinKind[] } {
  const custom = existing.filter((c) => c.slug !== slug);
  const builtin: BuiltinKind[] = [
    ...THOUGHT_KINDS.filter((k) => k !== 'inbox'),
    'inbox',
  ];
  return { custom, builtin };
}

// Computes a strictly advancing ISO timestamp for server-side thought moves so
// last-write-wins beats stale copies even within the same millisecond or slight
// client clock skew.
export function moveTimestamp(
  nowMs: number,
  maxExistingUpdatedAt?: string | null,
): string {
  const parsed = maxExistingUpdatedAt ? Date.parse(maxExistingUpdatedAt) : NaN;
  const target = Number.isFinite(parsed) ? Math.max(nowMs, parsed + 1) : nowMs;
  return new Date(target).toISOString();
}
