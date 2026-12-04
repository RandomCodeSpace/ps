import { sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { thoughts } from '@/db/schema';
import { apiError, json } from '../response';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  try {
    await getDb()
      .select({ ready: sql`1` })
      .from(thoughts)
      .limit(0);
    return json({ status: 'ok' });
  } catch (error) {
    console.error(
      'Database health check failed',
      error instanceof Error ? error.name : 'Error',
    );
    return apiError(
      503,
      'database_unavailable',
      'The database is unavailable.',
    );
  }
}
