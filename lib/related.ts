// Related-note pairs found by meaning, so notes that share no word can still
// be offered as links. Clef still judges every pair before it is proposed.
// .ts extensions so Node's test runner can resolve them without a bundler.
import { readObject } from './gap.ts';
import { pairKey } from './sounding.ts';
import type { Thought } from './thoughts.ts';

// Pairs taken from the chat model per Sounding; word overlap fills the rest.
export const RELATED_PAIRS_MAX = 8;
const NOTE_CLIP = 300;

// `notes` must already exclude Vault notes. Pairs in `known` (pairKeys) were
// already judged, so the model is told to skip them.
export function relatedPrompt(
  notes: Pick<Thought, 'id' | 'body'>[],
  known: Set<string>,
): string {
  const checked: string[] = [];
  notes.forEach((x, i) =>
    notes.forEach((y, j) => {
      if (i < j && known.has(pairKey(x.id, y.id))) checked.push(`t${i}-t${j}`);
    }),
  );
  return [
    'You connect short personal notes that belong together.',
    'Two notes are related when they are about the same thing, one depends on or helps the other, or they are part of the same plan, trip or project.',
    'Being in the same broad category (both shopping, both work, both health) is not enough.',
    'Notes:',
    ...notes.map(
      (note, i) =>
        `t${i}: ${note.body.replace(/\s+/g, ' ').slice(0, NOTE_CLIP)}`,
    ),
    ...(checked.length > 0
      ? [`Skip these pairs, already checked: ${checked.join(', ')}.`]
      : []),
    `List at most ${RELATED_PAIRS_MAX} related pairs, strongest first. If none are clearly related, list none.`,
    'Reply with JSON only, like {"pairs": [["t0", "t4"], ["t2", "t7"]]} or {"pairs": []}.',
  ].join('\n');
}

// Reads the model's untrusted reply. `ids` are the note ids in prompt order;
// unknown notes, self-pairs, repeats and pairs in `known` are dropped.
export function readRelated(
  text: string,
  ids: string[],
  known: Set<string>,
  max = RELATED_PAIRS_MAX,
): [string, string][] {
  const pairs = readObject(text)?.pairs;
  if (!Array.isArray(pairs)) return [];
  const idOf = (value: unknown) => {
    const index =
      typeof value === 'string' ? /^t(\d{1,3})$/.exec(value)?.[1] : undefined;
    return index === undefined ? undefined : ids[Number(index)];
  };
  const seen = new Set(known);
  const found: [string, string][] = [];
  for (const pair of pairs) {
    if (found.length >= max) break;
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const a = idOf(pair[0]);
    const b = idOf(pair[1]);
    if (!a || !b || a === b || seen.has(pairKey(a, b))) continue;
    seen.add(pairKey(a, b));
    found.push(a < b ? [a, b] : [b, a]);
  }
  return found;
}
