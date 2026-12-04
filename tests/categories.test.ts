import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  limitNewSuggestions,
  NEW_OPTION,
  readSortAnswer,
  readSuggestions,
  sortCriteria,
  suggestionPrompt,
} from '../lib/clef.ts';
import { categorySlug, KIND_SLUG, RESERVED_SLUGS } from '../lib/thoughts.ts';

describe('categorySlug', () => {
  test('lowercases and hyphenates', () => {
    assert.equal(categorySlug('  Home  Garden! '), 'home-garden');
  });
  test('keeps non-Latin letters', () => {
    assert.ok(KIND_SLUG.test(categorySlug('बगीचा')));
  });
  test('built-in names are reserved', () => {
    for (const name of ['Idea', 'Vault', 'Unsorted', 'Reminder'])
      assert.ok(RESERVED_SLUGS.has(categorySlug(name)), name);
  });
});

describe('sortCriteria', () => {
  test('adds user categories beside the built-ins, never Vault or Unsorted', () => {
    const criteria = sortCriteria([{ slug: 'garden', label: 'Garden' }]);
    assert.equal(criteria.garden, 'Notes about Garden');
    assert.ok('build' in criteria);
    assert.ok(!('finance' in criteria) && !('inbox' in criteria));
  });
});

describe('suggestionPrompt', () => {
  test('lists existing categories and numbers each note', () => {
    const prompt = suggestionPrompt(
      ['buy seeds\nfor spring', 'call Ravi'],
      ['Build', 'Garden'],
    );
    assert.match(prompt, /Existing categories: Build, Garden\./);
    assert.match(prompt, /t0: buy seeds for spring/);
    assert.match(prompt, /t1: call Ravi/);
  });
});

describe('readSuggestions (untrusted model reply)', () => {
  test('reads labels per note, even inside a code fence', () => {
    const reply = '```json\n{"t0": ["Garden", "Home"], "t1": ["Health"]}\n```';
    assert.deepEqual(readSuggestions(reply, 2), [
      ['Garden', 'Home'],
      ['Health'],
    ]);
  });

  test('keeps at most two, drops duplicates, junk and over-long names', () => {
    const reply = JSON.stringify({
      t0: ['Garden', 'garden', 42, '', '!!!', 'x'.repeat(30), 'Home', 'Extra'],
    });
    assert.deepEqual(readSuggestions(reply, 1), [['Garden', 'Home']]);
  });

  test('a missing or broken reply yields no suggestions', () => {
    assert.deepEqual(readSuggestions('sorry, cannot help', 2), [[], []]);
    assert.deepEqual(readSuggestions('{"t0": "Garden"}', 1), [[]]);
  });
});

describe('readSortAnswer with user and suggested categories', () => {
  const data = {
    answers: {
      t0: {
        type: 'choice',
        probabilities: { idea: 0.2, garden: 0.7, [`${NEW_OPTION}0`]: 0.1 },
      },
      t1: {
        type: 'choice',
        probabilities: { idea: 0.1, [`${NEW_OPTION}0`]: 0.9 },
      },
    },
  };
  const options = ['idea', 'garden', `${NEW_OPTION}0`];

  test('can pick a user category', () => {
    assert.deepEqual(readSortAnswer(data, 't0', options), {
      kind: 'garden',
      confidence: 0.7,
    });
  });

  test('can pick a suggested new category', () => {
    assert.equal(readSortAnswer(data, 't1', options)?.kind, `${NEW_OPTION}0`);
  });

  test('the new-option prefix can never collide with a real slug', () => {
    assert.ok(!KIND_SLUG.test(`${NEW_OPTION}0`));
  });
});

describe('limitNewSuggestions', () => {
  const s = (slug: string) => ({ slug, label: slug });

  test('offers at most three new names per run, the most suggested first', () => {
    const perNote = [
      [s('garden'), s('home')],
      [s('garden'), s('health')],
      [s('travel'), s('garden')],
      [s('health'), s('cooking')],
    ];
    const kept = new Set(
      limitNewSuggestions(perNote)
        .flat()
        .map((x) => x.slug),
    );
    assert.deepEqual([...kept].sort(), ['garden', 'health', 'home']);
  });

  test('leaves a run with three or fewer names untouched', () => {
    const perNote = [[s('garden')], [s('home'), s('health')]];
    assert.deepEqual(limitNewSuggestions(perNote), perNote);
  });
});
