// "What's missing?": one question per Sounding about a note that lacks a
// detail, e.g. a trip with no dates.
// .ts extensions so Node's test runner can resolve them without a bundler.
import { type Deferral, type Gap, isPrivate, STALE_AFTER } from './sounding.ts';
import { THOUGHT_BODY_MAX_LENGTH, type Thought } from './thoughts.ts';

export const GAP_NOTES_MAX = 30;
export const GAP_QUESTION_MAX = 140;
export const GAP_ANSWER_MAX = 280;
const NOTE_CLIP = 300;

// Notes that may be shown to the chat model: never Vault notes, nothing
// finished, and nothing whose gap question is waiting or was set aside.
export function gapCandidates<
  T extends Pick<Thought, 'id' | 'kind' | 'body' | 'doneAt'>,
>(thoughts: T[], deferrals: Deferral[], now: Date): T[] {
  const nowIso = now.toISOString();
  const quiet = new Set(
    deferrals
      .filter((d) => d.count >= STALE_AFTER || d.until > nowIso)
      .map((d) => d.key),
  );
  return thoughts
    .filter(
      (t) =>
        !isPrivate(t) &&
        !t.doneAt &&
        t.body.trim() &&
        !quiet.has(`gap:${t.id}`),
    )
    .slice(0, GAP_NOTES_MAX);
}

export function gapPrompt(notes: string[]): string {
  return [
    'You review short personal notes and look for one that is missing a detail needed to act on it.',
    'Examples: a trip with no dates, something to build with no next step, a reminder with no time.',
    'Notes:',
    ...notes.map(
      (note, i) => `t${i}: ${note.replace(/\s+/g, ' ').slice(0, NOTE_CLIP)}`,
    ),
    'Pick at most one note and ask one short question (under 90 characters) the writer can answer in a few words.',
    'If no note is clearly missing something, pick none.',
    'Reply with JSON only, like {"note": "t3", "question": "When is the trip?"} or {"note": null}.',
  ].join('\n');
}

// Reads the model's untrusted reply. `ids` are the note ids in prompt order;
// a reply naming any other note, or with an unusable question, gives null.
export function readGap(text: string, ids: string[]): Gap | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end < start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const { note, question } = parsed as Record<string, unknown>;
  if (typeof note !== 'string' || typeof question !== 'string') return null;
  const index = /^t(\d{1,3})$/.exec(note)?.[1];
  const thoughtId = index === undefined ? undefined : ids[Number(index)];
  const asked = question.replace(/\s+/g, ' ').trim();
  if (!thoughtId || !asked || asked.length > GAP_QUESTION_MAX) return null;
  return { thoughtId, question: asked };
}

// The answer becomes a new line of the note it was asked about.
export function appendAnswer(body: string, answer: string): string {
  const added = answer.replace(/\s+/g, ' ').trim();
  if (!added) return body;
  return `${body}\n${added}`.slice(0, THOUGHT_BODY_MAX_LENGTH);
}
