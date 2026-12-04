'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowUpIcon,
  CheckIcon,
  LockIcon,
  LogOutIcon,
  TagsIcon,
  WaypointsIcon,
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
import type { Category } from '@/lib/thoughts';
import { type Answer, applyAnswer } from '@/lib/answer-queue';
import { SORT_CONFIDENCE } from '@/lib/clef';
import { swipe, SwipeRow } from './swipe';
import { appendAnswer } from '@/lib/gap';
import {
  buildQuestions,
  type Question,
  type SoundingData,
} from '@/lib/sounding';
import {
  clearLocalThoughts,
  type LocalThought,
  loadThoughts,
  pendingAnswers,
  queueAnswer,
  saveThought,
  type SyncStatus,
  syncThoughts,
} from './thought-store';
import { sortThoughts } from './thought-sort';
import { kindMeta, pickable } from './kinds';
import { CategoriesSheet } from './categories-sheet';
import { NewCategory } from './new-category';
import { registerServiceWorker } from './service-worker';
import { type DueChoice, Sounding } from './sounding';
import { WorkspaceUpdate } from './workspace-update';
import { Ask } from './ask';
import { SourceCard, useSources } from './sources';

const SOUNDING_DAY = 'aloft-sounding-day';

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
  const router = useRouter();
  const [soundingData, setSoundingData] = useState<SoundingData>({
    links: [],
    deferrals: [],
  });
  const [sounding, setSounding] = useState<Question[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const soundingFetched = useRef(false);
  const { sources, ingest } = useSources();

  // Once per session: Clef proposes links, then Sounding opens by itself on
  // the first visit of the day when something needs an answer.
  const prepareSounding = useCallback(async () => {
    let data: SoundingData;
    try {
      const response = await fetch('/api/sounding', {
        method: 'POST',
        redirect: 'error',
      });
      if (!response.ok) return;
      data = (await response.json()) as SoundingData & {
        categories?: Category[];
      };
    } catch {
      return;
    }
    // Answers still waiting to be sent already count on this device.
    data = (await pendingAnswers().catch(() => [])).reduce(applyAnswer, data);
    setSoundingData(data);
    if ('categories' in data && Array.isArray(data.categories))
      setCategories(data.categories);
    const { ask } = buildQuestions(await loadThoughts(), data, new Date());
    const day = new Date().toDateString();
    let seen: string | null = null;
    try {
      seen = window.localStorage.getItem(SOUNDING_DAY);
    } catch {
      // Without storage Sounding still opens from its card.
    }
    if (ask.length === 0 || seen === day) return;
    try {
      window.localStorage.setItem(SOUNDING_DAY, day);
    } catch {
      // Same as above.
    }
    setSounding(ask);
  }, []);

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
      const { results, categories: latest } = await sortThoughts(
        batch.map(({ id, body }) => ({ id, body })),
      );
      // Clef may have created categories while sorting.
      setCategories(latest);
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

  const refreshThoughts = useCallback(async () => {
    setStatus('syncing');
    const result = await syncThoughts();
    setThoughts(await loadThoughts());
    setStatus(result);
    return result;
  }, []);

  const sync = useCallback(async () => {
    setStatus('syncing');
    const result = await syncThoughts();
    const list = await loadThoughts();
    setThoughts(list);
    setStatus(result);
    if (result !== 'synced') return;
    // Sort first so Sounding does not ask about thoughts Clef just placed.
    await autoSort(list);
    void ingest(list);
    if (soundingFetched.current) return;
    soundingFetched.current = true;
    void prepareSounding();
  }, [autoSort, ingest, prepareSounding]);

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

  useEffect(() => void registerServiceWorker(version), [version]);

  useEffect(() => {
    void navigator.storage?.persist?.();
    void pendingAnswers()
      .then((queue) => setSoundingData((d) => queue.reduce(applyAnswer, d)))
      .catch(() => undefined);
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

  // Set by any local change; leaving the app then asks the server to sort and
  // link, and that keeps running after the app is closed.
  const unconsolidated = useRef(false);
  useEffect(() => {
    if (!displayName) return;
    const onHide = () => {
      if (!document.hidden || !unconsolidated.current) return;
      unconsolidated.current = false;
      void fetch('/api/consolidate', { method: 'POST', keepalive: true }).catch(
        () => undefined,
      );
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [displayName]);

  const write = useCallback(
    async (thought: LocalThought) => {
      unconsolidated.current = true;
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

  // Re-read so an answer never overwrites a newer edit with Sounding's snapshot.
  const editById = async (
    id: string,
    patch:
      | Partial<LocalThought>
      | ((latest: LocalThought) => Partial<LocalThought>),
  ) => {
    const latest = (await loadThoughts()).find((t) => t.id === id);
    if (latest && !latest.deleted)
      await edit(latest, typeof patch === 'function' ? patch(latest) : patch);
  };

  // Applied here at once and queued on the device, so an answer given offline
  // reaches the server with the next sync.
  function answerSounding(answer: Answer) {
    setSoundingData((d) => applyAnswer(d, answer));
    void queueAnswer(answer)
      .then(syncThoughts)
      .catch(() => undefined);
  }

  // The answer is added to the note at once, so it survives offline; the chat
  // model then rewrites the note around it, unless the note changed meanwhile.
  async function answerGap(id: string, question: string, answer: string) {
    let asked: LocalThought | undefined;
    let appended = '';
    await editById(id, (latest) => {
      asked = latest;
      appended = appendAnswer(latest.body, answer);
      return { body: appended };
    });
    if (!asked) return;
    const response = await fetch('/api/thoughts/rewrite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        body: asked.body,
        kind: asked.kind,
        question,
        answer,
      }),
    });
    if (!response.ok) return;
    const { body } = (await response.json()) as { body: string | null };
    const latest = (await loadThoughts()).find((t) => t.id === id);
    if (body && latest && !latest.deleted && latest.body === appended)
      await edit(latest, { body });
  }

  function onDue(
    thought: { id: string; dueAt: string | null },
    choice: DueChoice,
  ) {
    if (choice === 'done')
      return void editById(thought.id, { doneAt: stamp() });
    if (choice === 'drop') return void editById(thought.id, { dueAt: null });
    const was = new Date(thought.dueAt ?? Date.now());
    const next = new Date();
    next.setDate(next.getDate() + 1);
    next.setHours(was.getHours(), was.getMinutes(), 0, 0);
    void editById(thought.id, { dueAt: next.toISOString() });
  }

  function onLater(key: string) {
    const until = new Date();
    until.setHours(24, 0, 0, 0);
    answerSounding({ action: 'defer', key, until: until.toISOString() });
  }

  async function createCategory(label: string): Promise<Category | string> {
    try {
      const response = await fetch('/api/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        body: JSON.stringify({ label }),
      });
      const data = (await response.json().catch(() => null)) as {
        category?: Category;
        categories?: Category[];
        error?: { message?: string };
      } | null;
      if (!response.ok || !data?.category)
        return data?.error?.message ?? 'Could not add that category.';
      setCategories(data.categories ?? []);
      return data.category;
    } catch {
      return 'Adding a category needs a connection.';
    }
  }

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

  const soundingQuestions = useMemo(
    () =>
      now
        ? buildQuestions(thoughts, soundingData, now)
        : { ask: [], stale: [] },
    [thoughts, soundingData, now],
  );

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
    <div
      className="aloft"
      data-keyboard={keyboard}
      {...swipe({
        edge: 'right',
        onSwipe: (to) => to === 'left' && router.push('/map'),
      })}
    >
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
          {displayName && (
            <button
              type="button"
              className="aloft-icon aloft-glass"
              onClick={() => setCategoriesOpen(true)}
              aria-label="Categories"
            >
              <TagsIcon size={16} strokeWidth={1.75} />
            </button>
          )}
          <Link
            className="aloft-icon aloft-glass"
            href="/map"
            aria-label="Mind map"
          >
            <WaypointsIcon size={16} strokeWidth={1.5} />
          </Link>
          {displayName && <Ask />}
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
                    '--k': kindMeta(k, categories).color,
                    '--r': `${((index % 5) - 2) * 2.5}deg`,
                  } as CSSProperties
                }
              >
                <span>
                  {k === 'finance' && <LockIcon size={11} strokeWidth={1.75} />}
                  {kindMeta(k, categories).label}
                </span>
                <small className="aloft-mono">{n}</small>
                <i />
              </button>
            ))}
          </nav>
        )}

        {soundingQuestions.ask.length > 0 && (
          <section className="aloft-card aloft-glass aloft-ready">
            <p>
              <b>Sounding ready</b>
              <small>
                {soundingQuestions.ask.length}{' '}
                {soundingQuestions.ask.length === 1 ? 'question' : 'questions'}{' '}
                · about{' '}
                {Math.max(
                  1,
                  Math.round((soundingQuestions.ask.length * 20) / 60),
                )}{' '}
                min
              </small>
            </p>
            <button
              type="button"
              className="aloft-start"
              onClick={() => setSounding(soundingQuestions.ask)}
            >
              <span className="aloft-orb" aria-hidden />
              Start
            </button>
          </section>
        )}

        {view && view.dueList.length > 0 && (
          <section className="aloft-card aloft-glass" aria-label="Due today">
            <h2 className="aloft-mono aloft-muted">Due today</h2>
            <ul>
              {view.dueList.map((t) => (
                <SwipeRow
                  key={t.id}
                  className="aloft-row aloft-enter"
                  onSwipe={(to) =>
                    to === 'right' && void edit(t, { doneAt: stamp() })
                  }
                >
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
                </SwipeRow>
              ))}
            </ul>
          </section>
        )}

        {view && (
          <section
            className="aloft-card aloft-glass aloft-feed"
            aria-label="Thoughts"
          >
            <h2 className="aloft-mono aloft-muted">
              {filter ? kindMeta(filter, categories).label : 'Latest'}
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
                  <SwipeRow
                    key={t.id}
                    className="aloft-row aloft-enter"
                    data-done={Boolean(t.doneAt)}
                    onSwipe={(to) => {
                      if (to === 'right')
                        void edit(t, { doneAt: t.doneAt ? null : stamp() });
                      else if (to === 'left') setArmed(t.id);
                    }}
                  >
                    <span className="aloft-time aloft-mono">
                      <Clock iso={t.createdAt} />
                    </span>
                    <p>
                      {t.body}
                      <small>
                        <i
                          style={{
                            background: kindMeta(t.kind, categories).color,
                          }}
                        />
                        {kindMeta(t.kind, categories).label}
                        {t.dirty ? ' · on phone' : ''}
                      </small>
                    </p>
                    <span className="aloft-acts">
                      <button
                        type="button"
                        className="aloft-check"
                        aria-pressed={Boolean(t.doneAt)}
                        aria-label={`Done: ${t.body}`}
                        onClick={() =>
                          void edit(t, { doneAt: t.doneAt ? null : stamp() })
                        }
                      >
                        <CheckIcon size={14} strokeWidth={2} />
                      </button>
                      <button
                        type="button"
                        className="aloft-del"
                        data-armed={armed === t.id}
                        aria-label={
                          armed === t.id
                            ? 'Confirm delete'
                            : `Delete: ${t.body}`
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
                    </span>
                    <SourceCard source={sources.get(t.id)} />
                  </SwipeRow>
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
          {pickable(categories).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={suggestedKind === k}
              // Keep the textarea focused so the keyboard stays up.
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => pickKind(k)}
              style={{ '--k': kindMeta(k, categories).color } as CSSProperties}
            >
              <i />
              {kindMeta(k, categories).label}
            </button>
          ))}
          <NewCategory
            onCreate={async (label) => {
              const result = await createCategory(label);
              if (typeof result === 'string') return result;
              setKind(result.slug);
              return null;
            }}
          />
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

      {sounding && (
        <Sounding
          questions={sounding}
          stale={soundingQuestions.stale}
          categories={categories}
          onCreateCategory={createCategory}
          onKind={(thought, k) => void editById(thought.id, { kind: k })}
          onDue={onDue}
          onLink={(link, accept) =>
            answerSounding({ action: 'link', id: link.id, accept })
          }
          onGap={(thought, question, answer) => {
            setSoundingData((d) => ({ ...d, gap: null }));
            void answerGap(thought.id, question, answer).catch(() => undefined);
          }}
          onLater={onLater}
          onReset={(key) => answerSounding({ action: 'reset', key })}
          onClose={() => setSounding(null)}
        />
      )}

      {categoriesOpen && (
        <CategoriesSheet
          categories={categories}
          thoughts={thoughts}
          onCategoriesChange={setCategories}
          onCategoryRemoved={(removed, into) => {
            if (filter === removed) setFilter(into === 'inbox' ? null : into);
            if (kind === removed) setKind(null);
          }}
          onCreateCategory={createCategory}
          onSync={refreshThoughts}
          onClose={() => setCategoriesOpen(false)}
        />
      )}
    </div>
  );
}
