import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import { TASK_PRIORITIES, TASK_STATUSES } from '../lib/tasks';
import { THOUGHT_KINDS } from '../lib/thoughts';

export const tasks = sqliteTable(
  'tasks',
  {
    id: text('id').primaryKey().notNull(),
    ownerId: text('owner_id').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    status: text('status', { enum: TASK_STATUSES })
      .notNull()
      .default('pending'),
    priority: text('priority', { enum: TASK_PRIORITIES })
      .notNull()
      .default('medium'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (task) => [
    index('tasks_owner_created_at_idx').on(
      task.ownerId,
      task.createdAt,
      task.id,
    ),
    check(
      'tasks_status_check',
      sql`${task.status} in ('pending', 'completed')`,
    ),
    check(
      'tasks_priority_check',
      sql`${task.priority} in ('low', 'medium', 'high')`,
    ),
  ],
);

export const thoughts = sqliteTable(
  'thoughts',
  {
    id: text('id').primaryKey().notNull(),
    ownerId: text('owner_id').notNull(),
    kind: text('kind', { enum: THOUGHT_KINDS }).notNull().default('inbox'),
    body: text('body').notNull(),
    dueAt: text('due_at'),
    doneAt: text('done_at'),
    deleted: integer('deleted', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    // Server clock; the pull cursor. updatedAt is the client clock used for last-write-wins.
    syncedAt: text('synced_at').notNull(),
  },
  (thought) => [
    index('thoughts_owner_synced_at_idx').on(
      thought.ownerId,
      thought.syncedAt,
    ),
    check(
      'thoughts_kind_check',
      sql.raw(
        `kind in (${THOUGHT_KINDS.map((kind) => `'${kind}'`).join(', ')})`,
      ),
    ),
  ],
);
