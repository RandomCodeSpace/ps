// Clef sorting shared by POST /api/thoughts/sort and background consolidation.
import type { SortResult } from '@/app/thought-sort';
import type { getDb } from '@/db';
import { addCategories } from '@/db/categories';
import {
  callChat,
  callClef,
  categoryNames,
  limitNewSuggestions,
  NEW_CATEGORY_CONFIDENCE,
  NEW_OPTION,
  readSortAnswer,
  readSuggestions,
  sortCriteria,
  suggestionPrompt,
} from '@/lib/clef';
import { type Category, categorySlug, RESERVED_SLUGS } from '@/lib/thoughts';
import { RequestError } from '../../request';

type Thought = { id: string; body: string };

function upstreamFailed(): never {
  throw new RequestError(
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

// Sorts notes (never Vault ones; the caller filters) and saves the categories
// Clef chose to create. Over the category cap, those notes stay unsorted.
export async function sortAndSave(
  db: ReturnType<typeof getDb>,
  ownerId: string,
  key: string,
  remote: Thought[],
  custom: Category[],
): Promise<{ sorted: SortResult[]; custom: Category[] }> {
  const outcome = await sortWithClef(remote, key, custom);
  if (outcome.created.length === 0) return { sorted: outcome.results, custom };
  const saved = await addCategories(db, ownerId, outcome.created);
  const exists = new Set(saved.map((c) => c.slug));
  return {
    custom: saved,
    sorted: outcome.results.map((r) =>
      outcome.created.some((c) => c.slug === r.kind) && !exists.has(r.kind)
        ? { ...r, kind: 'inbox', confidence: 0 }
        : r,
    ),
  };
}
