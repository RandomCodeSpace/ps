import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { readChoice } from '../lib/clef.ts';
import {
  buildQuestions,
  candidatePairs,
  type Deferral,
  type Link,
  pairKey,
  STALE_AFTER,
} from '../lib/sounding.ts';
import type { Thought } from '../lib/thoughts.ts';

const NOW = new Date('2026-12-04T10:00:00.000Z');
let n = 0;
function thought(over: Partial<Thought> = {}): Thought {
  n++;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    kind: 'idea',
    body: `note ${n}`,
    dueAt: null,
    doneAt: null,
    deleted: false,
    createdAt: `2026-12-0${(n % 3) + 1}T08:00:00.000Z`,
    updatedAt: '2026-12-01T08:00:00.000Z',
    ...over,
  };
}
const link = (a: Thought, b: Thought, confidence = 0.8): Link => ({
  id: `11111111-0000-4000-8000-${a.id.slice(-6)}${b.id.slice(-6)}`,
  aId: a.id,
  bId: b.id,
  confidence,
});
const none = { links: [], deferrals: [] };

describe('candidatePairs', () => {
  const a = thought({ body: 'Move to devpod authentication' });
  const b = thought({ body: 'Devpod auth token expires daily' });
  const c = thought({ body: 'Ladakh trip in June' });
  const d = thought({ body: 'Update and use the decision api' });

  test('pairs thoughts that share a meaningful word, ordered ids', () => {
    const pairs = candidatePairs([a, b, c, d], new Set());
    assert.deepEqual(pairs, [[a.id, b.id].sort()]);
  });

  test('skips pairs already judged', () => {
    assert.deepEqual(
      candidatePairs([a, b, c], new Set([pairKey(b.id, a.id)])),
      [],
    );
  });

  test('ignores stop words and short words', () => {
    const x = thought({ body: 'the plan for it' });
    const y = thought({ body: 'the idea for it' });
    assert.deepEqual(candidatePairs([x, y], new Set()), []);
  });

  test('caps the number of pairs', () => {
    const many = Array.from({ length: 10 }, () =>
      thought({ body: 'aloft map' }),
    );
    assert.equal(candidatePairs(many, new Set(), 4).length, 4);
  });
});

describe('buildQuestions', () => {
  test('asks overdue reminders, then links, then unsorted thoughts', () => {
    const inbox = thought({ kind: 'inbox' });
    const due = thought({
      kind: 'reminder',
      dueAt: '2026-12-04T09:00:00.000Z',
    });
    const a = thought();
    const b = thought();
    const { ask } = buildQuestions(
      [inbox, due, a, b],
      { links: [link(a, b)], deferrals: [] },
      NOW,
    );
    assert.deepEqual(
      ask.map((q) => q.type),
      ['due', 'link', 'kind'],
    );
  });

  test('skips reminders not yet due, done, or deleted', () => {
    const later = thought({ dueAt: '2026-12-04T11:00:00.000Z' });
    const done = thought({
      dueAt: '2026-12-04T09:00:00.000Z',
      doneAt: '2026-12-04T09:05:00.000Z',
    });
    const gone = thought({ dueAt: '2026-12-04T09:00:00.000Z', deleted: true });
    assert.equal(buildQuestions([later, done, gone], none, NOW).ask.length, 0);
  });

  test('never asks about a link touching a Vault thought', () => {
    const a = thought();
    const money = thought({ kind: 'idea', body: 'Raise my SIP' });
    const vault = thought({ kind: 'finance' });
    const { ask } = buildQuestions(
      [a, money, vault],
      { links: [link(a, money), link(a, vault)], deferrals: [] },
      NOW,
    );
    assert.equal(ask.length, 0);
  });

  test('drops links whose thought was deleted', () => {
    const a = thought();
    const b = thought({ deleted: true });
    assert.equal(
      buildQuestions([a, b], { links: [link(a, b)], deferrals: [] }, NOW).ask
        .length,
      0,
    );
  });

  test('a deferred question waits until its day, then returns', () => {
    const t = thought({ kind: 'inbox' });
    const waiting: Deferral = {
      key: `kind:${t.id}`,
      count: 1,
      until: '2026-12-05T00:00:00.000Z',
    };
    assert.equal(
      buildQuestions([t], { links: [], deferrals: [waiting] }, NOW).ask.length,
      0,
    );
    const back = { ...waiting, until: '2026-12-04T00:00:00.000Z' };
    assert.equal(
      buildQuestions([t], { links: [], deferrals: [back] }, NOW).ask.length,
      1,
    );
  });

  test(`after ${STALE_AFTER} deferrals a question is set aside`, () => {
    const t = thought({ kind: 'inbox' });
    const stale: Deferral = {
      key: `kind:${t.id}`,
      count: STALE_AFTER,
      until: '2026-12-01T00:00:00.000Z',
    };
    const result = buildQuestions([t], { links: [], deferrals: [stale] }, NOW);
    assert.equal(result.ask.length, 0);
    assert.equal(result.stale.length, 1);
  });

  test('asks at most five at a time', () => {
    const inbox = Array.from({ length: 8 }, () => thought({ kind: 'inbox' }));
    assert.equal(buildQuestions(inbox, none, NOW).ask.length, 5);
  });
});

describe('readChoice (link verdict)', () => {
  test('returns the most likely of the offered options', () => {
    const data = {
      answers: { p0: { type: 'choice', probabilities: { yes: 0.3, no: 0.7 } } },
    };
    assert.deepEqual(readChoice(data, 'p0', ['yes', 'no']), {
      option: 'no',
      probability: 0.7,
    });
  });
});
