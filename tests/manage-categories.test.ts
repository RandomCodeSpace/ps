import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  findMatchingCategory,
  isBuiltinKind,
  isCustomSlug,
  mergeTargetsFor,
  moveTimestamp,
  normalizeCategoryLabel,
  validateRemoveCategory,
  validateRenameCategory,
} from '../lib/categories.ts';
import { CATEGORY_LABEL_MAX, type Category } from '../lib/thoughts.ts';

const custom: Category[] = [
  { slug: 'shopping', label: 'Shopping' },
  { slug: 'shopping-list', label: 'Shopping list' },
  { slug: 'garden', label: 'Home Garden' },
];

describe('isBuiltinKind & isCustomSlug', () => {
  test('recognizes built-in kinds and rejects aliases', () => {
    assert.equal(isBuiltinKind('inbox'), true);
    assert.equal(isBuiltinKind('finance'), true);
    assert.equal(isBuiltinKind('idea'), true);
    assert.equal(isBuiltinKind('unsorted'), false);
    assert.equal(isBuiltinKind('vault'), false);
    assert.equal(isBuiltinKind('shopping'), false);
  });

  test('rejects reserved and invalid slugs as custom', () => {
    assert.equal(isCustomSlug('shopping'), true);
    assert.equal(isCustomSlug('home-garden'), true);
    assert.equal(isCustomSlug('inbox'), false);
    assert.equal(isCustomSlug('vault'), false);
    assert.equal(isCustomSlug('unsorted'), false);
    assert.equal(isCustomSlug('Bad Slug!'), false);
    assert.equal(isCustomSlug(''), false);
  });
});

describe('normalizeCategoryLabel', () => {
  test('trims and collapses whitespace', () => {
    assert.deepEqual(normalizeCategoryLabel('  Grocery   Run  '), {
      ok: true,
      label: 'Grocery Run',
      slug: 'grocery-run',
    });
  });

  test('rejects non-strings, empty, punctuation-only, over-long, and reserved names', () => {
    for (const bad of [
      42,
      null,
      '   ',
      '!!!',
      'a'.repeat(CATEGORY_LABEL_MAX + 1),
      'Idea',
      'Vault',
      'Unsorted',
      'Finance',
      'Inbox',
    ]) {
      const res = normalizeCategoryLabel(bad);
      assert.equal(res.ok, false, String(bad));
      if (!res.ok) assert.equal(res.status, 400);
    }
  });
});

describe('validateRenameCategory', () => {
  test('allows renaming a custom category to a valid new label', () => {
    assert.deepEqual(validateRenameCategory('shopping', 'Groceries', custom), {
      ok: true,
      slug: 'shopping',
      label: 'Groceries',
    });
  });

  test('allows changing capitalization or keeping the same label on itself', () => {
    assert.deepEqual(validateRenameCategory('shopping', 'SHOPPING', custom), {
      ok: true,
      slug: 'shopping',
      label: 'SHOPPING',
    });
    assert.deepEqual(validateRenameCategory('shopping', 'Shopping', custom), {
      ok: true,
      slug: 'shopping',
      label: 'Shopping',
    });
  });

  test('allows renaming a previously renamed category back to its own slug label', () => {
    const renamed: Category[] = [
      { slug: 'shopping', label: 'Errands' },
      { slug: 'garden', label: 'Garden' },
    ];
    assert.deepEqual(validateRenameCategory('shopping', 'Shopping', renamed), {
      ok: true,
      slug: 'shopping',
      label: 'Shopping',
    });
  });

  test('rejects renaming built-in or reserved slugs', () => {
    for (const slug of ['inbox', 'idea', 'finance', 'vault', 'unsorted']) {
      const res = validateRenameCategory(slug, 'New Name', custom);
      assert.equal(res.ok, false, slug);
      if (!res.ok) assert.equal(res.status, 400);
    }
  });

  test('rejects malformed or missing custom slugs', () => {
    const bad = validateRenameCategory('Bad!', 'Groceries', custom);
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.status, 400);

    const missing = validateRenameCategory('nonexistent', 'Groceries', custom);
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.equal(missing.status, 404);
  });

  test('rejects reserved new labels', () => {
    for (const label of ['Vault', 'Unsorted', 'Reminder', 'Work']) {
      const res = validateRenameCategory('shopping', label, custom);
      assert.equal(res.ok, false, label);
      if (!res.ok) assert.equal(res.status, 400);
    }
  });

  test('rejects colliding with another category label or slug', () => {
    for (const label of [
      'Shopping list',
      'shopping list',
      'Shopping-List!',
      'Home Garden',
      'Garden',
    ]) {
      const res = validateRenameCategory('shopping', label, custom);
      assert.equal(res.ok, false, label);
      if (!res.ok) {
        assert.equal(res.status, 409);
        assert.equal(res.code, 'category_exists');
      }
    }
  });
});

describe('validateRemoveCategory (merge & delete)', () => {
  test('defaults to inbox when into is omitted or empty (delete)', () => {
    assert.deepEqual(validateRemoveCategory('shopping', undefined, custom), {
      ok: true,
      slug: 'shopping',
      into: 'inbox',
    });
    assert.deepEqual(validateRemoveCategory('shopping', null, custom), {
      ok: true,
      slug: 'shopping',
      into: 'inbox',
    });
    assert.deepEqual(validateRemoveCategory('shopping', '', custom), {
      ok: true,
      slug: 'shopping',
      into: 'inbox',
    });
  });

  test('allows merging into another custom category or any built-in kind', () => {
    assert.deepEqual(
      validateRemoveCategory('shopping-list', 'shopping', custom),
      { ok: true, slug: 'shopping-list', into: 'shopping' },
    );
    assert.deepEqual(validateRemoveCategory('shopping-list', 'idea', custom), {
      ok: true,
      slug: 'shopping-list',
      into: 'idea',
    });
    assert.deepEqual(
      validateRemoveCategory('shopping-list', 'finance', custom),
      { ok: true, slug: 'shopping-list', into: 'finance' },
    );
    assert.deepEqual(validateRemoveCategory('shopping-list', 'inbox', custom), {
      ok: true,
      slug: 'shopping-list',
      into: 'inbox',
    });
  });

  test('rejects merging or deleting built-in / reserved categories', () => {
    for (const slug of ['inbox', 'build', 'finance', 'vault', 'unsorted']) {
      const res = validateRemoveCategory(slug, 'idea', custom);
      assert.equal(res.ok, false, slug);
      if (!res.ok) assert.equal(res.status, 400);
    }
  });

  test('rejects merging into self, alias-only reserved slugs, or nonexistent targets', () => {
    const self = validateRemoveCategory('shopping', 'shopping', custom);
    assert.equal(self.ok, false);
    if (!self.ok) assert.equal(self.status, 400);

    const alias = validateRemoveCategory('shopping', 'vault', custom);
    assert.equal(alias.ok, false);
    if (!alias.ok) assert.equal(alias.status, 404);

    const missingTarget = validateRemoveCategory('shopping', 'ghost', custom);
    assert.equal(missingTarget.ok, false);
    if (!missingTarget.ok) {
      assert.equal(missingTarget.status, 404);
      assert.equal(missingTarget.code, 'target_not_found');
    }

    const missingSource = validateRemoveCategory('ghost', 'shopping', custom);
    assert.equal(missingSource.ok, false);
    if (!missingSource.ok) {
      assert.equal(missingSource.status, 404);
      assert.equal(missingSource.code, 'category_not_found');
    }
  });
});

describe('findMatchingCategory, mergeTargetsFor, moveTimestamp', () => {
  test('finds a category renamed away from its original slug', () => {
    const renamed: Category[] = [{ slug: 'shopping', label: 'Errands' }];
    assert.deepEqual(findMatchingCategory(renamed, 'Errands', 'errands'), {
      slug: 'shopping',
      label: 'Errands',
    });
  });

  test('mergeTargetsFor excludes the source category and keeps Unsorted last', () => {
    const { custom: others, builtin } = mergeTargetsFor('shopping', custom);
    assert.deepEqual(
      others.map((c) => c.slug),
      ['shopping-list', 'garden'],
    );
    assert.equal(builtin.at(-1), 'inbox');
    assert.ok(builtin.includes('finance'));
  });

  test('moveTimestamp uses now normally and advances past equal or future timestamps', () => {
    const nowMs = Date.parse('2026-12-04T09:00:00.000Z');
    assert.equal(
      moveTimestamp(nowMs, '2026-12-04T08:59:59.000Z'),
      '2026-12-04T09:00:00.000Z',
    );
    assert.equal(
      moveTimestamp(nowMs, '2026-12-04T09:00:00.000Z'),
      '2026-12-04T09:00:00.001Z',
    );
    assert.equal(
      moveTimestamp(nowMs, '2026-12-04T09:05:00.000Z'),
      '2026-12-04T09:05:00.001Z',
    );
    assert.equal(moveTimestamp(nowMs, null), '2026-12-04T09:00:00.000Z');
  });
});
