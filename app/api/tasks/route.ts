import { and, count, desc, eq, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { tasks } from '@/db/schema';
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  TASK_TITLE_MAX_LENGTH,
  type TaskList,
} from '@/lib/tasks';
import { json } from '../response';
import {
  invalidInput,
  isOption,
  readTaskInput,
  taskFields,
  withTaskUser,
} from './task-route';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return withTaskUser(request, async (ownerId) => {
    const params = new URL(request.url).searchParams;
    const status = params.get('status');
    const priority = params.get('priority');
    const search = params.get('q')?.trim();

    if (status !== null && !isOption(TASK_STATUSES, status))
      invalidInput('Invalid status filter.');
    if (priority !== null && !isOption(TASK_PRIORITIES, priority))
      invalidInput('Invalid priority filter.');
    if (search && search.length > TASK_TITLE_MAX_LENGTH)
      invalidInput('The title search is too long.');

    const db = getDb();
    const owner = eq(tasks.ownerId, ownerId);
    const [items, [counts]] = await db.batch([
      db
        .select(taskFields)
        .from(tasks)
        .where(
          and(
            owner,
            status ? eq(tasks.status, status) : undefined,
            priority ? eq(tasks.priority, priority) : undefined,
            search
              ? sql`instr(lower(${tasks.title}), lower(${search})) > 0`
              : undefined,
          ),
        )
        .orderBy(desc(tasks.createdAt), desc(tasks.id)),
      db
        .select({
          total: count(),
          pending:
            sql`count(case when ${tasks.status} = 'pending' then 1 end)`.mapWith(
              Number,
            ),
          completed:
            sql`count(case when ${tasks.status} = 'completed' then 1 end)`.mapWith(
              Number,
            ),
        })
        .from(tasks)
        .where(owner),
    ]);

    // An aggregate without GROUP BY always returns one row.
    const totals = counts ?? { total: 0, pending: 0, completed: 0 };
    return json({ tasks: items, counts: totals } satisfies TaskList);
  });
}

export function POST(request: Request): Promise<Response> {
  return withTaskUser(request, async (ownerId) => {
    const { title, ...fields } = await readTaskInput(request);
    if (title === undefined) invalidInput('Title is required.');

    const now = new Date().toISOString();
    const [task] = await getDb()
      .insert(tasks)
      .values({
        ...fields,
        title,
        id: crypto.randomUUID(),
        ownerId,
        createdAt: now,
        updatedAt: now,
      })
      .returning(taskFields);

    return json({ task }, 201);
  });
}
