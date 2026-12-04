import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  appendAnswer,
  GAP_NOTES_MAX,
  GAP_QUESTION_MAX,
  gapCandidates,
  gapPrompt,
  readGap,
  readRewrite,
  rewritePrompt,
} from '../lib/gap.ts';
import { buildQuestions, QUESTION_KEY, STALE_AFTER } from '../lib/sounding.ts';
import { THOUGHT_BODY_MAX_LENGTH, type Thought } from '../lib/thoughts.ts';

const NOW = new Date('2026-12-04T10:00:00.000Z');
const TOMORROW = '2026-12-05T00:00:00.000Z';
const YESTERDAY = '2026-12-03T00:00:00.000Z';
let n = 0;
function thought(over: Partial<Thought> = {}): Thought {
  n++;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    kind: 'trip',
    body: `Trip to Goa ${n}`,
    dueAt: null,
    doneAt: null,
    deleted: false,
    createdAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-01T08:00:00.000Z',
    ...over,
  };
}

describe('readGap', () => {
  const ids = ['id-0', 'id-1'];

  test('reads a question tied to a note that was sent', () => {
    assert.deepEqual(
      readGap('{"note": "t1", "question": "When is the trip?"}', ids),
      { thoughtId: 'id-1', question: 'When is the trip?' },
    );
  });

  test('tolerates prose and code fences around the JSON', () => {
    assert.deepEqual(
      readGap(
        'Sure:\n```json\n{"note":"t0","question":"  What is the\\nnext step? "}\n```',
        ids,
      ),
      { thoughtId: 'id-0', question: 'What is the next step?' },
    );
  });

  test('rejects a note that was not in the input', () => {
    for (const note of ['t2', 't-1', 'id-0', '0', 't1 ', 't0001'])
      assert.equal(
        readGap(JSON.stringify({ note, question: 'When?' }), ids),
        null,
      );
  });

  test('rejects "none", empty and oversized questions', () => {
    assert.equal(readGap('{"note": null}', ids), null);
    assert.equal(readGap('{"note": "t0", "question": "  "}', ids), null);
    assert.equal(readGap('{"note": "t0", "question": 7}', ids), null);
    assert.equal(
      readGap(
        JSON.stringify({
          note: 't0',
          question: 'x'.repeat(GAP_QUESTION_MAX + 1),
        }),
        ids,
      ),
      null,
    );
  });

  test('rejects replies that are not a JSON object', () => {
    for (const text of ['', 'no idea', '{broken', '[1]', 'null'])
      assert.equal(readGap(text, ids), null);
  });
});

describe('gapCandidates', () => {
  test('never offers Vault notes, by kind or by wording', () => {
    const open = thought();
    const list = gapCandidates(
      [
        thought({ kind: 'finance', body: 'Renew the policy' }),
        thought({ body: 'Start a SIP for the trip' }),
        open,
      ],
      [],
      NOW,
    );
    assert.deepEqual(list, [open]);
  });

  test('skips finished notes and waiting or set-aside questions', () => {
    const later = thought();
    const stale = thought();
    const back = thought();
    const list = gapCandidates(
      [thought({ doneAt: YESTERDAY }), later, stale, back],
      [
        { key: `gap:${later.id}`, count: 1, until: TOMORROW },
        { key: `gap:${stale.id}`, count: STALE_AFTER, until: YESTERDAY },
        { key: `gap:${back.id}`, count: 1, until: YESTERDAY },
        // Another question type about the same thought does not count.
        { key: `kind:${back.id}`, count: 1, until: TOMORROW },
      ],
      NOW,
    );
    assert.deepEqual(list, [back]);
  });

  test('caps how many notes are sent', () => {
    const many = Array.from({ length: GAP_NOTES_MAX + 5 }, () => thought());
    assert.equal(gapCandidates(many, [], NOW).length, GAP_NOTES_MAX);
  });
});

test('gapPrompt numbers the notes on one line each', () => {
  const prompt = gapPrompt(['Trip to\nGoa', 'Build a feeder']);
  assert.match(prompt, /^t0: Trip to Goa$/m);
  assert.match(prompt, /^t1: Build a feeder$/m);
});

describe('gap question in a round', () => {
  test('is asked once, about its thought', () => {
    const t = thought();
    const { ask } = buildQuestions(
      [t],
      { links: [], deferrals: [], gap: { thoughtId: t.id, question: 'When?' } },
      NOW,
    );
    assert.deepEqual(ask, [
      { key: `gap:${t.id}`, type: 'gap', thought: t, question: 'When?' },
    ]);
    assert.match(ask[0]?.key ?? '', QUESTION_KEY);
  });

  test('is dropped for a missing, deleted or private thought', () => {
    const gone = thought({ deleted: true });
    const vault = thought({ kind: 'finance' });
    for (const thoughtId of [gone.id, vault.id, 'unknown'])
      assert.deepEqual(
        buildQuestions(
          [gone, vault],
          { links: [], deferrals: [], gap: { thoughtId, question: 'When?' } },
          NOW,
        ).ask,
        [],
      );
  });

  test('Later hides it until its day; three times sets it aside', () => {
    const t = thought();
    const gap = { thoughtId: t.id, question: 'When?' };
    const key = `gap:${t.id}`;
    const waiting = buildQuestions(
      [t],
      { links: [], deferrals: [{ key, count: 1, until: TOMORROW }], gap },
      NOW,
    );
    assert.deepEqual([waiting.ask, waiting.stale], [[], []]);
    // Set aside: the server no longer proposes it, so there is no gap.
    const aside = buildQuestions(
      [t],
      {
        links: [],
        deferrals: [{ key, count: STALE_AFTER, until: YESTERDAY }],
      },
      NOW,
    );
    assert.deepEqual(aside.ask, []);
    assert.deepEqual(
      aside.stale.map((q) => q.key),
      [key],
    );
  });
});

describe('appendAnswer', () => {
  test('adds the answer as a new line', () => {
    assert.equal(
      appendAnswer('Trip to Goa', '  3 to 8\nMarch '),
      'Trip to Goa\n3 to 8 March',
    );
  });
  test('ignores a blank answer and never exceeds the body limit', () => {
    assert.equal(appendAnswer('Trip', '   '), 'Trip');
    assert.equal(
      appendAnswer('x'.repeat(THOUGHT_BODY_MAX_LENGTH - 2), 'dates').length,
      THOUGHT_BODY_MAX_LENGTH,
    );
  });
});

describe('rewrite with the answer', () => {
  test('the prompt carries the note, question and answer as JSON strings', () => {
    const prompt = rewritePrompt(
      'Buy shoes\nmaybe casual',
      'For what?',
      'office',
    );
    assert.match(prompt, /Note: "Buy shoes\\nmaybe casual"/);
    assert.match(prompt, /Question: "For what\?"/);
    assert.match(prompt, /Answer: "office"/);
  });

  test('reads the rewritten note and tidies its spacing', () => {
    assert.equal(
      readRewrite(
        `Sure: ${JSON.stringify({ note: 'Buy shoes  \n\n  Casual, for the office' })}`,
      ),
      'Buy shoes\nCasual, for the office',
    );
  });

  test('rejects unusable replies', () => {
    assert.equal(readRewrite('no json'), null);
    assert.equal(readRewrite('{"note": "   "}'), null);
    assert.equal(readRewrite('{"note": 3}'), null);
    assert.equal(
      readRewrite(
        JSON.stringify({ note: 'x'.repeat(THOUGHT_BODY_MAX_LENGTH + 1) }),
      ),
      null,
    );
  });
});
