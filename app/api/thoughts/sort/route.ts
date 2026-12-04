import { env } from 'cloudflare:workers';
import type { SortResult } from '@/app/thought-sort';
import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { categories } from '@/db/schema';
import {
  type Category,
  THOUGHT_BODY_MAX_LENGTH,
  VAULT_PATTERN,
} from '@/lib/thoughts';
import { apiError, json } from '../../response';
import { invalidInput, readJson, withUser } from '../../request';
import { sortAndSave } from './sort-with-clef';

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

export function POST(request: Request): Promise<Response> {
  return withUser(request, async (ownerId) => {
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
      ({ sorted, custom } = await sortAndSave(
        db,
        ownerId,
        key,
        remote,
        custom,
      ));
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
