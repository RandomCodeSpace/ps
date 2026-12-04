import { env } from 'cloudflare:workers';
import type { SortResult } from '@/app/thought-sort';
import { readSortAnswer, SORT_CRITERIA } from '@/lib/clef';
import { THOUGHT_BODY_MAX_LENGTH, VAULT_PATTERN } from '@/lib/thoughts';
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
const timeoutMs = 10_000;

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

async function askClef(thoughts: Thought[], key: string) {
  // Clef questions share one state, so each question points at its own entry.
  let data: unknown;
  try {
    const response = await fetch('https://ollama.com/v1/systemone', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'clef',
        state: Object.fromEntries(
          thoughts.map((thought, index) => [`t${index}`, thought.body]),
        ),
        questions: Object.fromEntries(
          thoughts
            .map((_, index) => `t${index}`)
            .map((name) => [
              name,
              {
                type: 'choice',
                instructions: `Which kind of personal note is the "${name}" entry?`,
                criteria: SORT_CRITERIA,
              },
            ]),
        ),
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      upstreamFailed();
    }
    data = await response.json();
  } catch {
    upstreamFailed();
  }

  return thoughts.map((thought, index): SortResult => {
    const best = readSortAnswer(data, `t${index}`);
    if (!best) upstreamFailed();
    return { id: thought.id, ...best, source: 'clef' };
  });
}

export function POST(request: Request): Promise<Response> {
  return withTaskUser(request, async () => {
    const thoughts = readThoughts(await readJson(request, 131_072));
    const remote = thoughts.filter(
      (thought) => !VAULT_PATTERN.test(thought.body),
    );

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
      sorted = await askClef(remote, key);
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
    return json({ results });
  });
}
