'use client';

import Link from 'next/link';
import {
  ArrowUpIcon,
  CheckIcon,
  ListChecksIcon,
  LockIcon,
  LogOutIcon,
  XIcon,
} from 'lucide-react';
import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type SubmitEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  THOUGHT_BODY_MAX_LENGTH,
  type ThoughtKind,
  VAULT_PATTERN,
} from '@/lib/thoughts';
import {
  clearLocalThoughts,
  type LocalThought,
  loadThoughts,
  saveThought,
  type SyncStatus,
  syncThoughts,
} from './thought-store';
import { sortThoughts } from './thought-sort';
import { WorkspaceUpdate } from './workspace-update';

const KINDS: Record<ThoughtKind, { label: string; color: string }> = {
  inbox: { label: 'Unsorted', color: '#9AA3B2' },
  build: { label: 'Build', color: '#8F9BEB' },
  idea: { label: 'Idea', color: '#72C3F1' },
  tech: { label: 'Tech', color: '#2F8FF5' },
  reminder: { label: 'Reminder', color: '#E8584F' },
  office: { label: 'Office', color: '#7084D7' },
  finance: { label: 'Vault', color: '#FD9149' },
  work: { label: 'Work', color: '#9789CF' },
  trip: { label: 'Trip', color: '#B82B66' },
};
const PICKABLE = (Object.keys(KINDS) as ThoughtKind[]).filter(
  (kind) => kind !== 'inbox',
);
// Clef's top-option probability needed before an unsorted thought is re-kinded.
const SORT_CONFIDENCE = 0.6;
const STATUS_TEXT: Record<SyncStatus | 'syncing', string> = {
  syncing: 'Syncing',
  synced: 'Synced',
  offline: 'Offline · saved on phone',
  'signed-out': 'Signed out · saved on phone',
  error: 'Sync failed · saved on phone',
};

const clock = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const dayLabel = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: '2-digit',
  month: 'short',
});
const shortDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

type TodayProps = {
  version: string;
  displayName: string | null;
  signInPath: string;
  signOutPath: string;
};

// Strictly increasing so last-write-wins never ties with the previous edit.
function stamp(previous?: string): string {
  const now = Date.now();
  const last = previous ? Date.parse(previous) : 0;
  return new Date(Math.max(now, last + 1)).toISOString();
}

function nextHourLocal(now: Date): string {
  const next = new Date(now);
  next.setHours(now.getHours() + 1, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}T${pad(next.getHours())}:00`;
}

// Minute-granular clock; null during server render so hydration matches.
function subscribeClock(onChange: () => void) {
  const id = window.setInterval(onChange, 30_000);
  return () => window.clearInterval(id);
}
const clockSnapshot = () => Math.floor(Date.now() / 60_000) * 60_000;
const serverClock = () => null;

function greeting(now: Date): string {
  const hour = now.getHours();
  if (hour < 5) return 'Still up';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function Clock({ iso }: { iso: string }) {
  const [hours, minutes] = clock.format(new Date(iso)).split(':');
  return (
    <>
      {hours}
      <em>:{minutes}</em>
    </>
  );
}

export function Today({
  version,
  displayName,
  signInPath,
  signOutPath,
}: TodayProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const nowMs = useSyncExternalStore(
    subscribeClock,
    clockSnapshot,
    serverClock,
  );
  const now = useMemo(() => (nowMs === null ? null : new Date(nowMs)), [nowMs]);
  const [thoughts, setThoughts] = useState<LocalThought[]>([]);
  const [status, setStatus] = useState<SyncStatus | 'syncing'>('syncing');
  const [storageError, setStorageError] = useState(false);
  const [draft, setDraft] = useState('');
  const [kind, setKind] = useState<ThoughtKind | null>(null);
  const [due, setDue] = useState('');
  const [filter, setFilter] = useState<ThoughtKind | null>(null);
  const [armed, setArmed] = useState<string | null>(null);

  const attempted = useRef(new Set<string>());

  // Asks Clef to sort unsorted thoughts once per session each; low-confidence
  // answers leave the thought unsorted for the Sounding pass.
  const autoSort = useCallback(async (list: LocalThought[]) => {
    const batch = list
      .filter(
        (t) => t.kind === 'inbox' && !t.deleted && !attempted.current.has(t.id),
      )
      .slice(0, 20);
    if (batch.length === 0) return;
    for (const t of batch) attempted.current.add(t.id);
    try {
      const results = await sortThoughts(
        batch.map(({ id, body }) => ({ id, body })),
      );
      const current = new Map((await loadThoughts()).map((t) => [t.id, t]));
      let changed = false;
      for (const result of results) {
        const t = current.get(result.id);
        // Skip thoughts the user re-kinded or deleted while Clef was thinking.
        if (!t || t.kind !== 'inbox' || t.deleted) continue;
        if (result.confidence < SORT_CONFIDENCE) continue;
        await saveThought({
          ...t,
          kind: result.kind,
          updatedAt: stamp(t.updatedAt),
          dirty: true,
        });
        changed = true;
      }
      if (changed) {
        const status = await syncThoughts();
        setThoughts(await loadThoughts());
        setStatus(status);
      }
    } catch {
      // Sorting is optional; thoughts stay unsorted and are retried next session.
    }
  }, []);

  const sync = useCallback(async () => {
    setStatus('syncing');
    const result = await syncThoughts();
    const list = await loadThoughts();
    setThoughts(list);
    setStatus(result);
    if (result === 'synced') void autoSort(list);
  }, [autoSort]);

  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    // iOS shrinks only the visual viewport when the keyboard opens.
    const update = () =>
      setKeyboard(viewport.height < window.innerHeight - 120);
    viewport.addEventListener('resize', update);
    return () => viewport.removeEventListener('resize', update);
  }, []);

  useEffect(() => {
    void navigator.storage?.persist?.();
    loadThoughts()
      .then((list) => {
        setThoughts(list);
        if (displayName) void sync();
        else setStatus('signed-out');
      })
      .catch(() => setStorageError(true));
    const onVisible = () => {
      if (!document.hidden && displayName) void sync();
    };
    window.addEventListener('online', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [displayName, sync]);

  const write = useCallback(
    async (thought: LocalThought) => {
      setThoughts((list) => [
        ...list.filter((t) => t.id !== thought.id),
        thought,
      ]);
      try {
        await saveThought(thought);
      } catch {
        setStorageError(true);
        return;
      }
      if (displayName) void sync();
    },
    [displayName, sync],
  );

  const edit = (thought: LocalThought, patch: Partial<LocalThought>) =>
    write({
      ...thought,
      ...patch,
      updatedAt: stamp(thought.updatedAt),
      dirty: true,
    });

  const suggestedKind: ThoughtKind =
    kind ?? (VAULT_PATTERN.test(draft) ? 'finance' : 'inbox');

  function submit(event?: SubmitEvent<HTMLFormElement>) {
    event?.preventDefault();
    const body = draft.trim();
    if (!body) return;
    const createdAt = stamp();
    const dueAt =
      suggestedKind === 'reminder' && due ? new Date(due).toISOString() : null;
    void write({
      id: crypto.randomUUID(),
      kind: suggestedKind,
      body,
      dueAt,
      doneAt: null,
      deleted: false,
      createdAt,
      updatedAt: createdAt,
      dirty: true,
    });
    setDraft('');
    setKind(null);
    setDue('');
    inputRef.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit();
  }

  function pickKind(next: ThoughtKind) {
    const value = kind === next ? null : next;
    setKind(value);
    if (value === 'reminder' && !due && now) setDue(nextHourLocal(now));
  }

  async function signOut(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    await clearLocalThoughts().catch(() => undefined);
    window.location.href = signOutPath;
  }

  const view = useMemo(() => {
    const live = thoughts.filter((t) => !t.deleted);
    if (!now) return null;
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(startOfDay);
    endOfDay.setDate(endOfDay.getDate() + 1);
    const dueList = live
      .filter((t) => t.dueAt && !t.doneAt && t.dueAt < endOfDay.toISOString())
      .sort((a, b) => (a.dueAt ?? '').localeCompare(b.dueAt ?? ''));
    const counts = new Map<ThoughtKind, number>();
    for (const t of live) counts.set(t.kind, (counts.get(t.kind) ?? 0) + 1);
    return {
      dueList,
      startIso: startOfDay.toISOString(),
      counts: [...counts].sort((a, b) => b[1] - a[1]),
      todayCount: live.filter((t) => t.createdAt >= startOfDay.toISOString())
        .length,
      total: live.length,
      recent: live
        .filter((t) => !filter || t.kind === filter)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 80),
    };
  }, [thoughts, now, filter]);

  if (!displayName && status === 'signed-out' && thoughts.length === 0) {
    return (
      <div className="aloft">
        <div className="aloft-ambient" />
        <main className="aloft-signin">
          <span className="aloft-orb aloft-orb-lg" aria-hidden />
          <h1>Aloft</h1>
          <p>Your thoughts, kept and connected.</p>
          <a className="aloft-primary" href={signInPath}>
            Sign in with ChatGPT
          </a>
        </main>
      </div>
    );
  }

  const next = view?.dueList[0];
  const pending = thoughts.filter((t) => t.dirty).length;

  return (
    <div className="aloft" data-keyboard={keyboard}>
      <WorkspaceUpdate version={version} blocked={draft.length > 0} />
      <div className="aloft-ambient" />
      <div className="aloft-scroll">
        <header className="aloft-top">
          <span className="aloft-mono aloft-muted">
            {now ? dayLabel.format(now) : ' '}
          </span>
          <span className="aloft-sp" />
          <output className="aloft-status aloft-mono">
            <i data-state={status} />
            {STATUS_TEXT[status]}
            {pending > 0 && status !== 'syncing' && status !== 'synced'
              ? ` · ${pending}`
              : ''}
          </output>
          <Link
            className="aloft-icon aloft-glass"
            href="/tasks"
            aria-label="Tasks"
          >
            <ListChecksIcon size={16} strokeWidth={1.5} />
          </Link>
          {displayName ? (
            <a
              className="aloft-icon aloft-glass"
              href={signOutPath}
              onClick={signOut}
              aria-label={`Sign out ${displayName}`}
            >
              <LogOutIcon size={15} strokeWidth={1.5} />
            </a>
          ) : (
            <a className="aloft-chip" href={signInPath}>
              Sign in
            </a>
          )}
        </header>

        {storageError && (
          <p className="aloft-alert" role="alert">
            This browser blocked on-device storage, so new thoughts can’t be
            saved. Open Aloft from the Home Screen or leave private browsing.
          </p>
        )}

        <section className="aloft-hello">
          <h1>{now ? greeting(now) : ' '}</h1>
          {view && (
            <div className="aloft-metric">
              <b>
                {next?.dueAt ? (
                  <Clock iso={next.dueAt} />
                ) : (
                  String(view.todayCount).padStart(2, '0')
                )}
              </b>
              <span className="aloft-mono aloft-muted">
                {next ? (
                  <>
                    {next.dueAt && next.dueAt < view.startIso
                      ? 'Overdue'
                      : 'Next'}{' '}
                    · <span className="aloft-clip">{next.body}</span>
                    <br />
                    {view.dueList.length} due · {view.todayCount} today
                  </>
                ) : (
                  <>
                    Thoughts today
                    <br />
                    {view.total} kept in all
                  </>
                )}
              </span>
            </div>
          )}
        </section>

        {view && view.counts.length > 0 && (
          <nav className="aloft-fan" aria-label="Filter by kind">
            {view.counts.map(([k, n], index) => (
              <button
                key={k}
                type="button"
                aria-pressed={filter === k}
                onClick={() => setFilter(filter === k ? null : k)}
                style={
                  {
                    '--k': KINDS[k].color,
                    '--r': `${((index % 5) - 2) * 2.5}deg`,
                  } as CSSProperties
                }
              >
                <span>
                  {k === 'finance' && <LockIcon size={11} strokeWidth={1.75} />}
                  {KINDS[k].label}
                </span>
                <small className="aloft-mono">{n}</small>
                <i />
              </button>
            ))}
          </nav>
        )}

        {view && view.dueList.length > 0 && (
          <section className="aloft-card aloft-glass" aria-label="Due today">
            <h2 className="aloft-mono aloft-muted">Due today</h2>
            <ul>
              {view.dueList.map((t) => (
                <li key={t.id} className="aloft-row aloft-enter">
                  <span className="aloft-time aloft-mono">
                    {t.dueAt && <Clock iso={t.dueAt} />}
                  </span>
                  <p>
                    {t.body}
                    {t.dueAt && t.dueAt < view.startIso && (
                      <small>
                        Carried from {shortDay.format(new Date(t.dueAt))}
                      </small>
                    )}
                  </p>
                  <button
                    type="button"
                    className="aloft-check"
                    aria-label={`Mark done: ${t.body}`}
                    onClick={() => edit(t, { doneAt: stamp() })}
                  >
                    <CheckIcon size={14} strokeWidth={2} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {view && (
          <section className="aloft-card aloft-glass" aria-label="Thoughts">
            <h2 className="aloft-mono aloft-muted">
              {filter ? KINDS[filter].label : 'Latest'}
              {filter && (
                <button type="button" onClick={() => setFilter(null)}>
                  Show all
                </button>
              )}
            </h2>
            {view.recent.length === 0 ? (
              <p className="aloft-empty">
                Nothing here yet. Type whatever is on your mind below — sorting
                can wait.
              </p>
            ) : (
              <ul>
                {view.recent.map((t) => (
                  <li
                    key={t.id}
                    className="aloft-row aloft-enter"
                    data-done={Boolean(t.doneAt)}
                  >
                    <span className="aloft-time aloft-mono">
                      <Clock iso={t.createdAt} />
                    </span>
                    <p>
                      {t.body}
                      <small>
                        <i style={{ background: KINDS[t.kind].color }} />
                        {KINDS[t.kind].label}
                        {t.dirty ? ' · on phone' : ''}
                      </small>
                    </p>
                    <button
                      type="button"
                      className="aloft-del"
                      data-armed={armed === t.id}
                      aria-label={
                        armed === t.id ? 'Confirm delete' : `Delete: ${t.body}`
                      }
                      onBlur={() => setArmed(null)}
                      onClick={() => {
                        if (armed !== t.id) return setArmed(t.id);
                        setArmed(null);
                        void edit(t, {
                          deleted: true,
                          body: '',
                          dueAt: null,
                          doneAt: null,
                        });
                      }}
                    >
                      {armed === t.id ? (
                        'Delete'
                      ) : (
                        <XIcon size={14} strokeWidth={1.75} />
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      <form className="aloft-composer" onSubmit={submit}>
        <fieldset
          className="aloft-kinds"
          aria-label="Kind"
          data-show={draft.length > 0 || kind !== null}
        >
          {PICKABLE.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={suggestedKind === k}
              // Keep the textarea focused so the keyboard stays up.
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => pickKind(k)}
              style={{ '--k': KINDS[k].color } as CSSProperties}
            >
              <i />
              {KINDS[k].label}
            </button>
          ))}
        </fieldset>
        {suggestedKind === 'reminder' && (
          <label className="aloft-due">
            <span className="aloft-mono aloft-muted">Remind</span>
            <input
              type="datetime-local"
              value={due}
              onChange={(event) => setDue(event.target.value)}
            />
          </label>
        )}
        {suggestedKind === 'finance' && kind === null && (
          <p className="aloft-vault aloft-mono">
            <LockIcon size={11} strokeWidth={1.75} /> Looks like money · goes to
            the Vault, never to AI
          </p>
        )}
        <div className="aloft-bar">
          <textarea
            ref={inputRef}
            rows={1}
            value={draft}
            maxLength={THOUGHT_BODY_MAX_LENGTH}
            placeholder="What’s on your mind?"
            aria-label="New thought"
            onKeyDown={onKeyDown}
            onChange={(event) => {
              setDraft(event.target.value);
              const el = event.target;
              el.style.height = 'auto';
              el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
            }}
          />
          <button
            type="submit"
            className="aloft-send aloft-orb"
            disabled={!draft.trim()}
            aria-label="Save thought"
          >
            <ArrowUpIcon size={18} strokeWidth={2} />
          </button>
        </div>
      </form>
    </div>
  );
}
