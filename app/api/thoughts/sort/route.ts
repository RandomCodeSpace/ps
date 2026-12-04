import { env } from 'cloudflare:workers';
import type { SortResult } from '@/app/thought-sort';
import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { addCategories } from '@/db/categories';
import { categories } from '@/db/schema';
import {
  callChat,
  callClef,
  categoryNames,
  NEW_OPTION,
  readSortAnswer,
  readSuggestions,
  limitNewSuggestions,
  NEW_CATEGORY_CONFIDENCE,
  sortCriteria,
  suggestionPrompt,
} from '@/lib/clef';
import {
  type Category,
  categorySlug,
  THOUGHT_BODY_MAX_LENGTH,
  RESERVED_SLUGS,
  VAULT_PATTERN,
} from '@/lib/thoughts';
import { apiError, json } from '../../response';
import {
  invalidInput,
  readJson,
  TaskRequestError,
  withTaskUser,
} from '../../tasks/task-route';

export const dynamic = 'force-dynamic';

const maxThoughts = 20;
const maxIdLength = 128;

type Thought = { id: string; body: string };

function readThoughts(payload: unknown): Thought[] {
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    Object.keys(payload).length !== 1 ||
    !('thoughts' in payload) ||
    !Array.isArray(payload.thoughts) ||
    payload.thoughts.length < 1 ||
    payload.thoughts.length > maxThoughts
  ) {
    invalidInput(`Send a thoughts array with 1 to ${maxThoughts} items.`);
  }

  const ids = new Set<string>();
  return payload.thoughts.map((item: unknown) => {
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      Object.keys(item).length !== 2 ||
      !('id' in item) ||
      !('body' in item)
    ) {
      invalidInput('Each thought must have only an id and a body.');
    }
    const { id, body } = item;
    if (
      typeof id !== 'string' ||
      !id ||
      id.length > maxIdLength ||
      ids.has(id)
    ) {
      invalidInput(
        `Each thought id must be unique and 1 to ${maxIdLength} characters.`,
      );
    }
    if (
      typeof body !== 'string' ||
      !body.trim() ||
      body.length > THOUGHT_BODY_MAX_LENGTH
    ) {
      invalidInput(
        `Each thought body must be 1 to ${THOUGHT_BODY_MAX_LENGTH} characters.`,
      );
    }
    ids.add(id);
    return { id, body };
  });
}

function upstreamFailed(): never {
  throw new TaskRequestError(
    502,
    'ollama_failed',
    'The thoughts could not be sorted.',
  );
}

// deepseek names categories (new ones included), then Clef chooses among the
// existing categories plus those names. A chosen new name becomes a category.
async function sortWithClef(
  thoughts: Thought[],
  key: string,
  custom: Category[],
): Promise<{ results: SortResult[]; created: Category[] }> {
  const base = sortCriteria(custom);
  let suggested: string[][] = [];
  try {
    const reply = await callChat(
      key,
      suggestionPrompt(
        thoughts.map((t) => t.body),
        categoryNames(custom),
      ),
    );
    suggested = readSuggestions(reply, thoughts.length);
  } catch {
    // Suggestions are optional; Clef still sorts into existing categories.
  }

  const reserved = new Set([...Object.keys(base), ...RESERVED_SLUGS]);
  const fresh = limitNewSuggestions(
    thoughts.map((_, i) =>
      (suggested[i] ?? [])
        .map((label) => ({ slug: categorySlug(label), label }))
        .filter((s) => !reserved.has(s.slug)),
    ),
  );
  const criteria = fresh.map((list) => ({
    ...base,
    ...Object.fromEntries(
      list.map((s, j) => [`${NEW_OPTION}${j}`, `Notes about ${s.label}`]),
    ),
  }));

  let data: unknown;
  try {
    data = await callClef(
      key,
      Object.fromEntries(thoughts.map((t, i) => [`t${i}`, t.body])),
      Object.fromEntries(
        thoughts.map((_, i) => [
          `t${i}`,
          {
            type: 'choice',
            instructions: `Which category fits the "t${i}" note best?`,
            criteria: criteria[i] ?? base,
          },
        ]),
      ),
    );
  } catch {
    upstreamFailed();
  }

  const created = new Map<string, Category>();
  const results = thoughts.map((thought, i): SortResult => {
    const best = readSortAnswer(
      data,
      `t${i}`,
      Object.keys(criteria[i] ?? base),
    );
    if (!best) upstreamFailed();
    if (!best.kind.startsWith(NEW_OPTION))
      return { id: thought.id, ...best, source: 'clef' };
    const pick = fresh[i]?.[Number(best.kind.slice(NEW_OPTION.length))];
    // A new category is only created when Clef is confident enough to use it.
    if (!pick || best.confidence < NEW_CATEGORY_CONFIDENCE)
      return { id: thought.id, kind: 'inbox', confidence: 0, source: 'clef' };
    created.set(pick.slug, pick);
    return {
      id: thought.id,
      kind: pick.slug,
      confidence: best.confidence,
      source: 'clef',
    };
  });
  return { results, created: [...created.values()] };
}

export function POST(request: Request): Promise<Response> {
  return withTaskUser(request, async (ownerId) => {
    const thoughts = readThoughts(await readJson(request, 131_072));
    const remote = thoughts.filter(
      (thought) => !VAULT_PATTERN.test(thought.body),
    );
    const db = getDb();
    const owned = eq(categories.ownerId, ownerId);
    let custom: Category[] = await db
      .select({ slug: categories.slug, label: categories.label })
      .from(categories)
      .where(owned);

    let sorted: SortResult[] = [];
    if (remote.length > 0) {
      const key = env.OLLAMA_API_KEY;
      if (!key) {
        return apiError(
          503,
          'ollama_unavailable',
          'The Ollama connection is unavailable.',
        );
      }
      const outcome = await sortWithClef(remote, key, custom);
      sorted = outcome.results;
      if (outcome.created.length > 0) {
        custom = await addCategories(db, ownerId, outcome.created);
        // Over the category cap: those thoughts stay unsorted instead.
        const exists = new Set(custom.map((c) => c.slug));
        sorted = sorted.map((r) =>
          outcome.created.some((c) => c.slug === r.kind) && !exists.has(r.kind)
            ? { ...r, kind: 'inbox', confidence: 0 }
            : r,
        );
      }
    }

    const byId = new Map(sorted.map((result) => [result.id, result]));
    const results = thoughts.map(
      (thought): SortResult =>
        byId.get(thought.id) ?? {
          id: thought.id,
          kind: 'finance',
          confidence: 1,
          source: 'local',
        },
    );
    return json({ results, categories: custom });
  });
}
