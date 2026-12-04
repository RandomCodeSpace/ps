export const THOUGHT_KINDS = [
  'inbox',
  'build',
  'idea',
  'tech',
  'reminder',
  'office',
  'finance',
  'work',
  'trip',
] as const;
export const THOUGHT_BODY_MAX_LENGTH = 4_000;
export const SYNC_BATCH_MAX = 50;

export type BuiltinKind = (typeof THOUGHT_KINDS)[number];
// A built-in kind or the slug of a category the user added.
export type ThoughtKind = string;
export type Category = { slug: string; label: string };

export const CATEGORY_LABEL_MAX = 24;
// Built-in slugs plus the labels the app shows for them; never user categories.
export const RESERVED_SLUGS = new Set<string>([
  ...THOUGHT_KINDS,
  'unsorted',
  'vault',
]);
export const KIND_SLUG = /^[\p{Ll}\p{Lo}\p{N}][\p{Ll}\p{Lo}\p{N}-]{0,31}$/u;

export function categorySlug(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

export type Thought = {
  id: string;
  kind: ThoughtKind;
  body: string;
  dueAt: string | null;
  doneAt: string | null;
  deleted: boolean;
  createdAt: string;
  updatedAt: string;
};

export type LocalThought = Thought & { dirty: boolean };

export type SyncRequest = {
  since: string | null;
  owner: string | null;
  changes: Thought[];
};
export type SyncResponse = {
  thoughts: Thought[];
  cursor: string | null;
  owner: string;
  more: boolean;
};

// Opaque per-account tag the device keeps, so local data from one account is
// never pushed into another. The raw user id never reaches the client.
export async function ownerTag(userId: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`aloft-owner:${userId}`),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

// On-device finance check: matching notes go to the Vault and never reach an AI model.
export const VAULT_PATTERN =
  /₹|\b(sip|emi|loan|tax|invest\w*|mutual fund|insurance|salary|budget|credit card|bank)\b/i;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export function isIsoTimestamp(value: unknown): value is string {
  return typeof value === 'string' && ISO.test(value);
}

function isKind(value: unknown): value is ThoughtKind {
  return typeof value === 'string' && KIND_SLUG.test(value);
}

// Validates one pushed change. Throws an Error whose message is safe to show.
export function parseThought(value: unknown): Thought {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Each change must be a thought object.');
  const t = value as Record<string, unknown>;
  if (typeof t.id !== 'string' || !UUID.test(t.id))
    throw new Error('Each thought needs a UUID id.');
  if (!isKind(t.kind)) throw new Error('Unknown thought kind.');
  if (typeof t.deleted !== 'boolean')
    throw new Error('deleted must be a boolean.');
  if (
    typeof t.body !== 'string' ||
    t.body.length > THOUGHT_BODY_MAX_LENGTH ||
    (!t.deleted && !t.body.trim())
  )
    throw new Error(
      `A thought must be 1 to ${THOUGHT_BODY_MAX_LENGTH} characters.`,
    );
  if (!isIsoTimestamp(t.createdAt) || !isIsoTimestamp(t.updatedAt))
    throw new Error('createdAt and updatedAt must be ISO timestamps.');
  if (
    (t.dueAt !== null && !isIsoTimestamp(t.dueAt)) ||
    (t.doneAt !== null && !isIsoTimestamp(t.doneAt))
  )
    throw new Error('dueAt and doneAt must be null or ISO timestamps.');

  // A deleted thought keeps only its tombstone, never its text.
  return {
    id: t.id,
    kind: t.kind,
    body: t.deleted ? '' : t.body.trim(),
    dueAt: t.deleted ? null : (t.dueAt as string | null),
    doneAt: t.deleted ? null : (t.doneAt as string | null),
    deleted: t.deleted,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

// What the device keeps for one id after a sync round. `pushedAt` is the
// updatedAt that was sent, `row` the server copy; later updatedAt wins.
export function mergeThought(
  local: LocalThought | undefined,
  pushedAt: string | undefined,
  row: Thought | undefined,
): LocalThought | undefined {
  let next = local;
  // Clean only if the user did not edit it again while the push was in flight.
  if (next?.dirty && pushedAt === next.updatedAt)
    next = { ...next, dirty: false };
  if (
    row &&
    (!next ||
      (next.dirty
        ? row.updatedAt > next.updatedAt
        : row.updatedAt >= next.updatedAt))
  )
    next = { ...row, dirty: false };
  return next;
}
