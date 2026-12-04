import { env, waitUntil } from 'cloudflare:workers';
import { and, desc, eq, gte } from 'drizzle-orm';
import { getDb } from '@/db';
import { listCategories } from '@/db/categories';
import { thoughts } from '@/db/schema';
import { SORT_CONFIDENCE } from '@/lib/clef';
import { VAULT_PATTERN } from '@/lib/thoughts';
import { noContent } from '../response';
import { withUser } from '../request';
import { proposeLinks } from '../sounding/propose';
import { sortAndSave } from '../thoughts/sort/sort-with-clef';

export const dynamic = 'force-dynamic';

const SORT_DAYS = 7;
const SORT_MAX = 20;

type Db = ReturnType<typeof getDb>;

// Sorts recent unsorted notes on the server. A note is only re-kinded if it is
// still unsorted and unchanged since it was read, so a newer edit always wins;
// the new kind reaches the device with its next sync.
async function sortInbox(db: Db, ownerId: string, key: string) {
  const since = new Date(Date.now() - SORT_DAYS * 86_400_000).toISOString();
  const inbox = (
    await db
      .select({
        id: thoughts.id,
        body: thoughts.body,
        updatedAt: thoughts.updatedAt,
      })
      .from(thoughts)
      .where(
        and(
          eq(thoughts.ownerId, ownerId),
          eq(thoughts.kind, 'inbox'),
          eq(thoughts.deleted, false),
          gte(thoughts.createdAt, since),
        ),
      )
      .orderBy(desc(thoughts.createdAt))
      .limit(SORT_MAX)
  ).filter((t) => t.body.trim() && !VAULT_PATTERN.test(t.body));
  if (inbox.length === 0) return;

  const { sorted } = await sortAndSave(
    db,
    ownerId,
    key,
    inbox.map(({ id, body }) => ({ id, body })),
    await listCategories(db, ownerId),
  );
  const read = new Map(inbox.map((t) => [t.id, t.updatedAt]));
  const now = new Date().toISOString();
  const writes = sorted.flatMap((result) => {
    const updatedAt = read.get(result.id);
    if (
      !updatedAt ||
      result.kind === 'inbox' ||
      result.confidence < SORT_CONFIDENCE
    )
      return [];
    return [
      db
        .update(thoughts)
        .set({
          kind: result.kind,
          // 1 ms newer: the device takes it, yet an edit made on the device
          // before it synced still wins.
          updatedAt: new Date(Date.parse(updatedAt) + 1).toISOString(),
          syncedAt: now,
        })
        .where(
          and(
            eq(thoughts.id, result.id),
            eq(thoughts.ownerId, ownerId),
            eq(thoughts.kind, 'inbox'),
            eq(thoughts.updatedAt, updatedAt),
          ),
        ),
    ];
  });
  const [first, ...rest] = writes;
  if (first) await db.batch([first, ...rest]);
}

// Sent by the app when it goes to the background. The reply is immediate;
// sorting and linking keep running on the server after the app is closed.
export function POST(request: Request): Promise<Response> {
  return withUser(request, async (ownerId) => {
    const key = env.OLLAMA_API_KEY;
    if (key) {
      const db = getDb();
      waitUntil(
        (async () => {
          // Each step is optional; one failing must not stop the other.
          const steps = await Promise.allSettled([
            sortInbox(db, ownerId, key),
            proposeLinks(db, ownerId, key),
          ]);
          if (steps.some((step) => step.status === 'rejected'))
            console.error('Consolidation step failed');
        })(),
      );
    }
    return noContent();
  });
}
