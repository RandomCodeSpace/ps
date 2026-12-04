import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  askPrompt,
  MAX_PASSAGES,
  type Passage,
  readAnswer,
  retrieve,
  TOTAL_MAX_CHARS,
} from '../lib/ask.ts';

const note = (thoughtId: string, text: string): Passage => ({
  thoughtId,
  type: 'thought',
  text,
});

describe('retrieve', () => {
  test('ranks by shared words, newest first on ties, and skips misses', () => {
    const picked = retrieve('Which trips are planned for Lisbon?', [
      note('a', 'groceries: eggs, milk'),
      note('b', 'Trip to Lisbon in March'),
      note('c', 'Lisbon restaurant list'),
      note('d', 'Planned trips: Lisbon and Porto'),
    ]);
    assert.deepEqual(
      picked.map((p) => p.thoughtId),
      ['d', 'b', 'c'],
    );
  });

  test('matches source titles', () => {
    const picked = retrieve('rust borrow checker', [
      {
        thoughtId: 's',
        type: 'source',
        title: 'Rust borrow checker explained',
        text: 'Ownership rules',
      },
    ]);
    assert.equal(picked.length, 1);
  });

  test('caps count and total characters', () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      note(String(i), `garden ${'x'.repeat(2_000)}`),
    );
    const picked = retrieve('garden', many);
    assert.ok(picked.length <= MAX_PASSAGES);
    assert.ok(picked.reduce((n, p) => n + p.text.length, 0) <= TOTAL_MAX_CHARS);
  });

  test('returns nothing when nothing overlaps', () => {
    assert.deepEqual(retrieve('quantum physics', [note('a', 'buy milk')]), []);
  });
});

describe('askPrompt', () => {
  test('numbers passages and marks web pages', () => {
    const prompt = askPrompt('what?', [
      note('a', 'line\none'),
      { thoughtId: 'b', type: 'source', title: 'Page', text: 'sum' },
    ]);
    assert.match(prompt, /\n\[1\] line one\n/);
    assert.match(prompt, /\n\[2\] \(web page: Page\) sum\n/);
    assert.match(prompt, /exactly NONE/);
  });
});

describe('readAnswer', () => {
  test('renumbers citations in order of first use', () => {
    assert.deepEqual(readAnswer('Lisbon in March [3]. Porto too [1, 3].', 3), {
      text: 'Lisbon in March [1]. Porto too [2][1].',
      cited: [2, 0],
    });
  });

  test('strips citations that name no passage', () => {
    assert.deepEqual(readAnswer('A [1]. B [7]. C [0][2].', 2), {
      text: 'A [1]. B. C [2].',
      cited: [0, 1],
    });
  });

  test('refuses uncited or declined answers', () => {
    assert.equal(readAnswer('NONE', 3), null);
    assert.equal(readAnswer('  none.', 3), null);
    assert.equal(readAnswer('Paris is the capital of France.', 3), null);
    assert.equal(readAnswer('Made up [9].', 3), null);
    assert.equal(readAnswer('', 3), null);
  });
});
