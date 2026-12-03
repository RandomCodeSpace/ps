'use client';

import {
  CircleAlertIcon,
  CircleCheckIcon,
  ClipboardListIcon,
  Clock3Icon,
  ListChecksIcon,
  LogOutIcon,
  MoonIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  SunIcon,
  Trash2Icon,
} from 'lucide-react';
import {
  type MouseEvent,
  type SubmitEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import {
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_PRIORITIES,
  TASK_STATUSES,
  TASK_TITLE_MAX_LENGTH,
  type Task,
  type TaskCounts,
  type TaskList,
  type TaskPriority,
  type TaskStatus,
} from '@/lib/tasks';
import { cn } from '@/lib/utils';
import { OllamaTest } from './ollama-test';
import { WorkspaceUpdate } from './workspace-update';

const statusNames = { pending: 'Pending', completed: 'Completed' };
const priorityNames = { low: 'Low', medium: 'Medium', high: 'High' };
const priorityStyles = {
  low: 'bg-brand-tint text-brand-ink',
  medium: 'bg-amber-tint text-amber-ink',
  high: 'bg-rose-tint text-rose-ink',
};
const summaries = [
  {
    key: 'total',
    label: 'Total tasks',
    icon: ClipboardListIcon,
    color: 'bg-brand-tint text-brand-ink',
  },
  {
    key: 'pending',
    label: 'Pending',
    icon: Clock3Icon,
    color: 'bg-amber-tint text-amber-ink',
  },
  {
    key: 'completed',
    label: 'Completed',
    icon: CircleCheckIcon,
    color: 'bg-success-tint text-success-ink',
  },
] as const;
const rowColumns = 'lg:grid-cols-[minmax(0,1fr)_8rem_7rem_7rem_6rem]';
const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
});

type WorkspaceProps = {
  version: string;
  displayName: string | null;
  signInPath: string;
  signOutPath: string;
};

class RequestError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, redirect: 'manual' });
  if (response.type === 'opaqueredirect') {
    throw new RequestError(401, 'Sign in to view your tasks.');
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: { message?: unknown };
    } | null;
    const message = body?.error?.message;
    throw new RequestError(
      response.status,
      typeof message === 'string'
        ? message
        : response.status === 401
          ? 'Sign in to view your tasks.'
          : 'The request failed. Please try again.',
    );
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

function errorMessage(error: unknown) {
  return error instanceof RequestError
    ? error.message
    : 'Could not reach the server. Please try again.';
}

function WorkspaceHeader({
  displayName,
  signOutPath,
  onOllamaOpenChange,
}: Pick<WorkspaceProps, 'displayName' | 'signOutPath'> & {
  onOllamaOpenChange: (open: boolean) => void;
}) {
  const [dark, setDark] = useState(false);

  const applyThemeColor = useCallback((darkMode: boolean) => {
    const color = darkMode ? '#0e181f' : '#f7f7fa';
    let meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]:not([media])',
    );
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    meta.content = color;
  }, []);

  useEffect(() => {
    const system = window.matchMedia('(prefers-color-scheme: dark)');
    function syncTheme() {
      let theme: string | null = null;
      try {
        theme = window.localStorage.getItem('task-workspace-theme');
      } catch {
        // The theme still works when browser storage is unavailable.
      }
      const darkMode = theme ? theme === 'dark' : system.matches;
      document.documentElement.classList.toggle('dark', darkMode);
      applyThemeColor(darkMode);
      setDark(darkMode);
    }
    syncTheme();
    system.addEventListener('change', syncTheme);
    return () => system.removeEventListener('change', syncTheme);
  }, [applyThemeColor]);

  function toggleTheme() {
    const nextDark = !dark;
    document.documentElement.classList.toggle('dark', nextDark);
    applyThemeColor(nextDark);
    try {
      window.localStorage.setItem(
        'task-workspace-theme',
        nextDark ? 'dark' : 'light',
      );
    } catch {
      // The current theme remains active for this page.
    }
    setDark(nextDark);
  }

  return (
    <header className="workspace-header border-b bg-card">
      <div className="workspace-width flex h-14 items-center justify-between gap-2 sm:h-16 sm:gap-3">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
            <ListChecksIcon aria-hidden="true" className="size-5" />
          </span>
          <span className="text-sm leading-tight font-semibold tracking-tight sm:truncate sm:text-base">
            Task Workspace
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5 sm:gap-3">
          <Button
            type="button"
            size="icon-lg"
            variant="ghost"
            className="size-11 text-muted-foreground"
            onClick={toggleTheme}
            aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
            title={dark ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {dark ? (
              <SunIcon aria-hidden="true" />
            ) : (
              <MoonIcon aria-hidden="true" />
            )}
          </Button>
          {displayName && (
            <>
              <span
                className="hidden h-6 w-px bg-border sm:block"
                aria-hidden="true"
              />
              <OllamaTest onOpenChange={onOllamaOpenChange} />
              <span
                className="hidden max-w-48 truncate text-sm font-medium md:block"
                title={displayName}
              >
                {displayName}
              </span>
              <a
                href={signOutPath}
                target="_top"
                className={cn(
                  buttonVariants({ variant: 'ghost', size: 'icon-lg' }),
                  'size-11 text-muted-foreground',
                )}
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOutIcon aria-hidden="true" />
              </a>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

function TaskSummary({ counts }: { counts?: TaskCounts }) {
  return (
    <dl aria-label="Task counts" className="grid grid-cols-3 gap-2.5 sm:gap-4">
      {summaries.map(({ key, label, icon: Icon, color }) => (
        <div
          key={key}
          className="workspace-panel flex min-w-0 rounded-xl border bg-card p-2.5 shadow-xs sm:items-center sm:gap-4 sm:p-5"
        >
          <span
            className={cn(
              'hidden size-11 shrink-0 place-items-center rounded-lg sm:grid',
              color,
            )}
            aria-hidden="true"
          >
            <Icon className="size-4.5 sm:size-5" />
          </span>
          <div className="flex min-w-0 flex-col gap-0.5 sm:gap-1">
            <dt className="text-xs leading-tight font-medium text-muted-foreground sm:text-sm">
              {label}
            </dt>
            <dd className="text-[1.5rem] leading-tight font-semibold tracking-tight tabular-nums sm:text-[1.75rem]">
              {counts ? (
                counts[key]
              ) : (
                <span
                  aria-label="Unavailable"
                  className="text-muted-foreground"
                >
                  —
                </span>
              )}
            </dd>
          </div>
        </div>
      ))}
    </dl>
  );
}

type Editor = { task: Task | null };
type TaskFilters = {
  query: string;
  status: TaskStatus | '';
  priority: TaskPriority | '';
};

export function TaskWorkspace(props: WorkspaceProps) {
  const [ollamaOpen, setOllamaOpen] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    const shell = shellRef.current;
    if (!shell) return;

    const syncStandaloneHeight = () => {
      const coarse = window.matchMedia('(pointer: coarse)').matches;
      const standalone =
        (window.matchMedia('(display-mode: standalone)').matches && coarse) ||
        Boolean(
          (window.navigator as Navigator & { standalone?: boolean }).standalone,
        );
      if (!standalone) {
        root.style.removeProperty('--workspace-standalone-height');
        return;
      }

      const viewport = window.visualViewport;
      if (viewport && viewport.scale !== 1) return;
      if (viewport && viewport.height < shell.clientHeight - 100) return;

      root.style.removeProperty('--workspace-standalone-height');
      const measuredHeight = shell.clientHeight;
      const measuredWidth = shell.clientWidth;

      const portrait = window.matchMedia('(orientation: portrait)').matches;
      const screenLong = Math.max(window.screen.width, window.screen.height);
      const screenShort = Math.min(window.screen.width, window.screen.height);
      const expectedWidth = portrait ? screenShort : screenLong;
      const expectedHeight = portrait ? screenLong : screenShort;
      const gap = expectedHeight - measuredHeight;

      const styles = getComputedStyle(shell);
      const topInset =
        Number.parseFloat(styles.getPropertyValue('--workspace-safe-top')) || 0;
      const bottomInset =
        Number.parseFloat(styles.getPropertyValue('--workspace-safe-bottom')) ||
        0;

      // Some iOS Home Screen web apps under-report CSS viewport height by a
      // safe-area inset even though the WebView spans the full physical screen.
      const matchesInsetShortfall =
        gap > 0 &&
        ((topInset > 0 && Math.abs(gap - topInset) < 2) ||
          (bottomInset > 0 && Math.abs(gap - bottomInset) < 2) ||
          (topInset > 0 &&
            bottomInset > 0 &&
            Math.abs(gap - (topInset + bottomInset)) < 2));

      if (
        Math.abs(expectedWidth - measuredWidth) < 2 &&
        matchesInsetShortfall
      ) {
        root.style.setProperty(
          '--workspace-standalone-height',
          `${expectedHeight}px`,
        );
      }
    };

    syncStandaloneHeight();
    window.addEventListener('resize', syncStandaloneHeight);
    window.addEventListener('pageshow', syncStandaloneHeight);
    window.addEventListener('orientationchange', syncStandaloneHeight);
    return () => {
      window.removeEventListener('resize', syncStandaloneHeight);
      window.removeEventListener('pageshow', syncStandaloneHeight);
      window.removeEventListener('orientationchange', syncStandaloneHeight);
      root.style.removeProperty('--workspace-standalone-height');
    };
  }, []);

  return (
    <div ref={shellRef} className="workspace-shell">
      <WorkspaceHeader
        displayName={props.displayName}
        signOutPath={props.signOutPath}
        onOllamaOpenChange={setOllamaOpen}
      />
      {props.displayName ? (
        <TaskDashboard
          signInPath={props.signInPath}
          version={props.version}
          ollamaOpen={ollamaOpen}
        />
      ) : (
        <main className="workspace-scroll workspace-width workspace-bottom pt-12 sm:pt-20">
          <WorkspaceUpdate version={props.version} />
          <div className="workspace-panel mx-auto w-full max-w-md rounded-2xl border bg-card p-6 text-center shadow-xs sm:p-8">
            <span className="mx-auto mb-5 grid size-12 place-items-center rounded-xl bg-brand-tint text-brand-ink">
              <ListChecksIcon aria-hidden="true" className="size-6" />
            </span>
            <h1 className="text-2xl font-semibold tracking-tight">
              Your task workspace
            </h1>
            <p className="mt-2 text-base text-muted-foreground">
              Sign in to create and manage your tasks.
            </p>
            <a
              href={props.signInPath}
              target="_top"
              className={cn(buttonVariants(), 'mt-6 h-11 px-4')}
            >
              Sign in with ChatGPT
            </a>
          </div>
        </main>
      )}
    </div>
  );
}

function TaskDashboard({
  signInPath,
  version,
  ollamaOpen,
}: Pick<WorkspaceProps, 'signInPath' | 'version'> & { ollamaOpen: boolean }) {
  const [search, setSearch] = useState('');
  const [{ filters, list, loading, loadError }, setTaskLoad] = useState<{
    filters: TaskFilters;
    list: TaskList | null;
    loading: boolean;
    loadError: { message: string; unauthorized: boolean } | null;
  }>({
    filters: { query: '', status: '', priority: '' },
    list: null,
    loading: true,
    loadError: null,
  });
  const { query, status, priority } = filters;
  const [actionError, setActionError] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [mutating, setMutating] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const addButton = useRef<HTMLButtonElement>(null);
  const lastTrigger = useRef<HTMLElement | null>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const dialogOpen = editor !== null || deleting !== null || ollamaOpen;

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!dialogOpen || !viewport) return;

    const style = document.documentElement.style;
    function clearViewport() {
      style.removeProperty('--workspace-visible-top');
      style.removeProperty('--workspace-visible-height');
    }
    function syncViewport() {
      if (!viewport || viewport.scale !== 1) {
        clearViewport();
        return;
      }
      // iOS overlays the keyboard without resizing the layout viewport.
      style.setProperty('--workspace-visible-top', `${viewport.offsetTop}px`);
      style.setProperty('--workspace-visible-height', `${viewport.height}px`);
    }

    syncViewport();
    viewport.addEventListener('resize', syncViewport);
    viewport.addEventListener('scroll', syncViewport);
    return () => {
      viewport.removeEventListener('resize', syncViewport);
      viewport.removeEventListener('scroll', syncViewport);
      clearViewport();
    };
  }, [dialogOpen]);

  const requestTasks = useCallback((changes?: Partial<TaskFilters>) => {
    setTaskLoad((current) => ({
      ...current,
      filters: { ...current.filters, ...changes },
      loading: true,
      loadError: null,
    }));
  }, []);

  useEffect(() => {
    const nextQuery = search.trim();
    if (nextQuery === query) return;
    const timer = window.setTimeout(
      () => requestTasks({ query: nextQuery }),
      180,
    );
    return () => window.clearTimeout(timer);
  }, [query, requestTasks, search]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    const { query, status, priority } = filters;
    if (query) params.set('q', query);
    if (status) params.set('status', status);
    if (priority) params.set('priority', priority);
    request<TaskList>(`/api/tasks?${params}`, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setTaskLoad((current) =>
          current.filters === filters
            ? { ...current, list: data, loading: false }
            : current,
        );
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const unauthorized =
          error instanceof RequestError && error.status === 401;
        setTaskLoad((current) =>
          current.filters === filters
            ? {
                ...current,
                list: unauthorized ? null : current.list,
                loading: false,
                loadError: { message: errorMessage(error), unauthorized },
              }
            : current,
        );
      });
    return () => controller.abort();
  }, [filters]);

  function openEditor(event: MouseEvent<HTMLButtonElement>, task: Task | null) {
    if (mutating) return;
    lastTrigger.current = event.currentTarget;
    setDialogError('');
    setEditor({ task });
  }

  function confirmDelete(event: MouseEvent<HTMLButtonElement>, task: Task) {
    if (mutating) return;
    lastTrigger.current = event.currentTarget;
    setDialogError('');
    setDeleting(task);
  }

  function restoreFocus() {
    return lastTrigger.current?.isConnected
      ? lastTrigger.current
      : (addButton.current ?? false);
  }

  async function mutate(
    path: string,
    method: 'POST' | 'PATCH' | 'DELETE',
    message: string,
    input?: object,
    dialog = false,
  ) {
    if (mutating) return;
    setMutating(true);
    setActionError('');
    setConfirmation('');
    setDialogError('');
    try {
      await request(path, {
        method,
        ...(input && {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        }),
      });
      if (method === 'DELETE') lastTrigger.current = addButton.current;
      setEditor(null);
      setDeleting(null);
      setConfirmation(message);
      requestTasks();
    } catch (error) {
      if (error instanceof RequestError && error.status === 401) {
        setTaskLoad((current) => ({
          ...current,
          list: null,
          loadError: { message: error.message, unauthorized: true },
        }));
        setEditor(null);
        setDeleting(null);
        return;
      }
      if (dialog) setDialogError(errorMessage(error));
      else setActionError(errorMessage(error));
    } finally {
      setMutating(false);
    }
  }

  function saveTask(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;
    const form = new FormData(event.currentTarget);
    const title = form.get('title');
    if (typeof title !== 'string' || !title.trim()) {
      setDialogError('Enter a title for your task.');
      return;
    }

    const input = {
      title: title.trim(),
      description: form.get('description'),
      priority: form.get('priority'),
      status: form.get('status'),
    };
    if (editor.task) {
      void mutate(
        `/api/tasks/${encodeURIComponent(editor.task.id)}`,
        'PATCH',
        'Task updated.',
        input,
        true,
      );
    } else {
      void mutate('/api/tasks', 'POST', 'Task created.', input, true);
    }
  }

  const filtered = Boolean(query || status || priority);
  const taskPath = (task: Task) => `/api/tasks/${encodeURIComponent(task.id)}`;

  const taskList = (
    <main
      aria-labelledby="workspace-heading"
      className="workspace-task-view workspace-scroll workspace-width flex min-w-0 scroll-pb-6 flex-col gap-4 pt-5 pb-4 sm:gap-6 sm:pt-8 sm:pb-6"
    >
      <h1
        id="workspace-heading"
        className="text-3xl leading-tight font-semibold tracking-[-0.045em] sm:text-[2.5rem]"
      >
        My tasks
      </h1>

      <TaskSummary counts={list?.counts} />

      <section
        aria-labelledby="task-list-heading"
        className="workspace-panel flex min-w-0 grow shrink-0 basis-auto flex-col overflow-hidden rounded-2xl border bg-card shadow-xs"
      >
        <div className="workspace-list-toolbar grid gap-3 p-3.5 sm:p-5">
          <div className="workspace-list-heading flex min-h-7 flex-wrap items-center justify-between gap-2">
            <h2
              id="task-list-heading"
              className="text-lg font-semibold tracking-tight"
            >
              Task list
            </h2>
            {list && (
              <p className="text-sm text-muted-foreground" aria-live="polite">
                {loading
                  ? 'Updating…'
                  : `${list.tasks.length} ${list.tasks.length === 1 ? 'task' : 'tasks'}`}
              </p>
            )}
          </div>
          <div className="workspace-list-filters grid min-w-0 grid-cols-2 gap-2.5 md:flex">
            <div className="relative col-span-2 min-w-0 md:mr-auto md:max-w-[22rem] md:flex-1">
              <SearchIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                className="h-11 bg-card pl-9"
                aria-label="Search tasks by title"
                placeholder="Search by title"
                maxLength={TASK_TITLE_MAX_LENGTH}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <NativeSelect
              className="workspace-select min-w-0 w-full md:w-36 md:shrink-0"
              aria-label="Filter by status"
              value={status}
              onChange={(event) =>
                requestTasks({ status: event.target.value as TaskStatus | '' })
              }
            >
              <NativeSelectOption value="">All statuses</NativeSelectOption>
              {TASK_STATUSES.map((value) => (
                <NativeSelectOption key={value} value={value}>
                  {statusNames[value]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <NativeSelect
              className="workspace-select min-w-0 w-full md:w-36 md:shrink-0"
              aria-label="Filter by priority"
              value={priority}
              onChange={(event) =>
                requestTasks({
                  priority: event.target.value as TaskPriority | '',
                })
              }
            >
              <NativeSelectOption value="">All priorities</NativeSelectOption>
              {TASK_PRIORITIES.map((value) => (
                <NativeSelectOption key={value} value={value}>
                  {priorityNames[value]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        </div>

        <output className="sr-only">{confirmation}</output>
        {(loadError || actionError) && (
          <div
            role="alert"
            className="mx-3.5 mb-3.5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-rose-tint px-3 py-2.5 text-sm text-rose-ink sm:mx-5"
          >
            <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0" />
            <p className="min-w-0 flex-1">
              {loadError?.message ?? actionError}
            </p>
            {loadError?.unauthorized ? (
              <a
                href={signInPath}
                target="_top"
                className="font-semibold underline underline-offset-2"
              >
                Sign in
              </a>
            ) : (
              loadError && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => requestTasks()}
                >
                  Retry
                </Button>
              )
            )}
          </div>
        )}

        <div aria-busy={loading} className="flex flex-1 flex-col">
          {!list && loading && (
            <output className="workspace-empty-state grid min-h-56 flex-1 place-items-center border-t p-5 text-sm text-muted-foreground">
              Loading tasks…
            </output>
          )}
          {!!list?.tasks.length && (
            <>
              <div
                aria-hidden="true"
                className={cn(
                  'hidden gap-3 border-y bg-muted/65 px-5 py-2.5 text-sm font-medium text-muted-foreground lg:grid',
                  rowColumns,
                )}
              >
                <span>Task</span>
                <span>Status</span>
                <span>Priority</span>
                <span>Updated</span>
              </div>
              <ul className="divide-y border-t lg:border-t-0">
                {list.tasks.map((task) => (
                  <li
                    key={task.id}
                    className={cn(
                      'group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-2.5 px-3.5 py-3 sm:gap-3 sm:px-5 sm:py-3.5',
                      rowColumns,
                    )}
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <Checkbox
                        checked={task.status === 'completed'}
                        aria-label={`Mark ${task.title} as ${task.status === 'completed' ? 'pending' : 'completed'}`}
                        className="relative mt-0.5 size-5.5 rounded-[5px] border-muted-foreground/60 after:absolute after:-inset-2.5"
                        aria-disabled={mutating || undefined}
                        onCheckedChange={(checked) => {
                          const nextStatus = checked ? 'completed' : 'pending';
                          void mutate(
                            taskPath(task),
                            'PATCH',
                            checked
                              ? 'Task completed.'
                              : 'Task marked pending.',
                            { status: nextStatus },
                          );
                        }}
                      />
                      <div className="min-w-0">
                        <button
                          type="button"
                          className="block w-fit max-w-full rounded-sm text-left text-[0.9375rem] leading-snug font-semibold break-words hover:text-brand-ink focus-visible:outline-2 focus-visible:outline-offset-2 sm:text-base"
                          onClick={(event) => openEditor(event, task)}
                          aria-disabled={mutating || undefined}
                        >
                          {task.title}
                        </button>
                        {task.description && (
                          <p className="mt-0.5 line-clamp-2 text-sm break-words whitespace-pre-line text-muted-foreground">
                            {task.description}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="order-2 col-span-full flex flex-wrap items-center gap-2 pl-8.5 lg:contents">
                      <span
                        className={cn(
                          'inline-flex w-fit items-center gap-1.5 rounded-md px-2 py-1 text-sm leading-none font-medium whitespace-nowrap',
                          task.status === 'completed'
                            ? 'bg-success-tint text-success-ink'
                            : 'bg-muted text-muted-foreground',
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className="size-1.5 rounded-full bg-current"
                        />
                        {statusNames[task.status]}
                      </span>
                      <span
                        className={cn(
                          'inline-flex w-fit rounded-md px-2 py-1 text-sm leading-none font-medium',
                          priorityStyles[task.priority],
                        )}
                      >
                        {priorityNames[task.priority]}
                      </span>
                      <time
                        dateTime={task.updatedAt}
                        className="ml-auto whitespace-nowrap text-xs text-muted-foreground lg:ml-0 lg:text-sm"
                      >
                        {dateFormat.format(new Date(task.updatedAt))}
                      </time>
                    </div>
                    <div className="order-1 flex shrink-0 items-center justify-end gap-0.5 lg:order-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-11 text-muted-foreground"
                        aria-label={`Edit ${task.title}`}
                        title="Edit task"
                        aria-disabled={mutating || undefined}
                        onClick={(event) => openEditor(event, task)}
                      >
                        <PencilIcon aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-11 text-muted-foreground hover:text-destructive"
                        aria-label={`Delete ${task.title}`}
                        title="Delete task"
                        aria-disabled={mutating || undefined}
                        onClick={(event) => confirmDelete(event, task)}
                      >
                        <Trash2Icon aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}

          {list && !list.tasks.length && (
            <div className="workspace-empty-state flex min-h-56 flex-1 flex-col items-center justify-center gap-2 border-t px-5 py-8 text-center sm:min-h-64">
              <span className="mb-2 grid size-12 place-items-center rounded-xl bg-brand-tint text-brand-ink">
                {filtered ? (
                  <SearchIcon aria-hidden="true" className="size-5" />
                ) : (
                  <ClipboardListIcon aria-hidden="true" className="size-5" />
                )}
              </span>
              <h3 className="text-base font-semibold">
                {filtered ? 'No matching tasks' : 'No tasks yet'}
              </h3>
              <p className="text-sm text-muted-foreground">
                {filtered
                  ? 'Try a different search or clear your filters.'
                  : 'Add a task to start planning your work.'}
              </p>
              {filtered ? (
                <Button
                  type="button"
                  variant="outline"
                  className="mt-2 h-10 px-3"
                  onClick={() => {
                    setSearch('');
                    requestTasks({ query: '', status: '', priority: '' });
                  }}
                >
                  Clear filters
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="mt-2 h-10 px-3"
                  onClick={(event) => openEditor(event, null)}
                  aria-disabled={mutating || undefined}
                >
                  <PlusIcon aria-hidden="true" data-icon="inline-start" />{' '}
                  Create your first task
                </Button>
              )}
            </div>
          )}
        </div>
      </section>
    </main>
  );

  return (
    <>
      <WorkspaceUpdate version={version} blocked={dialogOpen || mutating} />
      {taskList}
      <footer className="workspace-footer workspace-width workspace-bottom flex justify-center border-t bg-card pt-3 sm:justify-end">
        <Button
          ref={addButton}
          type="button"
          className="workspace-create-button h-13 w-full max-w-72 rounded-full px-5 sm:h-12 sm:w-auto sm:max-w-none sm:rounded-lg"
          onClick={(event) => openEditor(event, null)}
          disabled={loadError?.unauthorized}
          aria-disabled={mutating || undefined}
        >
          <PlusIcon aria-hidden="true" data-icon="inline-start" /> New task
        </Button>
      </footer>
      <Dialog
        open={Boolean(editor)}
        onOpenChange={(open) => {
          if (!open && !mutating) setEditor(null);
        }}
      >
        <DialogContent
          className="workspace-dialog gap-5 p-5 sm:max-w-md"
          initialFocus={titleInput}
          finalFocus={restoreFocus}
          showCloseButton={!mutating}
        >
          <DialogHeader className="pr-7">
            <DialogTitle className="text-xl font-semibold tracking-tight">
              {editor?.task ? 'Edit task' : 'New task'}
            </DialogTitle>
            <DialogDescription>
              {editor?.task
                ? 'Update the details or status of this task.'
                : 'Add a title and choose a priority.'}
            </DialogDescription>
          </DialogHeader>
          <form
            key={editor?.task?.id ?? 'new'}
            onSubmit={saveTask}
            className="space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor="task-title">Title</Label>
              <Input
                ref={titleInput}
                id="task-title"
                name="title"
                className="h-11"
                required
                maxLength={TASK_TITLE_MAX_LENGTH}
                defaultValue={editor?.task?.title}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="task-description">
                Description{' '}
                <span className="font-normal text-muted-foreground">
                  optional
                </span>
              </Label>
              <Textarea
                id="task-description"
                name="description"
                className="min-h-22"
                rows={3}
                maxLength={TASK_DESCRIPTION_MAX_LENGTH}
                defaultValue={editor?.task?.description}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="task-priority">Priority</Label>
                <NativeSelect
                  id="task-priority"
                  name="priority"
                  className="workspace-select w-full"
                  defaultValue={editor?.task?.priority ?? 'medium'}
                >
                  {TASK_PRIORITIES.map((value) => (
                    <NativeSelectOption key={value} value={value}>
                      {priorityNames[value]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-2">
                <Label htmlFor="task-status">Status</Label>
                <NativeSelect
                  id="task-status"
                  name="status"
                  className="workspace-select w-full"
                  defaultValue={editor?.task?.status ?? 'pending'}
                >
                  {TASK_STATUSES.map((value) => (
                    <NativeSelectOption key={value} value={value}>
                      {statusNames[value]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
            </div>
            {dialogError && (
              <p
                role="alert"
                className="rounded-lg bg-rose-tint px-3 py-2 text-sm text-rose-ink"
              >
                {dialogError}
              </p>
            )}
            <DialogFooter className="-mx-5 -mb-5 px-5">
              <DialogClose
                render={
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 px-4"
                    disabled={mutating}
                  />
                }
              >
                Cancel
              </DialogClose>
              <Button type="submit" className="h-11 px-4" disabled={mutating}>
                {mutating
                  ? 'Saving…'
                  : editor?.task
                    ? 'Save changes'
                    : 'Create task'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open && !mutating) setDeleting(null);
        }}
      >
        <AlertDialogContent
          finalFocus={restoreFocus}
          className="workspace-dialog p-5"
        >
          <AlertDialogHeader>
            <AlertDialogTitle className="text-xl font-semibold tracking-tight">
              Delete task?
            </AlertDialogTitle>
            <AlertDialogDescription className="break-words">
              “{deleting?.title}” will be permanently deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {dialogError && (
            <p
              role="alert"
              className="rounded-lg bg-rose-tint px-3 py-2 text-sm text-rose-ink"
            >
              {dialogError}
            </p>
          )}
          <AlertDialogFooter className="-mx-5 -mb-5 px-5">
            <AlertDialogCancel className="h-11 px-4" disabled={mutating}>
              Cancel
            </AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              className="h-11 px-4"
              disabled={mutating}
              onClick={() => {
                if (deleting)
                  void mutate(
                    taskPath(deleting),
                    'DELETE',
                    'Task deleted.',
                    undefined,
                    true,
                  );
              }}
            >
              {mutating ? 'Deleting…' : 'Delete task'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
