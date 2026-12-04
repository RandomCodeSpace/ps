import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { deferrals, links } from '@/db/schema';
import { QUESTION_KEY } from '@/lib/sounding';
import { isIsoTimestamp } from '@/lib/thoughts';
import { noContent } from '../../response';
import { invalidInput, readJson, withTaskUser } from '../../tasks/task-route';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// link: accept or reject a proposed link. defer: "Later" until a time.
// reset: bring a stale question back.
export function POST(request: Request): Promise<Response> {
  return withTaskUser(request, async (ownerId) => {
    const body = await readJson(request);
    if (body === null || typeof body !== 'object' || Array.isArray(body))
      invalidInput('Send a JSON object with an action.');
    const input = body as Record<string, unknown>;
    const db = getDb();
    const now = new Date().toISOString();

    if (input.action === 'link') {
      if (typeof input.id !== 'string' || !UUID.test(input.id))
        invalidInput('id must be a link id.');
      if (typeof input.accept !== 'boolean')
        invalidInput('accept must be a boolean.');
      await db
        .update(links)
        .set({ status: input.accept ? 'accepted' : 'rejected', updatedAt: now })
        .where(and(eq(links.id, input.id), eq(links.ownerId, ownerId)));
      return noContent();
    }

    if (typeof input.key !== 'string' || !QUESTION_KEY.test(input.key))
      invalidInput('key must be a question key.');

    if (input.action === 'defer') {
      if (!isIsoTimestamp(input.until))
        invalidInput('until must be an ISO timestamp.');
      await db
        .insert(deferrals)
        .values({
          ownerId,
          key: input.key,
          count: 1,
          until: input.until,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [deferrals.ownerId, deferrals.key],
          set: {
            // A resent "Later" for the same day counts once.
            count: sql`CASE WHEN ${deferrals.until} = ${input.until} THEN ${deferrals.count} ELSE ${deferrals.count} + 1 END`,
            until: input.until,
            updatedAt: now,
          },
        });
      return noContent();
    }

    if (input.action === 'reset') {
      await db
        .delete(deferrals)
        .where(
          and(eq(deferrals.ownerId, ownerId), eq(deferrals.key, input.key)),
        );
      return noContent();
    }

    return invalidInput('action must be link, defer or reset.');
  });
}
