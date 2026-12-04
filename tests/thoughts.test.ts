import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { readSortAnswer } from '../lib/clef.ts';
import {
  type LocalThought,
  mergeThought,
  ownerTag,
  parseThought,
  type Thought,
  VAULT_PATTERN,
} from '../lib/thoughts.ts';

const T0 = '2026-12-04T09:00:00.000Z';
const T1 = '2026-12-04T09:00:00.001Z';
const T2 = '2026-12-04T09:05:00.000Z';

function thought(over: Partial<Thought> = {}): Thought {
  return {
    id: '3f2a6c1e-8b4d-4c2a-9e1f-0a1b2c3d4e5f',
    kind: 'idea',
    body: 'Make the map remember where I left it',
    dueAt: null,
    doneAt: null,
    deleted: false,
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}
const local = (over: Partial<LocalThought> = {}): LocalThought => ({
  ...thought(),
  dirty: false,
  ...over,
});

describe('mergeThought (last write wins)', () => {
  test('a new server row is kept', () => {
    assert.deepEqual(mergeThought(undefined, undefined, thought()), local());
  });

  test('a pushed edit is marked clean once acknowledged', () => {
    const mine = local({ dirty: true, updatedAt: T1 });
    assert.equal(mergeThought(mine, T1, undefined)?.dirty, false);
  });

  test('an edit made while the push was in flight stays dirty', () => {
    const mine = local({ dirty: true, updatedAt: T2, body: 'newer' });
    const kept = mergeThought(mine, T1, thought({ updatedAt: T1 }));
    assert.equal(kept?.dirty, true);
    assert.equal(kept?.body, 'newer');
  });

  test('an unsent local edit beats an older server copy', () => {
    const mine = local({ dirty: true, updatedAt: T2, body: 'mine' });
    const kept = mergeThought(mine, undefined, thought({ updatedAt: T1 }));
    assert.equal(kept?.body, 'mine');
  });

  test('a newer edit from another device replaces an unsent local edit', () => {
    const mine = local({ dirty: true, updatedAt: T1, body: 'mine' });
    const kept = mergeThought(
      mine,
      undefined,
      thought({ updatedAt: T2, body: 'theirs' }),
    );
    assert.deepEqual(kept, local({ updatedAt: T2, body: 'theirs' }));
  });

  test('a server delete replaces a clean local copy', () => {
    const kept = mergeThought(
      local(),
      undefined,
      thought({ updatedAt: T1, deleted: true, body: '' }),
    );
    assert.equal(kept?.deleted, true);
    assert.equal(kept?.body, '');
  });

  test('an echo of the same version is accepted without change', () => {
    assert.deepEqual(mergeThought(local(), undefined, thought()), local());
  });
});

describe('parseThought (sync input)', () => {
  test('accepts a valid thought and trims the body', () => {
    assert.equal(parseThought(thought({ body: '  hi  ' })).body, 'hi');
  });

  test('accepts a user category slug as the kind', () => {
    assert.equal(
      parseThought(thought({ kind: 'home-garden' })).kind,
      'home-garden',
    );
  });

  test('a deleted thought loses its text and dates', () => {
    const parsed = parseThought(
      thought({ deleted: true, dueAt: T1, doneAt: T2, body: 'secret' }),
    );
    assert.deepEqual(
      [parsed.body, parsed.dueAt, parsed.doneAt],
      ['', null, null],
    );
  });

  const rejects: [string, unknown][] = [
    ['null', null],
    ['an array', []],
    ['a non-UUID id', thought({ id: 'x' })],
    ['a kind that is not a slug', { ...thought(), kind: 'Evil Kind!' }],
    ['an over-long kind', { ...thought(), kind: 'a'.repeat(33) }],
    ['an empty body', thought({ body: '   ' })],
    ['an oversized body', thought({ body: 'a'.repeat(4_001) })],
    ['a non-boolean deleted', { ...thought(), deleted: 'no' }],
    ['a loose timestamp', thought({ updatedAt: '2026-12-04' })],
    ['a bad dueAt', { ...thought(), dueAt: 5 }],
  ];
  for (const [name, value] of rejects)
    test(`rejects ${name}`, () => assert.throws(() => parseThought(value)));
});

describe('VAULT_PATTERN (never sent to AI)', () => {
  for (const text of [
    'Increase SIP by 5k',
    'EMI due on the 5th',
    'Pay ₹12,000 rent',
    'File income tax',
    'Investing plan for 2027',
  ])
    test(`catches "${text}"`, () => assert.match(text, VAULT_PATTERN));

  for (const text of ['Call Ravi about the lease', 'Syntax error in parser'])
    test(`leaves "${text}" alone`, () =>
      assert.doesNotMatch(text, VAULT_PATTERN));
});

// Shape from docs.ollama.com/api/systemone; not a captured live response.
const clef = {
  answers: {
    t0: {
      type: 'choice',
      choice: 'build',
      probabilities: { build: 0.72, idea: 0.2, tech: 0.08 },
      confidence: 0.61,
    },
    t1: {
      type: 'choice',
      choice: 'finance',
      probabilities: { finance: 0.9, trip: 0.1 },
    },
    t2: { type: 'yes_no', probability: 0.9 },
    t3: { type: 'choice', probabilities: { idea: 2, tech: 'x' } },
  },
};

describe('readSortAnswer (Clef response)', () => {
  test('takes the top probability, not the uncalibrated confidence', () => {
    assert.deepEqual(readSortAnswer(clef, 't0'), {
      kind: 'build',
      confidence: 0.72,
    });
  });

  test('ignores options it never offered, such as finance', () => {
    assert.deepEqual(readSortAnswer(clef, 't1'), {
      kind: 'trip',
      confidence: 0.1,
    });
  });

  test('rejects a non-choice answer', () => {
    assert.equal(readSortAnswer(clef, 't2'), null);
  });

  test('rejects out-of-range or non-numeric probabilities', () => {
    assert.equal(readSortAnswer(clef, 't3'), null);
  });

  test('rejects a missing answer or garbage response', () => {
    assert.equal(readSortAnswer(clef, 't9'), null);
    assert.equal(readSortAnswer('nope', 't0'), null);
    assert.equal(readSortAnswer(null, 't0'), null);
  });
});

describe('ownerTag', () => {
  test('is stable per account, distinct across accounts, and hides the id', async () => {
    const a = await ownerTag('user-a');
    assert.equal(a, await ownerTag('user-a'));
    assert.notEqual(a, await ownerTag('user-b'));
    assert.match(a, /^[0-9a-f]{64}$/);
    assert.ok(!a.includes('user-a'));
  });
});
