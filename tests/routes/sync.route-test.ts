import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import {
  ownerTag,
  SYNC_BATCH_MAX,
  type SyncResponse,
  type Thought,
} from '../../lib/thoughts.ts';
import { createRouteHarness, type RouteHarness } from './harness.ts';

const USER_A = { userId: 'sync-user-a', email: 'a@example.test' };
const USER_B = { userId: 'sync-user-b', email: 'b@example.test' };

const T0 = '2026-12-04T09:00:00.000Z';
const T1 = '2026-12-04T09:05:00.000Z';
const T2 = '2026-12-04T09:10:00.000Z';

function makeThought(id: string, over: Partial<Thought> = {}): Thought {
  return {
    id,
    kind: 'idea',
    body: 'Default thought body',
    dueAt: null,
    doneAt: null,
    deleted: false,
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

describe('POST /api/thoughts/sync', () => {
  let harness: RouteHarness;

  before(async () => {
    harness = await createRouteHarness();
  });

  after(async () => {
    await harness.dispose();
  });

  test('pushes thoughts (including custom category slugs) and pulls with cursor', async () => {
    const id1 = crypto.randomUUID();
    const id2 = crypto.randomUUID();
    const idDeleted = crypto.randomUUID();

    const pushRes = await harness.request('/api/thoughts/sync', {
      user: USER_A,
      body: {
        since: null,
        owner: null,
        changes: [
          makeThought(id1, { body: '  Build a rain gauge  ' }),
          makeThought(id2, {
            kind: 'home-garden',
            body: 'Plant basil on balcony',
            dueAt: T1,
          }),
          makeThought(idDeleted, {
            deleted: true,
            body: 'Secret text should not persist',
            dueAt: T1,
            doneAt: T2,
          }),
        ],
      },
    });
    assert.equal(pushRes.status, 200);
    const pushed = (await pushRes.json()) as SyncResponse;
    assert.equal(pushed.owner, await ownerTag(USER_A.userId));
    assert.equal(pushed.more, false);
    assert.ok(pushed.cursor !== null);

    const byId = new Map(pushed.thoughts.map((t) => [t.id, t]));
    assert.equal(byId.get(id1)?.body, 'Build a rain gauge');
    assert.equal(byId.get(id2)?.kind, 'home-garden');
    assert.equal(byId.get(id2)?.dueAt, T1);
    assert.deepEqual(
      [
        byId.get(idDeleted)?.deleted,
        byId.get(idDeleted)?.body,
        byId.get(idDeleted)?.dueAt,
        byId.get(idDeleted)?.doneAt,
      ],
      [true, '', null, null],
    );

    // Wait past the previous syncedAt millisecond so the next push gets a strictly newer cursor.
    await new Promise((resolve) => setTimeout(resolve, 15));
    const afterFirst = new Date(Date.parse(pushed.cursor) + 1).toISOString();

    const id3 = crypto.randomUUID();
    const nextRes = await harness.request('/api/thoughts/sync', {
      user: USER_A,
      body: {
        since: afterFirst,
        owner: pushed.owner,
        changes: [makeThought(id3, { body: 'Later thought', updatedAt: T1 })],
      },
    });
    assert.equal(nextRes.status, 200);
    const nextData = (await nextRes.json()) as SyncResponse;
    assert.deepEqual(
      nextData.thoughts.map((t) => t.id),
      [id3],
    );
    assert.ok(nextData.cursor !== null && nextData.cursor > pushed.cursor);

    // Pulling with a future cursor returns no rows and keeps the provided cursor.
    const future = '2099-01-01T00:00:00.000Z';
    const emptyRes = await harness.request('/api/thoughts/sync', {
      user: USER_A,
      body: { since: future, owner: pushed.owner, changes: [] },
    });
    assert.equal(emptyRes.status, 200);
    const emptyData = (await emptyRes.json()) as SyncResponse;
    assert.deepEqual(emptyData.thoughts, []);
    assert.equal(emptyData.cursor, future);
  });

  test('enforces last-write-wins on client updatedAt', async () => {
    const id = crypto.randomUUID();
    const user = { userId: 'sync-lww-user', email: 'lww@example.test' };

    // Initial write at T1.
    const r1 = await harness.request('/api/thoughts/sync', {
      user,
      body: {
        since: null,
        owner: null,
        changes: [makeThought(id, { body: 'version-1', updatedAt: T1 })],
      },
    });
    assert.equal(r1.status, 200);

    // Older write (T0 < T1) is ignored.
    const rOlder = await harness.request('/api/thoughts/sync', {
      user,
      body: {
        since: null,
        owner: null,
        changes: [makeThought(id, { body: 'stale-v0', updatedAt: T0 })],
      },
    });
    assert.equal(rOlder.status, 200);
    const olderData = (await rOlder.json()) as SyncResponse;
    assert.equal(
      olderData.thoughts.find((t) => t.id === id)?.body,
      'version-1',
    );

    // Equal updatedAt (T1 == T1) does not overwrite (strict >).
    const rSame = await harness.request('/api/thoughts/sync', {
      user,
      body: {
        since: null,
        owner: null,
        changes: [makeThought(id, { body: 'same-ts', updatedAt: T1 })],
      },
    });
    assert.equal(rSame.status, 200);
    const sameData = (await rSame.json()) as SyncResponse;
    assert.equal(sameData.thoughts.find((t) => t.id === id)?.body, 'version-1');

    // Newer write (T2 > T1) wins.
    const rNewer = await harness.request('/api/thoughts/sync', {
      user,
      body: {
        since: null,
        owner: null,
        changes: [
          makeThought(id, {
            kind: 'build',
            body: 'version-2',
            updatedAt: T2,
          }),
        ],
      },
    });
    assert.equal(rNewer.status, 200);
    const newerData = (await rNewer.json()) as SyncResponse;
    const saved = newerData.thoughts.find((t) => t.id === id);
    assert.equal(saved?.body, 'version-2');
    assert.equal(saved?.kind, 'build');
    assert.equal(saved?.updatedAt, T2);
  });

  test('rejects owner mismatch with 409 before writing anything', async () => {
    const tagB = await ownerTag(USER_B.userId);
    const rejectedId = crypto.randomUUID();

    const res = await harness.request('/api/thoughts/sync', {
      user: USER_A,
      body: {
        since: null,
        owner: tagB,
        changes: [makeThought(rejectedId, { body: 'Must not be saved' })],
      },
    });
    assert.equal(res.status, 409);
    const err = (await res.json()) as { error?: { code?: string } };
    assert.equal(err.error?.code, 'owner_mismatch');

    const row = await harness.db
      .prepare('select id from thoughts where id = ?')
      .bind(rejectedId)
      .first<{ id: string }>();
    assert.equal(row, null);
  });

  test('isolates thoughts across users and prevents cross-user ID overwrite', async () => {
    const sharedId = crypto.randomUUID();

    const pushA = await harness.request('/api/thoughts/sync', {
      user: USER_A,
      body: {
        since: null,
        owner: null,
        changes: [
          makeThought(sharedId, { body: 'User A private note', updatedAt: T0 }),
        ],
      },
    });
    assert.equal(pushA.status, 200);

    // User B cannot see User A's thoughts and cannot overwrite User A's row using the same UUID.
    const attackB = await harness.request('/api/thoughts/sync', {
      user: USER_B,
      body: {
        since: null,
        owner: null,
        changes: [
          makeThought(sharedId, {
            body: 'User B overwrite attempt',
            updatedAt: T2,
          }),
        ],
      },
    });
    assert.equal(attackB.status, 200);
    const dataB = (await attackB.json()) as SyncResponse;
    assert.equal(
      dataB.thoughts.find((t) => t.id === sharedId),
      undefined,
    );

    // User A still has their original row untouched.
    const pullA = await harness.request('/api/thoughts/sync', {
      user: USER_A,
      body: { since: null, owner: null, changes: [] },
    });
    assert.equal(pullA.status, 200);
    const dataA = (await pullA.json()) as SyncResponse;
    const rowA = dataA.thoughts.find((t) => t.id === sharedId);
    assert.equal(rowA?.body, 'User A private note');
    assert.equal(rowA?.updatedAt, T0);
  });

  describe('validation 400s', () => {
    const cases: [string, unknown][] = [
      ['non-object body', []],
      [
        'invalid since format',
        { since: '2026-12-04', owner: null, changes: [] },
      ],
      ['non-string since', { since: 123, owner: null, changes: [] }],
      ['invalid owner tag', { since: null, owner: 'not-hex', changes: [] }],
      [
        'uppercase owner tag',
        { since: null, owner: 'A'.repeat(64), changes: [] },
      ],
      ['non-array changes', { since: null, owner: null, changes: 'bad' }],
      [
        `more than ${SYNC_BATCH_MAX} changes`,
        {
          since: null,
          owner: null,
          changes: Array.from({ length: SYNC_BATCH_MAX + 1 }, () =>
            makeThought(crypto.randomUUID()),
          ),
        },
      ],
      [
        'thought with non-UUID id',
        {
          since: null,
          owner: null,
          changes: [makeThought('not-a-uuid')],
        },
      ],
      [
        'thought with invalid kind slug',
        {
          since: null,
          owner: null,
          changes: [makeThought(crypto.randomUUID(), { kind: 'Bad Kind!' })],
        },
      ],
      [
        'thought with empty body when not deleted',
        {
          since: null,
          owner: null,
          changes: [makeThought(crypto.randomUUID(), { body: '   ' })],
        },
      ],
      [
        'thought with non-ISO updatedAt',
        {
          since: null,
          owner: null,
          changes: [
            makeThought(crypto.randomUUID(), { updatedAt: '2026-12-04' }),
          ],
        },
      ],
    ];

    for (const [label, body] of cases) {
      test(`rejects ${label} with 400`, async () => {
        const res = await harness.request('/api/thoughts/sync', {
          user: USER_A,
          body,
        });
        assert.equal(res.status, 400);
        const err = (await res.json()) as { error?: { code?: string } };
        assert.equal(err.error?.code, 'invalid_input');
      });
    }

    test('rejects malformed JSON body with 400', async () => {
      const res = await harness.request('/api/thoughts/sync', {
        user: USER_A,
        rawBody: '{not valid json',
        headers: { 'Content-Type': 'application/json' },
      });
      assert.equal(res.status, 400);
      const err = (await res.json()) as { error?: { code?: string } };
      assert.equal(err.error?.code, 'invalid_input');
    });
  });
});
