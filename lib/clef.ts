// .ts extension so Node's test runner can resolve it without a bundler.
import {
  type Category,
  CATEGORY_LABEL_MAX,
  categorySlug,
  KIND_SLUG,
  type ThoughtKind,
} from './thoughts.ts';

// Top-option probability needed before a thought is put in a category.
export const SORT_CONFIDENCE = 0.6;
// Stricter bar for creating a category the model suggested.
export const NEW_CATEGORY_CONFIDENCE = 0.7;
// At most this many new category names are offered per sorting run.
export const MAX_NEW_CATEGORIES = 3;

type Suggestion = { slug: string; label: string };

// Keeps only the MAX_NEW_CATEGORIES names suggested for the most notes
// (ties: first seen), so one run cannot spray new categories.
export function limitNewSuggestions(
  perNote: Suggestion[][],
  max = MAX_NEW_CATEGORIES,
): Suggestion[][] {
  const votes = new Map<string, number>();
  for (const list of perNote)
    for (const s of list) votes.set(s.slug, (votes.get(s.slug) ?? 0) + 1);
  const keep = new Set(
    [...votes.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, max)
      .map(([slug]) => slug),
  );
  return perNote.map((list) => list.filter((s) => keep.has(s.slug)));
}
// Option ids for suggested new categories; `_` never starts a real slug.
export const NEW_OPTION = '_new';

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
const SORT_KINDS: readonly string[] = Object.keys(SORT_CRITERIA);

// Built-in options plus the user's own categories.
export function sortCriteria(custom: Category[]): Record<string, string> {
  return {
    ...SORT_CRITERIA,
    ...Object.fromEntries(
      custom.map((c) => [c.slug, `Notes about ${c.label}`]),
    ),
  };
}

export function categoryNames(custom: Category[]): string[] {
  return [
    ...SORT_KINDS.map((k) => k[0]?.toUpperCase() + k.slice(1)),
    ...custom.map((c) => c.label),
  ];
}

// Asks the chat model for category names per note, reusing existing ones.
export function suggestionPrompt(notes: string[], existing: string[]): string {
  return [
    'You file short personal notes into categories.',
    `Existing categories: ${existing.join(', ')}.`,
    'For each note, give up to 2 category names (1 or 2 words, Title Case).',
    'Reuse an existing category when one fits; otherwise propose a new, general one.',
    'Notes:',
    ...notes.map((note, i) => `t${i}: ${note.replace(/\s+/g, ' ')}`),
    'Reply with JSON only, like {"t0": ["Name"], "t1": ["Name", "Other"]}.',
  ].join('\n');
}

// Reads the model's untrusted reply into labels per note; malformed parts
// are dropped rather than trusted.
export function readSuggestions(text: string, count: number): string[][] {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  let parsed: unknown = null;
  if (start !== -1 && end > start) {
    try {
      parsed = JSON.parse(text.slice(start, end + 1));
    } catch {
      parsed = null;
    }
  }
  return Array.from({ length: count }, (_, i) => {
    const list = field(parsed, `t${i}`);
    if (!Array.isArray(list)) return [];
    const labels = list
      .filter((x): x is string => typeof x === 'string')
      .map((x) => x.trim().replace(/\s+/g, ' '))
      .filter(
        (x) =>
          x.length > 0 &&
          x.length <= CATEGORY_LABEL_MAX &&
          KIND_SLUG.test(categorySlug(x)),
      );
    // First spelling of each name wins.
    const seen = new Set<string>();
    return labels
      .filter((x) => !seen.has(categorySlug(x)) && seen.add(categorySlug(x)))
      .slice(0, 2);
  });
}

// One deepseek chat turn; returns the reply text or throws.
export async function callChat(
  apiKey: string,
  prompt: string,
): Promise<string> {
  const response = await fetch('https://ollama.com/api/chat', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'deepseek-v4.1-flash:1017',
      messages: [{ role: 'user', content: prompt }],
      stream: false,
      think: false,
      options: { num_predict: 800, temperature: 0 },
    }),
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error('Chat request failed.');
  }
  const content = field(field(await response.json(), 'message'), 'content');
  if (typeof content !== 'string') throw new Error('Chat reply was empty.');
  return content;
}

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
  options: readonly string[] = SORT_KINDS,
): { kind: ThoughtKind; confidence: number } | null {
  const best = readChoice(data, key, options);
  return best && { kind: best.option, confidence: best.probability };
}
