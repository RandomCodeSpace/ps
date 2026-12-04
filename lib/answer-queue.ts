import type { SoundingData } from './sounding.ts';

// A Sounding answer for POST /api/sounding/answer, kept on the device until
// the server has it.
export type Answer =
  | { action: 'link'; id: string; accept: boolean }
  | { action: 'defer'; key: string; until: string }
  | { action: 'reset'; key: string };

// What to do with a queued answer after a send: `status` is the HTTP status,
// or null when the request never got a response.
export function answerOutcome(status: number | null): 'sent' | 'drop' | 'wait' {
  if (status === null) return 'wait';
  if (status >= 200 && status < 300) return 'sent';
  // Signed out or throttled: the same answer can succeed later.
  if (status === 401 || status === 408 || status === 429) return 'wait';
  // Any other 4xx will never succeed, so it must not block the queue.
  return status >= 400 && status < 500 ? 'drop' : 'wait';
}

export type AnswerStore = {
  read(): Promise<Answer[]>;
  // Removes the oldest answer; answers queued meanwhile stay.
  shift(): Promise<void>;
};

// Sends queued answers oldest first and stops at the first one that has to
// wait. Returns true when the queue is empty.
export async function flushAnswers(
  store: AnswerStore,
  send: (answer: Answer) => Promise<number | null>,
): Promise<boolean> {
  for (;;) {
    const [head] = await store.read();
    if (!head) return true;
    if (answerOutcome(await send(head)) === 'wait') return false;
    await store.shift();
  }
}

// The Sounding state as it will be once `answer` reaches the server.
export function applyAnswer(data: SoundingData, answer: Answer): SoundingData {
  if (answer.action === 'link')
    return { ...data, links: data.links.filter((l) => l.id !== answer.id) };
  const others = data.deferrals.filter((d) => d.key !== answer.key);
  if (answer.action === 'reset') return { ...data, deferrals: others };
  const previous = data.deferrals.find((d) => d.key === answer.key);
  // The server counts a repeated "Later" for the same day once; so does this.
  const count =
    (previous?.count ?? 0) + (previous?.until === answer.until ? 0 : 1);
  return {
    ...data,
    deferrals: [...others, { key: answer.key, count, until: answer.until }],
  };
}
