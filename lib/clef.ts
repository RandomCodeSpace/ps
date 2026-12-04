import type { ThoughtKind } from './thoughts';

// Options offered to Clef when sorting; finance never goes to AI.
export const SORT_CRITERIA = {
  build: 'Something I want to build',
  idea: 'A new idea',
  tech: 'A technical design question',
  reminder: 'Something to remember at a time',
  office: 'An office task',
  work: 'Daily work log',
  trip: 'Travel plans',
} satisfies Partial<Record<ThoughtKind, string>>;
const SORT_KINDS = Object.keys(SORT_CRITERIA) as (keyof typeof SORT_CRITERIA)[];

function field(value: unknown, key: string): unknown {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

export type ClefChoice = {
  type: 'choice';
  instructions: string;
  criteria: Record<string, string>;
};

// One /v1/systemone request. Returns the untrusted JSON; throws on failure.
// Questions share one `state`, so each question names the entries it is about.
export async function callClef(
  apiKey: string,
  state: Record<string, string>,
  questions: Record<string, ClefChoice>,
): Promise<unknown> {
  const response = await fetch('https://ollama.com/v1/systemone', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: 'clef', state, questions }),
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error('Clef request failed.');
  }
  return response.json();
}

// Most likely allowed option for question `key` in an untrusted Clef
// response, or null when the answer is missing or unusable.
export function readChoice<K extends string>(
  data: unknown,
  key: string,
  options: readonly K[],
): { option: K; probability: number } | null {
  const answer = field(field(data, 'answers'), key);
  if (field(answer, 'type') !== 'choice') return null;
  const probabilities = field(answer, 'probabilities');
  let best: { option: K; probability: number } | null = null;
  for (const option of options) {
    const p = field(probabilities, option);
    if (
      typeof p === 'number' &&
      p >= 0 &&
      p <= 1 &&
      (!best || p > best.probability)
    )
      best = { option, probability: p };
  }
  return best;
}

export function readSortAnswer(
  data: unknown,
  key: string,
): { kind: ThoughtKind; confidence: number } | null {
  const best = readChoice(data, key, SORT_KINDS);
  return best && { kind: best.option, confidence: best.probability };
}
