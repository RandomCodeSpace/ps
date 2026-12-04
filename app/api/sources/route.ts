import { env } from 'cloudflare:workers';
import { and, desc, eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { sources, thoughts } from '@/db/schema';
import { callChat } from '@/lib/clef';
import { isPrivate } from '@/lib/sounding';
import {
  fetchPage,
  firstUrl,
  PROMPT_TEXT_MAX,
  proseOf,
  readSummary,
  type Source,
  SourceError,
  summaryPrompt,
} from '@/lib/sources';
import { apiError, json } from '../response';
import { invalidInput, readJson, withTaskUser } from '../tasks/task-route';
import { readPage } from './read-page';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// A pending row older than this is treated as abandoned and read again.
const PENDING_STALE_MS = 120_000;

type Row = typeof sources.$inferSelect;

function view(row: Row): Source {
  const list = (text: string) => {
    try {
      const value: unknown = JSON.parse(text);
      return Array.isArray(value)
        ? value.filter((x): x is string => typeof x === 'string')
        : [];
    } catch {
      return [];
    }
  };
  return {
    thoughtId: row.thoughtId,
    url: row.url,
    finalUrl: row.finalUrl,
    title: row.title,
    summary: row.summary,
    points: list(row.points),
    quotes: list(row.quotes),
    status: row.status,
    error: row.error,
    updatedAt: row.updatedAt,
  };
}

// Sources of the user's live, non-Vault thoughts.
export function GET(request: Request): Promise<Response> {
  return withTaskUser(request, async (ownerId) => {
    const rows = await getDb()
      .select({ source: sources, kind: thoughts.kind, body: thoughts.body })
      .from(sources)
      .innerJoin(
        thoughts,
        and(
          eq(thoughts.ownerId, ownerId),
          eq(thoughts.id, sources.thoughtId),
          eq(thoughts.deleted, false),
        ),
      )
      .where(eq(sources.ownerId, ownerId))
      .orderBy(desc(sources.updatedAt))
      .limit(200);
    return json({
      sources: rows.filter((r) => !isPrivate(r)).map((r) => view(r.source)),
    });
  });
}

async function summarise(
  url: string,
  key: string,
): Promise<Partial<Row> & Pick<Row, 'status'>> {
  try {
    const page = await fetchPage(url);
    const { title, text } = await readPage(page);
    const failed = (error: string) =>
      ({
        status: 'failed',
        finalUrl: page.url,
        title: title || null,
        error,
      }) as const;
    if (text.length < 40) return failed('The page had no readable text.');
    const sent = proseOf(text).slice(0, PROMPT_TEXT_MAX);
    let reply: string;
    try {
      reply = await callChat(key, summaryPrompt(title, sent));
    } catch {
      return failed('The summary could not be written.');
    }
    const result = readSummary(reply, sent);
    if (!result) return failed('The summary could not be written.');
    return {
      status: 'ready',
      finalUrl: page.url,
      title: title || null,
      summary: result.summary,
      points: JSON.stringify(result.points),
      quotes: JSON.stringify(result.quotes),
      error: null,
    };
  } catch (error) {
    return {
      status: 'failed',
      error:
        error instanceof SourceError
          ? error.message
          : 'The page could not be read.',
    };
  }
}

// Reads the link in one of the user's synced thoughts. The thought is loaded
// from D1, so the client cannot pick the URL or bypass the Vault check.
export function POST(request: Request): Promise<Response> {
  return withTaskUser(request, async (ownerId) => {
    const body = await readJson(request);
    const thoughtId =
      body && typeof body === 'object' && 'thoughtId' in body
        ? body.thoughtId
        : null;
    if (typeof thoughtId !== 'string' || !UUID.test(thoughtId))
      invalidInput('Send a thoughtId.');

    const db = getDb();
    const [thought] = await db
      .select({
        kind: thoughts.kind,
        body: thoughts.body,
        deleted: thoughts.deleted,
      })
      .from(thoughts)
      .where(and(eq(thoughts.ownerId, ownerId), eq(thoughts.id, thoughtId)));
    if (!thought || thought.deleted)
      return apiError(404, 'thought_not_found', 'Thought not found.');
    if (isPrivate(thought))
      return apiError(422, 'private_thought', 'Vault notes are never read.');
    const url = firstUrl(thought.body);
    if (!url)
      return apiError(422, 'no_link', 'This thought has no readable link.');

    const owned = and(
      eq(sources.ownerId, ownerId),
      eq(sources.thoughtId, thoughtId),
    );
    const [existing] = await db.select().from(sources).where(owned);
    if (
      existing &&
      existing.url === url &&
      (existing.status !== 'pending' ||
        Date.now() - Date.parse(existing.updatedAt) < PENDING_STALE_MS)
    )
      return json({ source: view(existing) });

    const key = env.OLLAMA_API_KEY;
    if (!key)
      return apiError(
        503,
        'ollama_unavailable',
        'The Ollama connection is unavailable.',
      );

    const now = new Date().toISOString();
    const blank = {
      url,
      finalUrl: null,
      title: null,
      summary: null,
      points: '[]',
      quotes: '[]',
      status: 'pending' as const,
      error: null,
      updatedAt: now,
    };
    await db
      .insert(sources)
      .values({ ownerId, thoughtId, createdAt: now, ...blank })
      .onConflictDoUpdate({
        target: [sources.ownerId, sources.thoughtId],
        set: blank,
      });

    const outcome = await summarise(url, key);
    const [row] = await db
      .update(sources)
      .set({ ...outcome, updatedAt: new Date().toISOString() })
      .where(and(owned, eq(sources.url, url)))
      .returning();
    return row
      ? json({ source: view(row) })
      : apiError(409, 'source_changed', 'The link changed while it was read.');
  });
}
