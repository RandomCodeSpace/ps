import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Thought } from '../../lib/thoughts.ts';
import { createRouteHarness, type RouteHarness } from './harness.ts';

const USER = { userId: 'consolidate-user', email: 'co@example.test' };
const CLEF = 'https://ollama.com/v1/systemone';

function inbox(body: string, updatedAt: string): Thought {
  return {
    id: crypto.randomUUID(),
    kind: 'inbox',
    body,
    dueAt: null,
    doneAt: null,
    deleted: false,
    createdAt: updatedAt,
    updatedAt,
  };
}

async function push(harness: RouteHarness, changes: Thought[]) {
  const res = await harness.request('/api/thoughts/sync', {
    user: USER,
    body: { since: null, owner: null, changes },
  });
  assert.equal(res.status, 200);
}

function row(harness: RouteHarness, id: string) {
  return harness.db
    .prepare(
      'select kind, body, updated_at as updatedAt from thoughts where id = ?',
    )
    .bind(id)
    .first<{ kind: string; body: string; updatedAt: string }>();
}

// The reply comes first; the work finishes afterwards.
async function until<T>(read: () => Promise<T>, done: (value: T) => boolean) {
  for (let i = 0; i < 50; i++) {
    const value = await read();
    if (done(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return read();
}

describe('POST /api/consolidate without OLLAMA_API_KEY', () => {
  let harness: RouteHarness;
  before(async () => {
    harness = await createRouteHarness();
  });
  after(async () => {
    await harness.dispose();
  });

  test('replies 204 and calls nothing', async () => {
    await push(harness, [inbox('Buy running shoes', new Date().toISOString())]);
    const res = await harness.request('/api/consolidate', { user: USER });
    assert.equal(res.status, 204);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(harness.outboundCalls.length, 0);
  });
});

describe('POST /api/consolidate', () => {
  let harness: RouteHarness;
  before(async () => {
    harness = await createRouteHarness({
      ollamaApiKey: 'stub-consolidate-key',
    });
  });
  after(async () => {
    await harness.dispose();
  });

  test('sorts unsorted notes after replying, never sends Vault notes, and lets a newer device edit win', async () => {
    harness.clearOutbound();
    harness.setOutbound((call) => {
      if (call.url !== CLEF) return { body: { message: { content: '{}' } } };
      const { questions } = call.json as { questions: Record<string, unknown> };
      const answers = Object.fromEntries(
        Object.keys(questions)
          .filter((key) => key.startsWith('t'))
          .map((key) => [
            key,
            { type: 'choice', probabilities: { build: 0.85, idea: 0.15 } },
          ]),
      );
      return { body: { answers } };
    });

    const at = new Date(Date.now() - 60_000).toISOString();
    const shoes = inbox('Buy running shoes', at);
    const edited = inbox('Plan the garden shed', at);
    const vault = inbox('Pay the credit card bill', at);
    await push(harness, [shoes, edited, vault]);

    const res = await harness.request('/api/consolidate', { user: USER });
    assert.equal(res.status, 204);

    const sorted = await until(
      () => row(harness, shoes.id),
      (r) => r?.kind !== 'inbox',
    );
    assert.equal(sorted?.kind, 'build');
    // 1 ms newer than the device's copy, so the device takes it on next sync.
    assert.equal(sorted?.updatedAt, new Date(Date.parse(at) + 1).toISOString());
    assert.equal((await row(harness, vault.id))?.kind, 'inbox');
    for (const call of harness.outboundCalls)
      assert.doesNotMatch(call.bodyText, /credit card/);

    // An edit made on the device before it synced still wins over the sort.
    await until(
      () => row(harness, edited.id),
      (r) => r?.kind !== 'inbox',
    );
    const later = new Date(Date.parse(at) + 5).toISOString();
    await push(harness, [
      { ...edited, body: 'Plan the garden shed, oak', updatedAt: later },
    ]);
    const kept = await row(harness, edited.id);
    assert.equal(kept?.body, 'Plan the garden shed, oak');
    assert.equal(kept?.kind, 'inbox');
  });

  test('only touches the signed-in user', async () => {
    harness.clearOutbound();
    const other = { userId: 'consolidate-other', email: 'cx@example.test' };
    const theirs = inbox('Buy trail shoes', new Date().toISOString());
    const res = await harness.request('/api/thoughts/sync', {
      user: other,
      body: { since: null, owner: null, changes: [theirs] },
    });
    assert.equal(res.status, 200);
    assert.equal(
      (await harness.request('/api/consolidate', { user: USER })).status,
      204,
    );
    await new Promise((resolve) => setTimeout(resolve, 800));
    assert.equal((await row(harness, theirs.id))?.kind, 'inbox');
    for (const call of harness.outboundCalls)
      assert.doesNotMatch(call.bodyText, /trail shoes/);
  });
});
