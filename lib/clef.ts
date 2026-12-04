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

// Most likely allowed kind for question `key` in an untrusted /v1/systemone
// response, or null when the answer is missing or unusable.
export function readSortAnswer(
  data: unknown,
  key: string,
): { kind: ThoughtKind; confidence: number } | null {
  const answer = field(field(data, 'answers'), key);
  if (field(answer, 'type') !== 'choice') return null;
  const probabilities = field(answer, 'probabilities');
  let best: { kind: ThoughtKind; confidence: number } | null = null;
  for (const kind of SORT_KINDS) {
    const p = field(probabilities, kind);
    if (
      typeof p === 'number' &&
      p >= 0 &&
      p <= 1 &&
      (!best || p > best.confidence)
    )
      best = { kind, confidence: p };
  }
  return best;
}
