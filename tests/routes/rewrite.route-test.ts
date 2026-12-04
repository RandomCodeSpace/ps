import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createRouteHarness, type RouteHarness } from './harness.ts';

const USER = { userId: 'rewrite-user', email: 'rw@example.test' };
const NOTE = {
  body: 'Buy shoes\nNot decided yet',
  kind: 'errand',
  question: 'What are the shoes for?',
  answer: 'casual office wear',
};

async function rewrite(harness: RouteHarness, body: unknown) {
  const res = await harness.request('/api/thoughts/rewrite', {
    user: USER,
    body,
  });
  return { status: res.status, data: (await res.json()) as unknown };
}

describe('POST /api/thoughts/rewrite without OLLAMA_API_KEY', () => {
  let harness: RouteHarness;
  before(async () => {
    harness = await createRouteHarness();
  });
  after(async () => {
    await harness.dispose();
  });

  test('keeps the note and calls nothing', async () => {
    assert.deepEqual(await rewrite(harness, NOTE), {
      status: 200,
      data: { body: null },
    });
    assert.equal(harness.outboundCalls.length, 0);
  });
});

describe('POST /api/thoughts/rewrite', () => {
  let harness: RouteHarness;
  before(async () => {
    harness = await createRouteHarness({ ollamaApiKey: 'stub-rewrite-key' });
  });
  after(async () => {
    await harness.dispose();
  });

  test('returns the model rewrite of the note', async () => {
    harness.clearOutbound();
    harness.setOutbound(() => ({
      body: {
        message: {
          content: '{"note": "Buy shoes\\nCasual, for office wear"}',
        },
      },
    }));
    assert.deepEqual(await rewrite(harness, NOTE), {
      status: 200,
      data: { body: 'Buy shoes\nCasual, for office wear' },
    });
    assert.equal(harness.outboundCalls.length, 1);
    assert.equal(harness.outboundCalls[0]?.url, 'https://ollama.com/api/chat');
    assert.match(
      harness.outboundCalls[0]?.bodyText ?? '',
      /casual office wear/,
    );
  });

  test('never sends Vault notes or Vault answers to the model', async () => {
    harness.clearOutbound();
    for (const body of [
      { ...NOTE, kind: 'finance' },
      { ...NOTE, body: 'Pay the credit card bill' },
      { ...NOTE, answer: 'from the salary account' },
    ])
      assert.deepEqual(await rewrite(harness, body), {
        status: 200,
        data: { body: null },
      });
    assert.equal(harness.outboundCalls.length, 0);
  });

  test('keeps the note when the model fails or replies badly', async () => {
    harness.setOutbound(() => ({ status: 500, body: { error: 'down' } }));
    assert.deepEqual((await rewrite(harness, NOTE)).data, { body: null });
    harness.setOutbound(() => ({ body: { message: { content: 'sorry' } } }));
    assert.deepEqual((await rewrite(harness, NOTE)).data, { body: null });
  });

  test('rejects bad input and signed-out requests', async () => {
    assert.equal(
      (await rewrite(harness, { ...NOTE, answer: ' ' })).status,
      400,
    );
    assert.equal((await rewrite(harness, [NOTE])).status, 400);
    const res = await harness.request('/api/thoughts/rewrite', {
      user: null,
      body: NOTE,
    });
    assert.equal(res.status, 401);
  });
});
