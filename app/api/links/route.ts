import { and, eq, inArray } from 'drizzle-orm';
import { getDb } from '@/db';
import { categories, links } from '@/db/schema';
import { json } from '../response';
import { withTaskUser } from '../tasks/task-route';

export const dynamic = 'force-dynamic';

// What the mind map draws besides the thoughts on the device: the user's
// accepted and proposed links, and their category labels.
export function GET(request: Request): Promise<Response> {
  return withTaskUser(request, async (ownerId) => {
    const db = getDb();
    const [found, custom] = await db.batch([
      db
        .select({
          id: links.id,
          aId: links.aId,
          bId: links.bId,
          status: links.status,
          confidence: links.confidence,
        })
        .from(links)
        .where(
          and(
            eq(links.ownerId, ownerId),
            inArray(links.status, ['accepted', 'proposed']),
          ),
        ),
      db
        .select({ slug: categories.slug, label: categories.label })
        .from(categories)
        .where(eq(categories.ownerId, ownerId)),
    ]);
    return json({ links: found, categories: custom });
  });
}
