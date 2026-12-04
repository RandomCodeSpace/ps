import { env } from 'cloudflare:workers';
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { categories, deferrals, links } from '@/db/schema';
import type { Gap, SoundingData } from '@/lib/sounding';
import type { Category } from '@/lib/thoughts';
import { json } from '../response';
import { withUser } from '../request';
import { proposeGap, proposeLinks } from './propose';

export function POST(request: Request): Promise<Response> {
  return withUser(request, async (ownerId) => {
    const db = getDb();
    const apiKey = env.OLLAMA_API_KEY;
    let clef: 'ok' | 'skipped' | 'failed' = 'skipped';
    let gap: Gap | null = null;
    if (apiKey) {
      // Both are optional; the other questions still work when Ollama fails.
      const [linked, asked] = await Promise.allSettled([
        proposeLinks(db, ownerId, apiKey),
        proposeGap(db, ownerId, apiKey),
      ]);
      clef = linked.status === 'fulfilled' ? 'ok' : 'failed';
      if (asked.status === 'fulfilled') gap = asked.value;
    }

    const [proposed, deferred, custom] = await db.batch([
      db
        .select({
          id: links.id,
          aId: links.aId,
          bId: links.bId,
          confidence: links.confidence,
        })
        .from(links)
        .where(and(eq(links.ownerId, ownerId), eq(links.status, 'proposed'))),
      db
        .select({
          key: deferrals.key,
          count: deferrals.count,
          until: deferrals.until,
        })
        .from(deferrals)
        .where(eq(deferrals.ownerId, ownerId)),
      db
        .select({ slug: categories.slug, label: categories.label })
        .from(categories)
        .where(eq(categories.ownerId, ownerId)),
    ]);
    return json({
      links: proposed,
      deferrals: deferred,
      gap,
      categories: custom,
      clef,
    } satisfies SoundingData & { categories: Category[]; clef: string });
  });
}
