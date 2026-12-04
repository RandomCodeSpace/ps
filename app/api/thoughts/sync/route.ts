import { and, asc, eq, gte, inArray, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { sources, thoughts } from '@/db/schema';
import {
  isIsoTimestamp,
  ownerTag,
  parseThought,
  SYNC_BATCH_MAX,
  type SyncResponse,
  type Thought,
} from '@/lib/thoughts';
import { apiError, json } from '../../response';
import { invalidInput, readJson, withTaskUser } from '../../tasks/task-route';

export const dynamic = 'force-dynamic';

const PULL_LIMIT = 500;
const OWNER = /^[0-9a-f]{64}$/;

const thoughtFields = {
  id: thoughts.id,
  kind: thoughts.kind,
  body: thoughts.body,
  dueAt: thoughts.dueAt,
  doneAt: thoughts.doneAt,
  deleted: thoughts.deleted,
  createdAt: thoughts.createdAt,
  updatedAt: thoughts.updatedAt,
  syncedAt: thoughts.syncedAt,
};

// Pushes local changes (last write wins on the client's updatedAt), then
// returns every owned row the server touched at or after `since`.
export function POST(request: Request): Promise<Response> {
  return withTaskUser(request, async (ownerId) => {
    const body = await readJson(request, 1_048_576);
    if (body === null || typeof body !== 'object' || Array.isArray(body))
      invalidInput('Send a JSON object with since and changes.');
    const { since, owner, changes } = body as Record<string, unknown>;
    if (since !== null && !isIsoTimestamp(since))
      invalidInput('since must be null or an ISO timestamp.');
    if (owner !== null && (typeof owner !== 'string' || !OWNER.test(owner)))
      invalidInput('owner must be null or an owner tag.');
    if (!Array.isArray(changes) || changes.length > SYNC_BATCH_MAX)
      invalidInput(`changes must be an array of at most ${SYNC_BATCH_MAX}.`);

    const tag = await ownerTag(ownerId);
    // The device holds another account's data: refuse before writing anything.
    if (owner !== null && owner !== tag)
      return apiError(
        409,
        'owner_mismatch',
        'This device holds thoughts from another account.',
      );

    const db = getDb();
    const syncedAt = new Date().toISOString();
    const parsed = changes.map(readThought);
    const writes = parsed.map((thought) =>
      db
        .insert(thoughts)
        .values({ ...thought, ownerId, syncedAt })
        .onConflictDoUpdate({
          target: thoughts.id,
          set: {
            kind: sql`excluded.kind`,
            body: sql`excluded.body`,
            dueAt: sql`excluded.due_at`,
            doneAt: sql`excluded.done_at`,
            deleted: sql`excluded.deleted`,
            updatedAt: sql`excluded.updated_at`,
            syncedAt,
          },
          setWhere: and(
            eq(thoughts.ownerId, ownerId),
            sql`excluded.updated_at > ${thoughts.updatedAt}`,
          ),
        }),
    );
    if (writes.length > 0)
      await db.batch(writes as [(typeof writes)[0], ...typeof writes]);

    // A deleted thought takes the page read from its link with it.
    const deleted = parsed.filter((t) => t.deleted).map((t) => t.id);
    if (deleted.length > 0)
      await db.delete(sources).where(
        and(
          eq(sources.ownerId, ownerId),
          inArray(
            sources.thoughtId,
            db
              .select({ id: thoughts.id })
              .from(thoughts)
              .where(
                and(
                  eq(thoughts.ownerId, ownerId),
                  eq(thoughts.deleted, true),
                  inArray(thoughts.id, deleted),
                ),
              ),
          ),
        ),
      );

    const rows = await db
      .select(thoughtFields)
      .from(thoughts)
      .where(
        and(
          eq(thoughts.ownerId, ownerId),
          since ? gte(thoughts.syncedAt, since) : undefined,
        ),
      )
      .orderBy(asc(thoughts.syncedAt), asc(thoughts.id))
      .limit(PULL_LIMIT);

    return json({
      thoughts: rows.map(({ syncedAt: _, ...thought }) => thought),
      cursor: rows.at(-1)?.syncedAt ?? (since as string | null),
      owner: tag,
      more: rows.length === PULL_LIMIT,
    } satisfies SyncResponse);
  });
}

function readThought(value: unknown): Thought {
  try {
    return parseThought(value);
  } catch (error) {
    return invalidInput(
      error instanceof Error ? error.message : 'Invalid thought.',
    );
  }
}
