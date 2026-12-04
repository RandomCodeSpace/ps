import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createRouteHarness, type RouteHarness } from './harness.ts';

const USER = { userId: 'auth-user', email: 'auth@example.test' };

const MUTATING_ROUTES: { path: string; body?: unknown }[] = [
  {
    path: '/api/thoughts/sync',
    body: { since: null, owner: null, changes: [] },
  },
  { path: '/api/categories', body: { label: 'Books' } },
  {
    path: '/api/thoughts/sort',
    body: { thoughts: [{ id: 't1', body: 'Pay ₹500 rent' }] },
  },
  { path: '/api/sounding' },
  { path: '/api/consolidate' },
  {
    path: '/api/sounding/answer',
    body: {
      action: 'reset',
      key: 'kind:11111111-1111-4111-8111-111111111111',
    },
  },
];

describe('API auth and origin enforcement', () => {
  let harness: RouteHarness;

  before(async () => {
    harness = await createRouteHarness();
  });

  after(async () => {
    await harness.dispose();
  });

  test('GET /api/health reports ok against the migrated local D1', async () => {
    const res = await harness.request('/api/health', { method: 'GET' });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok' });
  });

  for (const route of MUTATING_ROUTES) {
    test(`POST ${route.path} returns 401 without auth headers`, async () => {
      const res = await harness.request(route.path, {
        user: null,
        body: route.body,
      });
      assert.equal(res.status, 401);
      const data = (await res.json()) as { error?: { code?: string } };
      assert.equal(data.error?.code, 'unauthenticated');
    });

    test(`POST ${route.path} returns 401 when email header is missing`, async () => {
      const res = await harness.request(route.path, {
        user: null,
        body: route.body,
        headers: { 'oai-authenticated-user-id': USER.userId },
      });
      assert.equal(res.status, 401);
      const data = (await res.json()) as { error?: { code?: string } };
      assert.equal(data.error?.code, 'unauthenticated');
    });

    test(`POST ${route.path} returns 401 when user-id header is missing`, async () => {
      const res = await harness.request(route.path, {
        user: null,
        body: route.body,
        headers: { 'oai-authenticated-user-email': USER.email },
      });
      assert.equal(res.status, 401);
      const data = (await res.json()) as { error?: { code?: string } };
      assert.equal(data.error?.code, 'unauthenticated');
    });

    test(`POST ${route.path} rejects cross-origin Origin header with 403`, async () => {
      const res = await harness.request(route.path, {
        user: USER,
        body: route.body,
        origin: 'https://evil.example',
      });
      assert.equal(res.status, 403);
      const data = (await res.json()) as { error?: { code?: string } };
      assert.equal(data.error?.code, 'forbidden');
    });

    test(`POST ${route.path} rejects Sec-Fetch-Site: cross-site with 403`, async () => {
      const res = await harness.request(route.path, {
        user: USER,
        body: route.body,
        headers: { 'Sec-Fetch-Site': 'cross-site' },
      });
      assert.equal(res.status, 403);
      const data = (await res.json()) as { error?: { code?: string } };
      assert.equal(data.error?.code, 'forbidden');
    });
  }

  for (const route of MUTATING_ROUTES.filter((r) => r.body !== undefined)) {
    test(`POST ${route.path} rejects non-JSON Content-Type with 415`, async () => {
      const res = await harness.request(route.path, {
        user: USER,
        rawBody: '{}',
        headers: { 'Content-Type': 'text/plain' },
      });
      assert.equal(res.status, 415);
      const data = (await res.json()) as { error?: { code?: string } };
      assert.equal(data.error?.code, 'unsupported_media_type');
    });
  }
});
