import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { SoundingData } from '../../lib/sounding.ts';
import type { Category, Thought } from '../../lib/thoughts.ts';
import { createRouteHarness, type RouteHarness } from './harness.ts';

const USER_A = { userId: 'sounding-user-a', email: 'sa@example.test' };
const USER_B = { userId: 'sounding-user-b', email: 'sb@example.test' };

type SoundingResponse = SoundingData & {
  categories: Category[];
  clef: 'ok' | 'skipped' | 'failed';
};

type ClefRequest = {
  state: Record<string, string>;
  questions: Record<string, { type: string }>;
};

function recentThought(id: string, body: string, kind = 'idea'): Thought {
  const now = new Date().toISOString();
  return {
    id,
    kind,
    body,
    dueAt: null,
    doneAt: null,
    deleted: false,
    createdAt: now,
    updatedAt: now,
  };
}

describe('POST /api/sounding without OLLAMA_API_KEY', () => {
  let harness: RouteHarness;

  before(async () => {
    harness = await createRouteHarness();
  });

  after(async () => {
    await harness.dispose();
  });

  test('skips Clef when OLLAMA_API_KEY is unset and returns existing state', async () => {
    const syncRes = await harness.request('/api/thoughts/sync', {
      user: USER_A,
      body: {
        since: null,
        owner: null,
        changes: [
          recentThought(crypto.randomUUID(), 'Move to devpod authentication'),
          recentThought(crypto.randomUUID(), 'Devpod auth token expires daily'),
        ],
      },
    });
    assert.equal(syncRes.status, 200);

    const res = await harness.request('/api/sounding', { user: USER_A });
    assert.equal(res.status, 200);
    const data = (await res.json()) as SoundingResponse;
    assert.equal(data.clef, 'skipped');
    assert.deepEqual(data.links, []);
    assert.deepEqual(data.deferrals, []);
    assert.equal(harness.outboundCalls.length, 0);
  });
});

describe('POST /api/sounding and POST /api/sounding/answer', () => {
  let harness: RouteHarness;

  before(async () => {
    harness = await createRouteHarness({ ollamaApiKey: 'stub-sounding-key' });
  });

  after(async () => {
    await harness.dispose();
  });

  test('proposes links above 0.6, excludes finance/vault notes, and accepts/rejects links with user isolation', async () => {
    const a1 = crypto.randomUUID();
    const a2 = crypto.randomUUID();
    const b1 = crypto.randomUUID();
    const b2 = crypto.randomUUID();
    const c1 = crypto.randomUUID();
    const c2 = crypto.randomUUID();
    const finKind = crypto.randomUUID();
    const finPattern = crypto.randomUUID();

    const syncRes = await harness.request('/api/thoughts/sync', {
      user: USER_A,
      body: {
        since: null,
        owner: null,
        changes: [
          recentThought(a1, 'Move to devpod authentication'),
          recentThought(a2, 'Devpod auth token expires daily'),
          recentThought(b1, 'Ladakh itinerary for June'),
          recentThought(b2, 'Pack warm jacket for Ladakh'),
          recentThought(c1, 'Mountain trail map review'),
          recentThought(c2, 'Mountain bicycle chain lube'),
          recentThought(finKind, 'Devpod cloud budget review', 'finance'),
          recentThought(finPattern, 'Increase devpod SIP monthly', 'idea'),
        ],
      },
    });
    assert.equal(syncRes.status, 200);

    harness.clearOutbound();
    harness.setOutbound((call) => {
      // The gap question asks deepseek; reply with no gap so only Clef matters here.
      if (call.url === 'https://ollama.com/api/chat')
        return { body: { message: { content: '{}' } } };
      assert.equal(call.url, 'https://ollama.com/v1/systemone');
      const body = call.json as ClefRequest;
      const answers: Record<string, unknown> = {};
      for (const key of Object.keys(body.questions)) {
        const textA = body.state[`${key}a`] ?? '';
        const textB = body.state[`${key}b`] ?? '';
        const pairText = `${textA} ${textB}`.toLowerCase();
        if (pairText.includes('devpod')) {
          answers[key] = {
            type: 'choice',
            probabilities: { yes: 0.85, no: 0.15 },
          };
        } else if (pairText.includes('ladakh')) {
          answers[key] = {
            type: 'choice',
            probabilities: { yes: 0.72, no: 0.28 },
          };
        } else {
          // Below LINK_THRESHOLD (0.6): recorded as unlikely.
          answers[key] = {
            type: 'choice',
            probabilities: { yes: 0.4, no: 0.6 },
          };
        }
      }
      return { body: { answers } };
    });

    const clefCalls = () =>
      harness.outboundCalls.filter(
        (c) => c.url === 'https://ollama.com/v1/systemone',
      );
    const firstRes = await harness.request('/api/sounding', { user: USER_A });
    assert.equal(firstRes.status, 200);
    const firstData = (await firstRes.json()) as SoundingResponse;
    assert.equal(firstData.clef, 'ok');
    assert.equal(clefCalls().length, 1);

    // Finance kind and VAULT_PATTERN notes must NEVER be sent to any model.
    for (const call of harness.outboundCalls)
      assert.doesNotMatch(call.bodyText, /budget|SIP/i);

    // Two proposed links (devpod 0.85 and ladakh 0.72); mountain (0.4) is unlikely and omitted.
    assert.equal(firstData.links.length, 2);
    const devpodLink = firstData.links.find((l) => l.confidence === 0.85);
    const ladakhLink = firstData.links.find((l) => l.confidence === 0.72);
    assert.ok(devpodLink);
    assert.ok(ladakhLink);

    // Second call does not re-ask Clef about already-judged pairs (including unlikely ones).
    const secondRes = await harness.request('/api/sounding', { user: USER_A });
    assert.equal(secondRes.status, 200);
    assert.equal(clefCalls().length, 1);

    // User B cannot accept or modify User A's link.
    const crossRes = await harness.request('/api/sounding/answer', {
      user: USER_B,
      body: { action: 'link', id: devpodLink.id, accept: true },
    });
    assert.equal(crossRes.status, 204);

    const stillProposed = (await (
      await harness.request('/api/sounding', { user: USER_A })
    ).json()) as SoundingResponse;
    assert.equal(stillProposed.links.length, 2);

    // User A accepts devpodLink and rejects ladakhLink.
    const acceptRes = await harness.request('/api/sounding/answer', {
      user: USER_A,
      body: { action: 'link', id: devpodLink.id, accept: true },
    });
    assert.equal(acceptRes.status, 204);

    const rejectRes = await harness.request('/api/sounding/answer', {
      user: USER_A,
      body: { action: 'link', id: ladakhLink.id, accept: false },
    });
    assert.equal(rejectRes.status, 204);

    // Neither link is proposed anymore.
    const afterRes = await harness.request('/api/sounding', { user: USER_A });
    assert.equal(afterRes.status, 200);
    const afterData = (await afterRes.json()) as SoundingResponse;
    assert.deepEqual(afterData.links, []);

    // Confirm exact statuses persisted in D1.
    const statuses = await harness.db
      .prepare('select id, status from links where owner_id = ?')
      .bind(USER_A.userId)
      .all<{ id: string; status: string }>();
    const statusById = new Map(statuses.results.map((r) => [r.id, r.status]));
    assert.equal(statusById.get(devpodLink.id), 'accepted');
    assert.equal(statusById.get(ladakhLink.id), 'rejected');
    assert.ok([...statusById.values()].includes('unlikely'));
  });

  test('proposes a pair with no shared word when the chat model names it, never sending Vault notes', async () => {
    const meaningUser = {
      userId: 'sounding-meaning-user',
      email: 'smeaning@example.test',
    };
    const shoes = crypto.randomUUID();
    const dress = crypto.randomUUID();
    const syncRes = await harness.request('/api/thoughts/sync', {
      user: meaningUser,
      body: {
        since: null,
        owner: null,
        changes: [
          recentThought(shoes, 'Buy shoes for casual Fridays'),
          recentThought(dress, 'Company dress code rules'),
          recentThought(crypto.randomUUID(), 'Water the balcony plants'),
          recentThought(crypto.randomUUID(), 'Shoes dress budget', 'finance'),
          recentThought(crypto.randomUUID(), 'Shoes credit card statement'),
        ],
      },
    });
    assert.equal(syncRes.status, 200);

    harness.clearOutbound();
    harness.setOutbound((call) => {
      if (call.url === 'https://ollama.com/api/chat') {
        const prompt =
          (call.json as { messages: { content: string }[] }).messages[0]
            ?.content ?? '';
        if (!prompt.includes('connect short personal notes'))
          return { body: { message: { content: '{}' } } };
        const index = (text: string) =>
          new RegExp(`(t\\d+): [^\\n]*${text}`).exec(prompt)?.[1];
        const pair = [index('casual Fridays'), index('dress code rules')];
        return {
          body: { message: { content: JSON.stringify({ pairs: [pair] }) } },
        };
      }
      assert.equal(call.url, 'https://ollama.com/v1/systemone');
      const body = call.json as ClefRequest;
      const answers: Record<string, unknown> = {};
      for (const key of Object.keys(body.questions)) {
        const pairText = `${body.state[`${key}a`]} ${body.state[`${key}b`]}`;
        const yes =
          pairText.includes('casual Fridays') && pairText.includes('dress code')
            ? 0.8
            : 0.3;
        answers[key] = {
          type: 'choice',
          probabilities: { yes, no: 1 - yes },
        };
      }
      return { body: { answers } };
    });

    const res = await harness.request('/api/sounding', { user: meaningUser });
    assert.equal(res.status, 200);
    const data = (await res.json()) as SoundingResponse;
    assert.equal(data.clef, 'ok');
    assert.equal(data.links.length, 1);
    const [aId, bId] = shoes < dress ? [shoes, dress] : [dress, shoes];
    assert.equal(data.links[0]?.aId, aId);
    assert.equal(data.links[0]?.bId, bId);

    assert.ok(
      harness.outboundCalls.some((c) =>
        c.bodyText.includes('connect short personal notes'),
      ),
    );
    // Finance kind and VAULT_PATTERN notes must NEVER be sent to any model.
    for (const call of harness.outboundCalls)
      assert.doesNotMatch(call.bodyText, /budget|credit card/i);
  });

  test('increments deferrals on repeat defer and clears them on reset with user isolation', async () => {
    const key = `kind:${crypto.randomUUID()}`;
    const u1 = '2026-12-05T00:00:00.000Z';
    const u2 = '2026-12-06T00:00:00.000Z';
    const u3 = '2026-12-07T00:00:00.000Z';

    for (const [expectedCount, until] of [
      [1, u1],
      [2, u2],
      [3, u3],
    ] as const) {
      const deferRes = await harness.request('/api/sounding/answer', {
        user: USER_A,
        body: { action: 'defer', key, until },
      });
      assert.equal(deferRes.status, 204);

      const soundingRes = await harness.request('/api/sounding', {
        user: USER_A,
      });
      assert.equal(soundingRes.status, 200);
      const data = (await soundingRes.json()) as SoundingResponse;
      assert.deepEqual(
        data.deferrals.find((d) => d.key === key),
        { key, count: expectedCount, until },
      );
    }

    // User B resetting the same key does not affect User A.
    const otherReset = await harness.request('/api/sounding/answer', {
      user: USER_B,
      body: { action: 'reset', key },
    });
    assert.equal(otherReset.status, 204);

    const stillDeferred = (await (
      await harness.request('/api/sounding', { user: USER_A })
    ).json()) as SoundingResponse;
    assert.equal(stillDeferred.deferrals.find((d) => d.key === key)?.count, 3);

    // User A resetting the key removes the deferral.
    const resetRes = await harness.request('/api/sounding/answer', {
      user: USER_A,
      body: { action: 'reset', key },
    });
    assert.equal(resetRes.status, 204);

    const cleared = (await (
      await harness.request('/api/sounding', { user: USER_A })
    ).json()) as SoundingResponse;
    assert.equal(
      cleared.deferrals.find((d) => d.key === key),
      undefined,
    );
  });

  test('rejects invalid sounding answer payloads with 400', async () => {
    const validKey = `due:${crypto.randomUUID()}`;
    const badBodies: unknown[] = [
      [],
      { action: 'unknown', key: validKey },
      { action: 'link', id: 'not-a-uuid', accept: true },
      { action: 'link', id: crypto.randomUUID(), accept: 'yes' },
      { action: 'defer', key: 'bad:key', until: '2026-12-05T00:00:00.000Z' },
      { action: 'defer', key: validKey, until: '2026-12-05' },
      { action: 'reset', key: 'invalid' },
    ];
    for (const body of badBodies) {
      const res = await harness.request('/api/sounding/answer', {
        user: USER_A,
        body,
      });
      assert.equal(res.status, 400);
      const err = (await res.json()) as { error?: { code?: string } };
      assert.equal(err.error?.code, 'invalid_input');
    }
  });

  test('reports clef failed but still returns 200 when Clef errors', async () => {
    const failUser = {
      userId: 'sounding-fail-user',
      email: 'sfail@example.test',
    };
    const syncRes = await harness.request('/api/thoughts/sync', {
      user: failUser,
      body: {
        since: null,
        owner: null,
        changes: [
          recentThought(crypto.randomUUID(), 'Design skylight frame'),
          recentThought(crypto.randomUUID(), 'Order skylight glass panes'),
        ],
      },
    });
    assert.equal(syncRes.status, 200);

    harness.setOutbound(() => ({ status: 500, body: { error: 'down' } }));
    const res = await harness.request('/api/sounding', { user: failUser });
    assert.equal(res.status, 200);
    const data = (await res.json()) as SoundingResponse;
    assert.equal(data.clef, 'failed');
    assert.deepEqual(data.links, []);
  });
});
