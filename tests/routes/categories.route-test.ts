import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Category } from '../../lib/thoughts.ts';
import { createRouteHarness, type RouteHarness } from './harness.ts';

const USER_A = { userId: 'cat-user-a', email: 'cata@example.test' };
const USER_B = { userId: 'cat-user-b', email: 'catb@example.test' };

type CategoryResponse = {
  category: Category;
  categories: Category[];
};

describe('POST /api/categories', () => {
  let harness: RouteHarness;

  before(async () => {
    harness = await createRouteHarness();
  });

  after(async () => {
    await harness.dispose();
  });

  test('creates a category with 201 and normalizes label and slug', async () => {
    const res = await harness.request('/api/categories', {
      user: USER_A,
      body: { label: '  Home   Garden  ' },
    });
    assert.equal(res.status, 201);
    const data = (await res.json()) as CategoryResponse;
    assert.deepEqual(data.category, {
      slug: 'home-garden',
      label: 'Home Garden',
    });
    assert.deepEqual(data.categories, [
      { slug: 'home-garden', label: 'Home Garden' },
    ]);
  });

  test('is idempotent when creating a label with an existing slug', async () => {
    const res = await harness.request('/api/categories', {
      user: USER_A,
      body: { label: 'home garden!' },
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as CategoryResponse;
    assert.deepEqual(data.category, {
      slug: 'home-garden',
      label: 'Home Garden',
    });
    assert.equal(data.categories.length, 1);
  });

  test('rejects reserved built-in category names with 400', async () => {
    for (const label of [
      'Idea',
      'Build',
      'Finance',
      'Vault',
      'Unsorted',
      'Inbox',
      'Reminder',
      'Trip',
    ]) {
      const res = await harness.request('/api/categories', {
        user: USER_A,
        body: { label },
      });
      assert.equal(res.status, 400, `expected 400 for reserved "${label}"`);
      const err = (await res.json()) as { error?: { code?: string } };
      assert.equal(err.error?.code, 'invalid_input');
    }
  });

  test('rejects invalid labels with 400', async () => {
    for (const body of [
      {},
      { label: 123 },
      { label: '   ' },
      { label: '!!!' },
      { label: 'a'.repeat(25) },
    ]) {
      const res = await harness.request('/api/categories', {
        user: USER_A,
        body,
      });
      assert.equal(res.status, 400);
      const err = (await res.json()) as { error?: { code?: string } };
      assert.equal(err.error?.code, 'invalid_input');
    }
  });

  test('enforces the cap of 100 categories per user while isolating other users', async () => {
    const capUser = { userId: 'cat-cap-user', email: 'cap@example.test' };

    for (let i = 1; i <= 100; i++) {
      const res = await harness.request('/api/categories', {
        user: capUser,
        body: { label: `Topic ${i}` },
      });
      assert.equal(res.status, 201, `expected 201 on category #${i}`);
      if (i === 100) {
        const data = (await res.json()) as CategoryResponse;
        assert.equal(data.categories.length, 100);
      }
    }

    // 101st distinct category is rejected.
    const overRes = await harness.request('/api/categories', {
      user: capUser,
      body: { label: 'Topic 101' },
    });
    assert.equal(overRes.status, 400);
    const overErr = (await overRes.json()) as {
      error?: { code?: string; message?: string };
    };
    assert.equal(overErr.error?.code, 'invalid_input');
    assert.match(overErr.error?.message ?? '', /100/);

    // Repeating an existing category while at the cap still succeeds idempotently.
    const repeatRes = await harness.request('/api/categories', {
      user: capUser,
      body: { label: 'Topic 100' },
    });
    assert.equal(repeatRes.status, 200);
    const repeatData = (await repeatRes.json()) as CategoryResponse;
    assert.equal(repeatData.categories.length, 100);

    // Another user is completely isolated: neither sees capUser's categories nor shares the cap.
    const userBRes = await harness.request('/api/categories', {
      user: USER_B,
      body: { label: 'Home Garden' },
    });
    assert.equal(userBRes.status, 201);
    const userBData = (await userBRes.json()) as CategoryResponse;
    assert.deepEqual(userBData.categories, [
      { slug: 'home-garden', label: 'Home Garden' },
    ]);
  });
});
