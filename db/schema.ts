import { sql } from 'drizzle-orm';
import { check, index, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { TASK_PRIORITIES, TASK_STATUSES } from '../lib/tasks';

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
