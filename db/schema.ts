import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  uniqueIndex,
  text,
} from 'drizzle-orm/sqlite-core';
import { LINK_STATUSES } from '../lib/sounding';
import { SOURCE_STATUSES } from '../lib/sources';

// The old Task Workspace table. The app no longer uses it; it stays defined so
// drizzle-kit does not generate a migration that drops its rows.
const TASK_STATUSES = ['pending', 'completed'] as const;
const TASK_PRIORITIES = ['low', 'medium', 'high'] as const;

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
    // A built-in kind or a slug from `categories`.
    kind: text('kind').notNull().default('inbox'),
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
    index('thoughts_owner_synced_at_idx').on(thought.ownerId, thought.syncedAt),
  ],
);

// Pairs of thoughts Clef judged; every verdict is kept so a pair is never re-asked.
export const links = sqliteTable(
  'links',
  {
    id: text('id').primaryKey().notNull(),
    ownerId: text('owner_id').notNull(),
    // aId < bId, so a pair has one row.
    aId: text('a_id').notNull(),
    bId: text('b_id').notNull(),
    status: text('status', { enum: LINK_STATUSES }).notNull(),
    confidence: real('confidence').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (link) => [
    uniqueIndex('links_owner_pair_idx').on(link.ownerId, link.aId, link.bId),
    check(
      'links_status_check',
      sql.raw(
        `status in (${LINK_STATUSES.map((status) => `'${status}'`).join(', ')})`,
      ),
    ),
  ],
);

// Sounding questions answered "Later": hidden until `until`, stale at 3.
export const deferrals = sqliteTable(
  'deferrals',
  {
    ownerId: text('owner_id').notNull(),
    key: text('key').notNull(),
    count: integer('count').notNull(),
    until: text('until').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (deferral) => [primaryKey({ columns: [deferral.ownerId, deferral.key] })],
);

// Categories the user added on top of the built-in kinds; Clef sorts into these too.
export const categories = sqliteTable(
  'categories',
  {
    ownerId: text('owner_id').notNull(),
    slug: text('slug').notNull(),
    label: text('label').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (category) => [primaryKey({ columns: [category.ownerId, category.slug] })],
);

// A web page linked from a thought, read and summarised on the server.
export const sources = sqliteTable(
  'sources',
  {
    ownerId: text('owner_id').notNull(),
    thoughtId: text('thought_id').notNull(),
    url: text('url').notNull(),
    finalUrl: text('final_url'),
    title: text('title'),
    summary: text('summary'),
    // JSON string arrays.
    points: text('points').notNull().default('[]'),
    quotes: text('quotes').notNull().default('[]'),
    status: text('status', { enum: SOURCE_STATUSES }).notNull(),
    error: text('error'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (source) => [
    primaryKey({ columns: [source.ownerId, source.thoughtId] }),
    check(
      'sources_status_check',
      sql.raw(
        `status in (${SOURCE_STATUSES.map((status) => `'${status}'`).join(', ')})`,
      ),
    ),
  ],
);
