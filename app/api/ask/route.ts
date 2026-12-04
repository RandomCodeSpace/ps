import { env } from 'cloudflare:workers';
import { and, desc, eq, ne } from 'drizzle-orm';
import { getDb } from '@/db';
import { sources, thoughts } from '@/db/schema';
import {
  type AskResult,
  askPrompt,
  type Passage,
  QUESTION_MAX,
  readAnswer,
  retrieve,
} from '@/lib/ask';
import { callChat } from '@/lib/clef';
import { isPrivate } from '@/lib/sounding';
import { VAULT_PATTERN } from '@/lib/thoughts';
import { apiError, json } from '../response';
import { invalidInput, readJson, withTaskUser } from '../tasks/task-route';

export const dynamic = 'force-dynamic';

const SEARCH_LIMIT = 500;

function reply(
  answer: string | null,
  message: string | null,
  citations: AskResult['citations'] = [],
) {
  return json({ answer, message, citations } satisfies AskResult);
}

// Answers from the user's own thoughts and saved pages only, with citations.
// Vault notes never become passages and Vault-looking questions are not sent.
export function POST(request: Request): Promise<Response> {
  return withTaskUser(request, async (ownerId) => {
    const body = await readJson(request);
    const raw =
      body && typeof body === 'object' && 'question' in body
        ? body.question
        : null;
    const question = typeof raw === 'string' ? raw.trim() : '';
    if (!question || question.length > QUESTION_MAX)
      invalidInput(`Ask a question of 1 to ${QUESTION_MAX} characters.`);
    if (VAULT_PATTERN.test(question))
      return reply(
        null,
        'Money questions stay in the Vault and are never sent to AI.',
      );

    const db = getDb();
    const live = and(
      eq(thoughts.ownerId, ownerId),
      eq(thoughts.deleted, false),
      ne(thoughts.kind, 'finance'),
    );
    const [notes, pages] = await db.batch([
      db
        .select({ id: thoughts.id, kind: thoughts.kind, body: thoughts.body })
        .from(thoughts)
        .where(live)
        .orderBy(desc(thoughts.updatedAt))
        .limit(SEARCH_LIMIT),
      db
        .select({
          thoughtId: sources.thoughtId,
          url: sources.finalUrl,
          title: sources.title,
          summary: sources.summary,
          points: sources.points,
          quotes: sources.quotes,
        })
        .from(sources)
        .where(and(eq(sources.ownerId, ownerId), eq(sources.status, 'ready')))
        .orderBy(desc(sources.updatedAt))
        .limit(SEARCH_LIMIT),
    ]);
    const open = notes.filter((t) => !isPrivate(t));
    const allowed = new Set(open.map((t) => t.id));
    const passages: Passage[] = [
      ...open.map(
        (t): Passage => ({ thoughtId: t.id, type: 'thought', text: t.body }),
      ),
      ...pages
        .filter((s) => allowed.has(s.thoughtId))
        .map((s): Passage => {
          const lines = (text: string) => {
            try {
              const value: unknown = JSON.parse(text);
              return Array.isArray(value)
                ? value.filter((x) => typeof x === 'string')
                : [];
            } catch {
              return [];
            }
          };
          return {
            thoughtId: s.thoughtId,
            type: 'source',
            title: s.title ?? undefined,
            url: s.url ?? undefined,
            text: [
              s.summary ?? '',
              ...lines(s.points),
              ...lines(s.quotes),
            ].join(' '),
          };
        }),
    ];

    const picked = retrieve(question, passages);
    if (picked.length === 0)
      return reply(null, 'Nothing in your notes matches that yet.');

    const key = env.OLLAMA_API_KEY;
    if (!key)
      return apiError(
        503,
        'ollama_unavailable',
        'The Ollama connection is unavailable.',
      );
    let text: string;
    try {
      text = await callChat(key, askPrompt(question, picked));
    } catch {
      return apiError(
        502,
        'ollama_failed',
        'The question could not be answered.',
      );
    }
    const answer = readAnswer(text, picked.length);
    if (!answer) return reply(null, 'Your notes don’t answer that.');
    return reply(
      answer.text,
      null,
      answer.cited.flatMap((i, n) => {
        const p = picked[i];
        return p ? [{ ...p, n: n + 1 }] : [];
      }),
    );
  });
}
