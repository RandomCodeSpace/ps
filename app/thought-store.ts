import {
  type LocalThought,
  mergeThought,
  SYNC_BATCH_MAX,
  type SyncResponse,
  type Thought,
} from '@/lib/thoughts';
import { clearServiceWorkerCaches } from './service-worker';

export type { LocalThought };

// IndexedDB is the source of truth on the device; D1 is the synced copy.
export type SyncStatus = 'synced' | 'offline' | 'signed-out' | 'error';

const DB_NAME = 'aloft';
let opening: Promise<IDBDatabase> | undefined;

function openDb(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('thoughts', { keyPath: 'id' });
      request.result.createObjectStore('meta');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export async function loadThoughts(): Promise<LocalThought[]> {
  const db = await openDb();
  return result(db.transaction('thoughts').objectStore('thoughts').getAll());
}

export async function saveThought(thought: LocalThought): Promise<void> {
  const tx = (await openDb()).transaction('thoughts', 'readwrite');
  tx.objectStore('thoughts').put(thought);
  await committed(tx);
}

async function clearAll(): Promise<void> {
  const tx = (await openDb()).transaction(['thoughts', 'meta'], 'readwrite');
  tx.objectStore('thoughts').clear();
  tx.objectStore('meta').clear();
  await committed(tx);
}

async function getMeta(key: 'cursor' | 'owner'): Promise<string | null> {
  const db = await openDb();
  const value = await result(
    db.transaction('meta').objectStore('meta').get(key),
  );
  return typeof value === 'string' ? value : null;
}

// Applies one sync round with mergeThought, all in one transaction.
async function applySync(
  pushed: LocalThought[],
  rows: Thought[],
  cursor: string | null,
  owner: string,
): Promise<void> {
  const tx = (await openDb()).transaction(['thoughts', 'meta'], 'readwrite');
  const store = tx.objectStore('thoughts');
  const pushedAt = new Map(pushed.map((t) => [t.id, t.updatedAt]));
  const fromServer = new Map(rows.map((t) => [t.id, t]));
  for (const id of new Set([...pushedAt.keys(), ...fromServer.keys()])) {
    const local = (await result(store.get(id))) as LocalThought | undefined;
    const next = mergeThought(local, pushedAt.get(id), fromServer.get(id));
    if (next && next !== local) store.put(next);
  }
  if (cursor) tx.objectStore('meta').put(cursor, 'cursor');
  tx.objectStore('meta').put(owner, 'owner');
  await committed(tx);
}

async function runSync(): Promise<SyncStatus> {
  // Bounded so a misbehaving server cannot spin the loop forever.
  for (let round = 0; round < 20; round++) {
    if (!navigator.onLine) return 'offline';
    const dirty = (await loadThoughts())
      .filter((t) => t.dirty)
      .slice(0, SYNC_BATCH_MAX);
    let response: Response;
    try {
      response = await fetch('/api/thoughts/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        body: JSON.stringify({
          since: await getMeta('cursor'),
          owner: await getMeta('owner'),
          changes: dirty.map(({ dirty: _, ...thought }) => thought),
        }),
      });
    } catch {
      return 'offline';
    }
    if (response.status === 401) return 'signed-out';
    // Another account signed in on this device: drop the previous account's
    // local copy (its synced data is safe on the server) and start fresh.
    if (response.status === 409) {
      await clearAll();
      continue;
    }
    if (!response.ok) return 'error';
    const data = (await response.json()) as SyncResponse;
    await applySync(dirty, data.thoughts, data.cursor, data.owner);
    // Thoughts saved while this round was in flight go in the next round.
    if (!data.more && !(await loadThoughts()).some((t) => t.dirty))
      return 'synced';
  }
  return 'synced';
}

let running: Promise<SyncStatus> | undefined;
let signingOut = false;

// For sign-out: blocks new syncs and lets an in-flight one finish first, so it
// cannot write the account's data back after the wipe.
export async function clearLocalThoughts(): Promise<void> {
  signingOut = true;
  await running;
  await clearAll();
  await clearServiceWorkerCaches().catch(() => undefined);
}

export function syncThoughts(): Promise<SyncStatus> {
  if (signingOut) return Promise.resolve('signed-out');
  running ??= runSync()
    .catch(() => 'error' as const)
    .finally(() => (running = undefined));
  return running;
}
