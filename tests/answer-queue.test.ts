import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  type Answer,
  type AnswerStore,
  answerOutcome,
  applyAnswer,
  flushAnswers,
} from '../lib/answer-queue.ts';

const KEY = 'kind:00000000-0000-4000-8000-000000000001';
const link = (id: string): Answer => ({ action: 'link', id, accept: true });

function memory(initial: Answer[]): AnswerStore & { list: Answer[] } {
  const store = {
    list: [...initial],
    read: async () => [...store.list],
    shift: async () => void store.list.shift(),
  };
  return store;
}

describe('answerOutcome', () => {
  test('keeps answers that can still succeed', () => {
    for (const status of [null, 401, 408, 429, 500, 503])
      assert.equal(answerOutcome(status), 'wait');
  });
  test('drops answers the server rejects for good', () => {
    for (const status of [400, 403, 404, 413, 415])
      assert.equal(answerOutcome(status), 'drop');
  });
  test('accepts 2xx', () => assert.equal(answerOutcome(204), 'sent'));
});

describe('flushAnswers', () => {
  test('sends in order and empties the queue', async () => {
    const store = memory([link('a'), link('b'), link('c')]);
    const sent: Answer[] = [];
    const empty = await flushAnswers(store, async (answer) => {
      sent.push(answer);
      return 204;
    });
    assert.equal(empty, true);
    assert.deepEqual(sent, [link('a'), link('b'), link('c')]);
    assert.deepEqual(store.list, []);
  });

  test('stops at the first answer that must wait and keeps the rest', async () => {
    const store = memory([link('a'), link('b'), link('c')]);
    let calls = 0;
    // First send succeeds, second never gets a response.
    const empty = await flushAnswers(store, async () =>
      calls++ === 0 ? 204 : null,
    );
    assert.equal(empty, false);
    assert.deepEqual(store.list, [link('b'), link('c')]);
  });

  test('a rejected answer does not wedge the queue', async () => {
    const store = memory([link('bad'), link('b')]);
    const sent: Answer[] = [];
    await flushAnswers(store, async (answer) => {
      sent.push(answer);
      return 'id' in answer && answer.id === 'bad' ? 400 : 204;
    });
    assert.deepEqual(sent, [link('bad'), link('b')]);
    assert.deepEqual(store.list, []);
  });

  test('401 keeps everything for after sign-in', async () => {
    const store = memory([link('a'), link('b')]);
    assert.equal(await flushAnswers(store, async () => 401), false);
    assert.equal(store.list.length, 2);
  });

  test('an answer queued during a send is kept and sent', async () => {
    const store = memory([link('a')]);
    const sent: Answer[] = [];
    await flushAnswers(store, async (answer) => {
      if (sent.length === 0) store.list.push(link('late'));
      sent.push(answer);
      return 204;
    });
    assert.deepEqual(sent, [link('a'), link('late')]);
    assert.deepEqual(store.list, []);
  });
});

describe('applyAnswer', () => {
  const data = {
    links: [{ id: 'l1', aId: 'a', bId: 'b', confidence: 0.8 }],
    deferrals: [{ key: KEY, count: 1, until: '2026-12-04T00:00:00.000Z' }],
  };

  test('an answered link leaves the list', () => {
    assert.deepEqual(applyAnswer(data, link('l1')).links, []);
  });

  test('Later counts up and moves the date', () => {
    const until = '2026-12-05T00:00:00.000Z';
    const next = applyAnswer(data, { action: 'defer', key: KEY, until });
    assert.deepEqual(next.deferrals, [{ key: KEY, count: 2, until }]);
    // Replaying the same answer does not count twice.
    assert.deepEqual(
      applyAnswer(next, { action: 'defer', key: KEY, until }).deferrals,
      [{ key: KEY, count: 2, until }],
    );
  });

  test('reset forgets the deferral', () => {
    assert.deepEqual(
      applyAnswer(data, { action: 'reset', key: KEY }).deferrals,
      [],
    );
  });
});
