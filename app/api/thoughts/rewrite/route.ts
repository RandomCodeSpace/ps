import { env } from 'cloudflare:workers';
import { callChat } from '@/lib/clef';
import {
  GAP_ANSWER_MAX,
  GAP_QUESTION_MAX,
  readRewrite,
  rewritePrompt,
} from '@/lib/gap';
import { isPrivate } from '@/lib/sounding';
import { THOUGHT_BODY_MAX_LENGTH, VAULT_PATTERN } from '@/lib/thoughts';
import { json } from '../../response';
import { invalidInput, readJson, withUser } from '../../request';

export const dynamic = 'force-dynamic';

function text(value: unknown, name: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    invalidInput(`${name} must be text of at most ${max} characters.`);
  return value;
}

// Rewrites a note so it includes the answer to its Sounding question.
// `body: null` means keep the note as it is.
export function POST(request: Request): Promise<Response> {
  return withUser(request, async () => {
    const input = await readJson(request);
    if (!input || typeof input !== 'object' || Array.isArray(input))
      invalidInput('Send a JSON object with body, kind, question and answer.');
    const fields = input as Record<string, unknown>;
    const body = text(fields.body, 'body', THOUGHT_BODY_MAX_LENGTH);
    const kind = text(fields.kind, 'kind', 64);
    const question = text(fields.question, 'question', GAP_QUESTION_MAX);
    const answer = text(fields.answer, 'answer', GAP_ANSWER_MAX);

    const apiKey = env.OLLAMA_API_KEY;
    // Vault notes never reach the model.
    if (!apiKey || isPrivate({ kind, body }) || VAULT_PATTERN.test(answer))
      return json({ body: null });
    try {
      const reply = await callChat(
        apiKey,
        rewritePrompt(body, question, answer),
      );
      return json({ body: readRewrite(reply) });
    } catch {
      return json({ body: null });
    }
  });
}
