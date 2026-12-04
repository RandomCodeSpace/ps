import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  readRelated,
  RELATED_PAIRS_MAX,
  relatedPrompt,
} from '../lib/related.ts';
import { pairKey } from '../lib/sounding.ts';

const IDS = ['id-a', 'id-b', 'id-c', 'id-d'];
const reply = (pairs: unknown) => JSON.stringify({ pairs });

describe('relatedPrompt', () => {
  test('numbers notes in order and lists judged pairs to skip', () => {
    const notes = IDS.map((id, i) => ({ id, body: `Note\n  ${i}` }));
    const prompt = relatedPrompt(notes, new Set([pairKey('id-c', 'id-a')]));
    assert.match(prompt, /^t0: Note 0$/m);
    assert.match(prompt, /^t3: Note 3$/m);
    assert.match(prompt, /already checked: t0-t2\./);
    assert.match(prompt, /same broad category .* is not enough/);
  });

  test('omits the skip line when nothing was judged', () => {
    const prompt = relatedPrompt([{ id: 'x', body: 'Only' }], new Set());
    assert.doesNotMatch(prompt, /already checked/);
  });
});

describe('readRelated', () => {
  test('maps note numbers to ids, ordered within each pair', () => {
    assert.deepEqual(
      readRelated(
        `Sure: ${reply([
          ['t1', 't0'],
          ['t2', 't3'],
        ])}`,
        IDS,
        new Set(),
      ),
      [
        ['id-a', 'id-b'],
        ['id-c', 'id-d'],
      ],
    );
  });

  test('drops unknown ids, self-pairs, repeats, judged pairs and bad shapes', () => {
    assert.deepEqual(
      readRelated(
        reply([
          ['t0', 't9'],
          ['t1', 't1'],
          ['id-a', 'id-b'],
          ['t0', 't1', 't2'],
          't0-t1',
          [0, 1],
          ['t2', 't0'],
          ['t1', 't3'],
          ['t3', 't1'],
          ['t2', 't3'],
        ]),
        IDS,
        new Set([pairKey('id-a', 'id-c')]),
      ),
      [
        ['id-b', 'id-d'],
        ['id-c', 'id-d'],
      ],
    );
  });

  test('caps the count', () => {
    const many = Array.from({ length: 12 }, (_, i) => `n${i}`);
    const pairs = many.slice(1).map((_, i) => ['t0', `t${i + 1}`]);
    assert.equal(
      readRelated(reply(pairs), many, new Set()).length,
      RELATED_PAIRS_MAX,
    );
    assert.equal(readRelated(reply(pairs), many, new Set(), 2).length, 2);
  });

  test('returns nothing for unusable replies', () => {
    for (const text of ['', 'no', '{"pairs": "t0,t1"}', '{}', '[["t0","t1"]]'])
      assert.deepEqual(readRelated(text, IDS, new Set()), []);
  });
});
