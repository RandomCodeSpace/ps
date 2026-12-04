// .ts extension so Node's test runner can resolve it without a bundler.
import { type Thought, VAULT_PATTERN } from './thoughts.ts';

export const LINK_STATUSES = [
  'proposed',
  'accepted',
  'rejected',
  'unlikely',
] as const;
export type LinkStatus = (typeof LINK_STATUSES)[number];

// Clef's "yes" probability needed before a pair is offered as a link.
export const LINK_THRESHOLD = 0.6;
// A question deferred this many times moves to the stale drawer.
export const STALE_AFTER = 3;
export const SOUNDING_SIZE = 5;
export const LINK_OPTIONS = ['yes', 'no'] as const;
export const LINK_CRITERIA = {
  yes: 'Both notes are about the same project, topic, task or plan',
  no: 'The notes are about different things',
};

export type Link = { id: string; aId: string; bId: string; confidence: number };
export type Deferral = { key: string; count: number; until: string };
// A "what's missing?" question about one thought, written by the chat model.
export type Gap = { thoughtId: string; question: string };
export type SoundingData = {
  links: Link[];
  deferrals: Deferral[];
  gap?: Gap | null;
};

export type Question =
  | { key: string; type: 'due'; thought: Thought }
  | { key: string; type: 'link'; link: Link; a: Thought; b: Thought }
  | { key: string; type: 'kind'; thought: Thought }
  | { key: string; type: 'gap'; thought: Thought; question: string };

export const QUESTION_KEY = /^(due|kind|link|gap):[0-9a-f-]{36}$/;

// Vault notes never reach an AI model or a link proposal.
export function isPrivate(thought: Pick<Thought, 'kind' | 'body'>): boolean {
  return thought.kind === 'finance' || VAULT_PATTERN.test(thought.body);
}

const STOP = new Set(
  'the and for with from that this have about into your what when then than they them also just some more need make made will would should could there their been were over only very much many does done using use and are was not but can our out get got all any how why who'.split(
    ' ',
  ),
);

export function words(body: string): Set<string> {
  return new Set(
    (body.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(
      (word) => !STOP.has(word),
    ),
  );
}

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// Pairs worth asking Clef about: they share at least one meaningful word,
// ranked by overlap. `known` holds pairKeys already decided or proposed.
// shortcut: word overlap misses synonyms; switch to embeddings once available.
export function candidatePairs(
  thoughts: Pick<Thought, 'id' | 'body'>[],
  known: Set<string>,
  max = 12,
): [string, string][] {
  const bags = thoughts.map((t) => ({ id: t.id, words: words(t.body) }));
  const scored: { a: string; b: string; score: number }[] = [];
  for (let i = 0; i < bags.length; i++) {
    for (let j = i + 1; j < bags.length; j++) {
      const x = bags[i];
      const y = bags[j];
      if (!x || !y || known.has(pairKey(x.id, y.id))) continue;
      let shared = 0;
      for (const word of x.words) if (y.words.has(word)) shared++;
      if (shared === 0) continue;
      const union = x.words.size + y.words.size - shared;
      const [a, b] = x.id < y.id ? [x.id, y.id] : [y.id, x.id];
      scored.push({ a, b, score: shared / union });
    }
  }
  return scored
    .sort((p, q) => q.score - p.score)
    .slice(0, max)
    .map(({ a, b }) => [a, b]);
}

// Today's questions, most urgent first; deferred ones wait until their day,
// and ones deferred STALE_AFTER times are set aside as stale.
export function buildQuestions(
  thoughts: Thought[],
  data: SoundingData,
  now: Date,
  size = SOUNDING_SIZE,
): { ask: Question[]; stale: Question[] } {
  const nowIso = now.toISOString();
  const live = new Map(
    thoughts.filter((t) => !t.deleted).map((t) => [t.id, t]),
  );
  const due: Question[] = [...live.values()]
    .filter((t) => t.dueAt && !t.doneAt && t.dueAt < nowIso)
    .sort((a, b) => (a.dueAt ?? '').localeCompare(b.dueAt ?? ''))
    .map((thought) => ({ key: `due:${thought.id}`, type: 'due', thought }));
  const links: Question[] = [];
  for (const link of [...data.links].sort(
    (p, q) => q.confidence - p.confidence,
  )) {
    const a = live.get(link.aId);
    const b = live.get(link.bId);
    if (a && b && !isPrivate(a) && !isPrivate(b))
      links.push({ key: `link:${link.id}`, type: 'link', link, a, b });
  }
  const gapThought = data.gap ? live.get(data.gap.thoughtId) : undefined;
  const gaps: Question[] =
    data.gap && gapThought && !isPrivate(gapThought)
      ? [
          {
            key: `gap:${gapThought.id}`,
            type: 'gap',
            thought: gapThought,
            question: data.gap.question,
          },
        ]
      : [];
  const kinds: Question[] = [...live.values()]
    .filter((t) => t.kind === 'inbox')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((thought) => ({ key: `kind:${thought.id}`, type: 'kind', thought }));

  const deferred = new Map(data.deferrals.map((d) => [d.key, d]));
  const ask: Question[] = [];
  const stale: Question[] = [];
  // Gap questions are not stored, so one that was set aside is rebuilt from
  // its deferral and listed by its thought.
  for (const d of data.deferrals) {
    const thought = d.key.startsWith('gap:') && live.get(d.key.slice(4));
    if (thought && d.count >= STALE_AFTER && d.key !== gaps[0]?.key)
      stale.push({ key: d.key, type: 'gap', thought, question: '' });
  }
  for (const question of [...due, ...links, ...gaps, ...kinds]) {
    const deferral = deferred.get(question.key);
    if (deferral && deferral.count >= STALE_AFTER) stale.push(question);
    else if (!deferral || deferral.until <= nowIso) ask.push(question);
  }
  return { ask: ask.slice(0, size), stale };
}
