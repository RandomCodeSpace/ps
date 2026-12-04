import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { SortResult } from '../../app/thought-sort.ts';
import {
  NEW_CATEGORY_CONFIDENCE,
  NEW_OPTION,
  SORT_CONFIDENCE,
} from '../../lib/clef.ts';
import type { Category } from '../../lib/thoughts.ts';
import {
  createRouteHarness,
  type OutboundCall,
  type RouteHarness,
} from './harness.ts';

const USER = { userId: 'sort-user', email: 'sort@example.test' };

type SortResponse = {
  results: SortResult[];
  categories: Category[];
};

type ClefRequestBody = {
  model: string;
  state: Record<string, string>;
  questions: Record<
    string,
    {
      type: string;
      instructions: string;
      criteria: Record<string, string>;
    }
  >;
};

describe('POST /api/thoughts/sort without OLLAMA_API_KEY', () => {
  let harness: RouteHarness;

  before(async () => {
    harness = await createRouteHarness();
  });

  after(async () => {
    await harness.dispose();
  });

  test('returns 503 for non-finance notes without making outbound calls', async () => {
    harness.clearOutbound();
    const res = await harness.request('/api/thoughts/sort', {
      user: USER,
      body: {
        thoughts: [{ id: 'n1', body: 'Build a small shelf for books' }],
      },
    });
    assert.equal(res.status, 503);
    const err = (await res.json()) as { error?: { code?: string } };
    assert.equal(err.error?.code, 'ollama_unavailable');
    assert.equal(harness.outboundCalls.length, 0);
  });

  test('sorts finance-only batches locally with 200 even without OLLAMA_API_KEY', async () => {
    harness.clearOutbound();
    const res = await harness.request('/api/thoughts/sort', {
      user: USER,
      body: {
        thoughts: [
          { id: 'f1', body: 'Increase SIP by 5000' },
          { id: 'f2', body: 'Pay ₹12,000 rent' },
          { id: 'f3', body: 'File income tax return' },
        ],
      },
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as SortResponse;
    assert.deepEqual(data.results, [
      { id: 'f1', kind: 'finance', confidence: 1, source: 'local' },
      { id: 'f2', kind: 'finance', confidence: 1, source: 'local' },
      { id: 'f3', kind: 'finance', confidence: 1, source: 'local' },
    ]);
    assert.equal(harness.outboundCalls.length, 0);
  });

  test('returns 503 for a mixed finance and regular batch when OLLAMA_API_KEY is unset', async () => {
    harness.clearOutbound();
    const res = await harness.request('/api/thoughts/sort', {
      user: USER,
      body: {
        thoughts: [
          { id: 'f1', body: 'Increase SIP by 5000' },
          { id: 'n1', body: 'Build a small shelf for books' },
        ],
      },
    });
    assert.equal(res.status, 503);
    const err = (await res.json()) as { error?: { code?: string } };
    assert.equal(err.error?.code, 'ollama_unavailable');
    assert.equal(harness.outboundCalls.length, 0);
  });

  test('rejects invalid sort payloads with 400', async () => {
    const badPayloads: unknown[] = [
      {},
      { thoughts: [] },
      {
        thoughts: Array.from({ length: 21 }, (_, i) => ({
          id: `id-${i}`,
          body: 'note',
        })),
      },
      { thoughts: [{ id: 'a', body: 'one', extra: true }] },
      {
        thoughts: [
          { id: 'dup', body: 'one' },
          { id: 'dup', body: 'two' },
        ],
      },
      { thoughts: [{ id: 'a', body: '   ' }] },
    ];
    for (const body of badPayloads) {
      const res = await harness.request('/api/thoughts/sort', {
        user: USER,
        body,
      });
      assert.equal(res.status, 400);
      const err = (await res.json()) as { error?: { code?: string } };
      assert.equal(err.error?.code, 'invalid_input');
    }
  });
});

describe('POST /api/thoughts/sort with stubbed Ollama', () => {
  let harness: RouteHarness;

  before(async () => {
    harness = await createRouteHarness({ ollamaApiKey: 'stub-ollama-key' });
  });

  after(async () => {
    await harness.dispose();
  });

  test('never forwards finance notes to chat or Clef in a mixed batch', async () => {
    harness.clearOutbound();
    harness.setOutbound((call: OutboundCall) => {
      if (call.url === 'https://ollama.com/api/chat') {
        return {
          body: { message: { content: JSON.stringify({ t0: ['Build'] }) } },
        };
      }
      if (call.url === 'https://ollama.com/v1/systemone') {
        return {
          body: {
            answers: {
              t0: {
                type: 'choice',
                probabilities: { build: 0.85, idea: 0.15 },
              },
            },
          },
        };
      }
      return { status: 500, body: { error: 'unexpected url' } };
    });

    const res = await harness.request('/api/thoughts/sort', {
      user: USER,
      body: {
        thoughts: [
          { id: 'f1', body: 'Increase SIP by 5000' },
          { id: 'n1', body: 'Sketch wooden desk lamp' },
          { id: 'f2', body: 'Pay credit card statement' },
        ],
      },
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as SortResponse;
    assert.deepEqual(data.results, [
      { id: 'f1', kind: 'finance', confidence: 1, source: 'local' },
      { id: 'n1', kind: 'build', confidence: 0.85, source: 'clef' },
      { id: 'f2', kind: 'finance', confidence: 1, source: 'local' },
    ]);

    assert.equal(harness.outboundCalls.length, 2);
    for (const call of harness.outboundCalls) {
      assert.equal(call.headers.authorization, 'Bearer stub-ollama-key');
      assert.doesNotMatch(call.bodyText, /SIP|credit card/i);
    }
    const clefCall = harness.outboundCalls.find(
      (c) => c.url === 'https://ollama.com/v1/systemone',
    );
    const clefBody = clefCall?.json as ClefRequestBody | undefined;
    assert.deepEqual(clefBody?.state, { t0: 'Sketch wooden desk lamp' });
  });

  test('applies 0.6 existing-category confidence and 0.7 new-category creation threshold', async () => {
    const user = {
      userId: 'sort-threshold-user',
      email: 'thresh@example.test',
    };

    // Create an existing custom category first.
    const catRes = await harness.request('/api/categories', {
      user,
      body: { label: 'Reading' },
    });
    assert.equal(catRes.status, 201);

    // Run 1: existing category at 0.59 (< 0.6) and 0.60 (>= 0.6), plus a new suggestion at 0.69 (< 0.7).
    harness.clearOutbound();
    harness.setOutbound((call) => {
      if (call.url === 'https://ollama.com/api/chat') {
        return {
          body: {
            message: {
              content: JSON.stringify({
                t0: ['Reading'],
                t1: ['Idea'],
                t2: ['Gardening'],
              }),
            },
          },
        };
      }
      if (call.url === 'https://ollama.com/v1/systemone') {
        return {
          body: {
            answers: {
              t0: {
                type: 'choice',
                probabilities: { reading: 0.59, idea: 0.41 },
              },
              t1: {
                type: 'choice',
                probabilities: { idea: SORT_CONFIDENCE, build: 0.4 },
              },
              t2: {
                type: 'choice',
                probabilities: { [`${NEW_OPTION}0`]: 0.69, idea: 0.31 },
              },
            },
          },
        };
      }
      return { status: 500, body: {} };
    });

    const lowNewRes = await harness.request('/api/thoughts/sort', {
      user,
      body: {
        thoughts: [
          { id: 'below60', body: 'Finish chapter 4 tonight' },
          { id: 'at60', body: 'Try voice memos on walks' },
          { id: 'below70new', body: 'Repot the mint plant' },
        ],
      },
    });
    assert.equal(lowNewRes.status, 200);
    const lowNewData = (await lowNewRes.json()) as SortResponse;

    const byId = new Map(lowNewData.results.map((r) => [r.id, r]));
    // Existing categories return Clef's probability (client checks >= 0.6).
    assert.deepEqual(byId.get('below60'), {
      id: 'below60',
      kind: 'reading',
      confidence: 0.59,
      source: 'clef',
    });
    assert.ok((byId.get('below60')?.confidence ?? 1) < SORT_CONFIDENCE);
    assert.deepEqual(byId.get('at60'), {
      id: 'at60',
      kind: 'idea',
      confidence: SORT_CONFIDENCE,
      source: 'clef',
    });
    // New category at 0.69 (< 0.7) is NOT created and stays inbox with confidence 0.
    assert.deepEqual(byId.get('below70new'), {
      id: 'below70new',
      kind: 'inbox',
      confidence: 0,
      source: 'clef',
    });
    assert.deepEqual(lowNewData.categories, [
      { slug: 'reading', label: 'Reading' },
    ]);

    // Run 2: new suggestion at exactly 0.70 (>= NEW_CATEGORY_CONFIDENCE) IS created and persisted.
    harness.clearOutbound();
    harness.setOutbound((call) => {
      if (call.url === 'https://ollama.com/api/chat') {
        return {
          body: {
            message: { content: JSON.stringify({ t0: ['Gardening'] }) },
          },
        };
      }
      if (call.url === 'https://ollama.com/v1/systemone') {
        return {
          body: {
            answers: {
              t0: {
                type: 'choice',
                probabilities: {
                  [`${NEW_OPTION}0`]: NEW_CATEGORY_CONFIDENCE,
                  idea: 0.3,
                },
              },
            },
          },
        };
      }
      return { status: 500, body: {} };
    });

    const at70Res = await harness.request('/api/thoughts/sort', {
      user,
      body: {
        thoughts: [{ id: 'at70new', body: 'Repot the mint plant' }],
      },
    });
    assert.equal(at70Res.status, 200);
    const at70Data = (await at70Res.json()) as SortResponse;
    assert.deepEqual(at70Data.results, [
      {
        id: 'at70new',
        kind: 'gardening',
        confidence: NEW_CATEGORY_CONFIDENCE,
        source: 'clef',
      },
    ]);
    assert.ok(at70Data.categories.some((c) => c.slug === 'gardening'));

    // Verify persistence in D1: POST /api/categories returns 200 (existing) rather than 201.
    const checkRes = await harness.request('/api/categories', {
      user,
      body: { label: 'Gardening' },
    });
    assert.equal(checkRes.status, 200);
  });

  test('limits AI-suggested new categories to at most 3 per sorting run', async () => {
    const user = { userId: 'sort-limit3-user', email: 'limit3@example.test' };
    let capturedClef: ClefRequestBody | null = null;

    harness.clearOutbound();
    harness.setOutbound((call) => {
      if (call.url === 'https://ollama.com/api/chat') {
        // 5 distinct new names: Garden (3 votes), Health (2), Home (1, first seen),
        // Travel (1), Cooking (1), Music (1). Only top 3 (Garden, Health, Home) should survive.
        return {
          body: {
            message: {
              content: JSON.stringify({
                t0: ['Garden', 'Home'],
                t1: ['Garden', 'Health'],
                t2: ['Travel', 'Garden'],
                t3: ['Health', 'Cooking'],
                t4: ['Music'],
              }),
            },
          },
        };
      }
      if (call.url === 'https://ollama.com/v1/systemone') {
        capturedClef = call.json as ClefRequestBody;
        const answers: Record<string, unknown> = {};
        for (const [key, q] of Object.entries(capturedClef.questions)) {
          const newKeys = Object.keys(q.criteria).filter((k) =>
            k.startsWith(NEW_OPTION),
          );
          if (newKeys.length > 0) {
            // Pick the last offered new option for t0 (Home) and first for others so all 3 get chosen.
            const chosen = key === 't0' && newKeys[1] ? newKeys[1] : newKeys[0];
            answers[key] = {
              type: 'choice',
              probabilities: { [chosen ?? 'idea']: 0.85, idea: 0.15 },
            };
          } else {
            answers[key] = {
              type: 'choice',
              probabilities: { idea: 0.8, build: 0.2 },
            };
          }
        }
        return { body: { answers } };
      }
      return { status: 500, body: {} };
    });

    const res = await harness.request('/api/thoughts/sort', {
      user,
      body: {
        thoughts: [
          { id: 'n0', body: 'Buy compost and paint hallway' },
          { id: 'n1', body: 'Water herbs and book checkup' },
          { id: 'n2', body: 'Prune roses before summer' },
          { id: 'n3', body: 'Stretch routine and soup recipe' },
          { id: 'n4', body: 'Practice guitar scales' },
        ],
      },
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as SortResponse;

    // Inspect Clef criteria: only Garden, Health, Home were offered; Travel, Cooking, Music were dropped.
    assert.ok(capturedClef !== null);
    const offeredNewDescriptions = new Set<string>();
    for (const q of Object.values(
      (capturedClef as ClefRequestBody).questions,
    )) {
      for (const [k, desc] of Object.entries(q.criteria)) {
        if (k.startsWith(NEW_OPTION)) offeredNewDescriptions.add(desc);
      }
    }
    assert.deepEqual([...offeredNewDescriptions].sort(), [
      'Notes about Garden',
      'Notes about Health',
      'Notes about Home',
    ]);
    // t4 ('Music') should have no _new* options at all.
    const t4Keys = Object.keys(
      (capturedClef as ClefRequestBody).questions.t4?.criteria ?? {},
    );
    assert.ok(t4Keys.every((k) => !k.startsWith(NEW_OPTION)));

    // At most 3 categories were created in D1.
    assert.deepEqual(data.categories.map((c) => c.slug).sort(), [
      'garden',
      'health',
      'home',
    ]);
    const byId = new Map(data.results.map((r) => [r.id, r]));
    assert.equal(byId.get('n0')?.kind, 'home');
    assert.equal(byId.get('n1')?.kind, 'garden');
    assert.equal(byId.get('n2')?.kind, 'garden');
    assert.equal(byId.get('n3')?.kind, 'health');
    assert.equal(byId.get('n4')?.kind, 'idea');
  });

  test('falls back to inbox when AI tries to create a category past the 100 cap', async () => {
    const user = { userId: 'sort-cap-user', email: 'sortcap@example.test' };
    for (let i = 1; i <= 100; i++) {
      const r = await harness.request('/api/categories', {
        user,
        body: { label: `Cap ${i}` },
      });
      assert.equal(r.status, 201);
    }

    harness.setOutbound((call) => {
      if (call.url === 'https://ollama.com/api/chat') {
        return {
          body: { message: { content: JSON.stringify({ t0: ['Overflow'] }) } },
        };
      }
      if (call.url === 'https://ollama.com/v1/systemone') {
        return {
          body: {
            answers: {
              t0: {
                type: 'choice',
                probabilities: { [`${NEW_OPTION}0`]: 0.92, idea: 0.08 },
              },
            },
          },
        };
      }
      return { status: 500, body: {} };
    });

    const res = await harness.request('/api/thoughts/sort', {
      user,
      body: { thoughts: [{ id: 'over', body: 'New hobby idea' }] },
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as SortResponse;
    assert.equal(data.categories.length, 100);
    assert.ok(!data.categories.some((c) => c.slug === 'overflow'));
    assert.deepEqual(data.results, [
      { id: 'over', kind: 'inbox', confidence: 0, source: 'clef' },
    ]);
  });

  test('still sorts into existing categories when deepseek suggestion call fails', async () => {
    const user = { userId: 'sort-fallback-user', email: 'fb@example.test' };
    harness.setOutbound((call) => {
      if (call.url === 'https://ollama.com/api/chat') {
        return { status: 500, body: { error: 'chat down' } };
      }
      if (call.url === 'https://ollama.com/v1/systemone') {
        return {
          body: {
            answers: {
              t0: { type: 'choice', probabilities: { trip: 0.88, idea: 0.12 } },
            },
          },
        };
      }
      return { status: 500, body: {} };
    });

    const res = await harness.request('/api/thoughts/sort', {
      user,
      body: { thoughts: [{ id: 'trip1', body: 'Book flights to Ladakh' }] },
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as SortResponse;
    assert.deepEqual(data.results, [
      { id: 'trip1', kind: 'trip', confidence: 0.88, source: 'clef' },
    ]);
  });

  test('returns 502 ollama_failed when Clef fails', async () => {
    const user = { userId: 'sort-clef-fail-user', email: 'cf@example.test' };
    harness.setOutbound((call) => {
      if (call.url === 'https://ollama.com/api/chat') {
        return { body: { message: { content: '{}' } } };
      }
      return { status: 500, body: { error: 'clef unavailable' } };
    });

    const res = await harness.request('/api/thoughts/sort', {
      user,
      body: { thoughts: [{ id: 'x1', body: 'Prototype a new widget' }] },
    });
    assert.equal(res.status, 502);
    const err = (await res.json()) as { error?: { code?: string } };
    assert.equal(err.error?.code, 'ollama_failed');
  });
});
