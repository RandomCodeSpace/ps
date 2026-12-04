import { env } from 'cloudflare:workers';
import { and, desc, eq, gte, ne } from 'drizzle-orm';
import { getDb } from '@/db';
import { categories, deferrals, links, thoughts } from '@/db/schema';
import { callChat, callClef, readChoice } from '@/lib/clef';
import { gapCandidates, gapPrompt, readGap } from '@/lib/gap';
import { readRelated, relatedPrompt } from '@/lib/related';
import {
  candidatePairs,
  type Gap,
  isPrivate,
  LINK_CRITERIA,
  LINK_OPTIONS,
  LINK_THRESHOLD,
  pairKey,
  type SoundingData,
} from '@/lib/sounding';
import type { Category } from '@/lib/thoughts';
import { json } from '../response';
import { withUser } from '../request';

export const dynamic = 'force-dynamic';

const RECENT_DAYS = 60;
const MAX_THOUGHTS = 60;
// Pairs sent to Clef per Sounding.
const MAX_PAIRS = 12;

type Db = ReturnType<typeof getDb>;

// Recent thoughts an AI call may read; the caller still drops Vault-worded ones.
function recentThoughts(db: Db, ownerId: string) {
  const since = new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString();
  return db
    .select({
      id: thoughts.id,
      kind: thoughts.kind,
      body: thoughts.body,
      doneAt: thoughts.doneAt,
    })
    .from(thoughts)
    .where(
      and(
        eq(thoughts.ownerId, ownerId),
        eq(thoughts.deleted, false),
        ne(thoughts.kind, 'finance'),
        gte(thoughts.updatedAt, since),
      ),
    )
    .orderBy(desc(thoughts.updatedAt))
    .limit(MAX_THOUGHTS);
}

// Asks the chat model for one "what's missing?" question. Vault notes are
// never sent, and the answer must name a note that was.
async function proposeGap(
  db: Db,
  ownerId: string,
  apiKey: string,
): Promise<Gap | null> {
  const [recent, deferred] = await db.batch([
    recentThoughts(db, ownerId),
    db
      .select({
        key: deferrals.key,
        count: deferrals.count,
        until: deferrals.until,
      })
      .from(deferrals)
      .where(eq(deferrals.ownerId, ownerId)),
  ]);
  const notes = gapCandidates(recent, deferred, new Date());
  if (notes.length === 0) return null;
  return readGap(
    await callChat(apiKey, gapPrompt(notes.map((t) => t.body))),
    notes.map((t) => t.id),
  );
}

// Asks Clef about new candidate pairs and records every verdict, so each pair
// costs one question ever. Vault notes are never sent.
async function proposeLinks(db: Db, ownerId: string, apiKey: string) {
  const [recent, known] = await db.batch([
    recentThoughts(db, ownerId),
    db
      .select({ aId: links.aId, bId: links.bId })
      .from(links)
      .where(eq(links.ownerId, ownerId)),
  ]);
  const notes = recent.filter((t) => !isPrivate(t));
  const judged = new Set(known.map((l) => pairKey(l.aId, l.bId)));
  // Pairs by meaning first; when the chat model fails, word overlap alone.
  const related =
    notes.length < 2
      ? []
      : await callChat(apiKey, relatedPrompt(notes, judged)).then(
          (text) =>
            readRelated(
              text,
              notes.map((t) => t.id),
              judged,
            ),
          () => [],
        );
  const pairs = [
    ...related,
    ...candidatePairs(
      notes,
      new Set([...judged, ...related.map(([a, b]) => pairKey(a, b))]),
      MAX_PAIRS - related.length,
    ),
  ];
  if (pairs.length === 0) return;

  const body = new Map(recent.map((t) => [t.id, t.body]));
  const state: Record<string, string> = {};
  const questions: Parameters<typeof callClef>[2] = {};
  pairs.forEach(([a, b], index) => {
    state[`p${index}a`] = body.get(a) ?? '';
    state[`p${index}b`] = body.get(b) ?? '';
    questions[`p${index}`] = {
      type: 'choice',
      instructions: `Are the "p${index}a" and "p${index}b" entries about the same thing?`,
      criteria: LINK_CRITERIA,
    };
  });
  const data = await callClef(apiKey, state, questions);

  const now = new Date().toISOString();
  const rows = pairs.flatMap(([aId, bId], index) => {
    const answer = readChoice(data, `p${index}`, LINK_OPTIONS);
    // Unusable answers are not recorded, so the pair is asked again later.
    if (!answer) return [];
    const yes =
      answer.option === 'yes' ? answer.probability : 1 - answer.probability;
    return [
      {
        id: crypto.randomUUID(),
        ownerId,
        aId,
        bId,
        status:
          yes >= LINK_THRESHOLD ? ('proposed' as const) : ('unlikely' as const),
        confidence: yes,
        createdAt: now,
        updatedAt: now,
      },
    ];
  });
  if (rows.length > 0)
    await db.insert(links).values(rows).onConflictDoNothing();
}

export function POST(request: Request): Promise<Response> {
  return withUser(request, async (ownerId) => {
    const db = getDb();
    const apiKey = env.OLLAMA_API_KEY;
    let clef: 'ok' | 'skipped' | 'failed' = 'skipped';
    let gap: Gap | null = null;
    if (apiKey) {
      // Both are optional; the other questions still work when Ollama fails.
      const [linked, asked] = await Promise.allSettled([
        proposeLinks(db, ownerId, apiKey),
        proposeGap(db, ownerId, apiKey),
      ]);
      clef = linked.status === 'fulfilled' ? 'ok' : 'failed';
      if (asked.status === 'fulfilled') gap = asked.value;
    }

    const [proposed, deferred, custom] = await db.batch([
      db
        .select({
          id: links.id,
          aId: links.aId,
          bId: links.bId,
          confidence: links.confidence,
        })
        .from(links)
        .where(and(eq(links.ownerId, ownerId), eq(links.status, 'proposed'))),
      db
        .select({
          key: deferrals.key,
          count: deferrals.count,
          until: deferrals.until,
        })
        .from(deferrals)
        .where(eq(deferrals.ownerId, ownerId)),
      db
        .select({ slug: categories.slug, label: categories.label })
        .from(categories)
        .where(eq(categories.ownerId, ownerId)),
    ]);
    return json({
      links: proposed,
      deferrals: deferred,
      gap,
      categories: custom,
      clef,
    } satisfies SoundingData & { categories: Category[]; clef: string });
  });
}
