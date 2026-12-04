'use client';

import {
  GitMergeIcon,
  LockIcon,
  PencilIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import {
  type CSSProperties,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { mergeTargetsFor } from '@/lib/categories';
import {
  CATEGORY_LABEL_MAX,
  THOUGHT_KINDS,
  type Category,
  type ThoughtKind,
} from '@/lib/thoughts';
import { kindMeta } from './kinds';
import { NewCategory } from './new-category';
import { swipe } from './swipe';
import type { LocalThought, SyncStatus } from './thought-store';

type RowAction = {
  slug: string;
  mode: 'rename' | 'merge' | 'delete';
};

type CategoriesSheetProps = {
  categories: Category[];
  thoughts: LocalThought[];
  onCategoriesChange: (categories: Category[]) => void;
  onCategoryRemoved: (slug: string, into: ThoughtKind) => void;
  onCreateCategory: (label: string) => Promise<Category | string>;
  onSync: () => Promise<SyncStatus>;
  onClose: () => void;
};

type CategoriesApiPayload = {
  categories?: Category[];
  error?: { message?: string };
};

const BUILTIN_ORDER = [
  ...THOUGHT_KINDS.filter((k) => k !== 'inbox'),
  'inbox',
] as const;

function thoughtCountLabel(count: number): string {
  return count === 1 ? '1 thought' : `${count} thoughts`;
}

export function CategoriesSheet({
  categories,
  thoughts,
  onCategoriesChange,
  onCategoryRemoved,
  onCreateCategory,
  onSync,
  onClose,
}: CategoriesSheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const [action, setAction] = useState<RowAction | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [mergeInto, setMergeInto] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();

    const handleCancel = (event: Event) => {
      event.preventDefault();
      if (!busyRef.current) onClose();
    };
    const handleBackdropClick = (event: MouseEvent) => {
      if (event.target === dialog && !busyRef.current) onClose();
    };
    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('click', handleBackdropClick);
    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('click', handleBackdropClick);
      if (dialog.open) dialog.close();
    };
  }, [onClose]);

  // Refresh the category list whenever the sheet opens so it reflects any
  // categories added by Clef or another device.
  useEffect(() => {
    let active = true;
    void fetch('/api/categories', { redirect: 'error' })
      .then(async (response) => {
        if (!response.ok || !active) return;
        const data = (await response
          .json()
          .catch(() => null)) as CategoriesApiPayload | null;
        if (active && Array.isArray(data?.categories)) {
          onCategoriesChange(data.categories);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [onCategoriesChange]);

  useEffect(() => {
    if (action?.mode === 'rename') {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [action]);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of thoughts) {
      if (t.deleted) continue;
      map.set(t.kind, (map.get(t.kind) ?? 0) + 1);
    }
    return map;
  }, [thoughts]);

  function openAction(next: RowAction, currentLabel?: string) {
    setError(null);
    setAction(next);
    if (next.mode === 'rename') setRenameValue(currentLabel ?? '');
    if (next.mode === 'merge') setMergeInto('');
  }

  function cancelAction() {
    if (busy) return;
    setAction(null);
    setError(null);
  }

  async function submitRename(slug: string) {
    if (busy) return;
    const clean = renameValue.trim();
    if (!clean) {
      setError(`Use 1 to ${CATEGORY_LABEL_MAX} characters.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/categories', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        body: JSON.stringify({ slug, label: clean }),
      });
      const data = (await response
        .json()
        .catch(() => null)) as CategoriesApiPayload | null;
      if (!response.ok || !Array.isArray(data?.categories)) {
        setError(data?.error?.message ?? 'Could not rename that category.');
        return;
      }
      onCategoriesChange(data.categories);
      setAction(null);
      await onSync();
    } catch {
      setError('Renaming a category needs a connection.');
    } finally {
      setBusy(false);
    }
  }

  async function submitRemove(slug: string, into?: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      // Flush local edits on this device before the server moves thoughts.
      const preSync = await onSync();
      if (preSync !== 'synced') {
        setError(
          into
            ? 'Merging categories needs a connection.'
            : 'Deleting a category needs a connection.',
        );
        return;
      }
      const response = await fetch('/api/categories', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        body: JSON.stringify(into ? { slug, into } : { slug }),
      });
      const data = (await response
        .json()
        .catch(() => null)) as CategoriesApiPayload | null;
      if (!response.ok || !Array.isArray(data?.categories)) {
        setError(
          data?.error?.message ??
            (into
              ? 'Could not merge that category.'
              : 'Could not delete that category.'),
        );
        return;
      }
      const target = into ?? 'inbox';
      onCategoriesChange(data.categories);
      onCategoryRemoved(slug, target);
      setAction(null);
      await onSync();
    } catch {
      setError(
        into
          ? 'Merging categories needs a connection.'
          : 'Deleting a category needs a connection.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="aloft-sheet"
      aria-labelledby="aloft-categories-title"
    >
      <div className="aloft-sheet-panel">
        <header
          className="aloft-sheet-head"
          {...swipe({ onSwipe: (to) => to === 'down' && !busy && onClose() })}
        >
          <div>
            <h2 id="aloft-categories-title">Categories</h2>
            <span className="aloft-mono aloft-muted">
              {categories.length} custom
            </span>
          </div>
          <button
            type="button"
            className="aloft-sheet-close"
            onClick={onClose}
            disabled={busy}
            aria-label="Close categories"
          >
            <XIcon size={16} strokeWidth={1.75} />
          </button>
        </header>

        <div className="aloft-sheet-body">
          <section aria-label="Custom categories">
            <div className="aloft-sheet-sec">
              <h3 className="aloft-mono aloft-muted">Custom</h3>
              <NewCategory
                onCreate={async (label) => {
                  const result = await onCreateCategory(label);
                  return typeof result === 'string' ? result : null;
                }}
              />
            </div>

            {categories.length === 0 ? (
              <p className="aloft-sheet-empty">
                No custom categories yet. Add one here, in the composer, or let
                Clef create them as it sorts.
              </p>
            ) : (
              <ul className="aloft-cat-list">
                {categories.map((cat) => {
                  const count = counts.get(cat.slug) ?? 0;
                  const meta = kindMeta(cat.slug, categories);
                  const isActive = action?.slug === cat.slug;
                  const mode = isActive ? action.mode : null;
                  const targets =
                    mode === 'merge'
                      ? mergeTargetsFor(cat.slug, categories)
                      : null;
                  const targetLabel = mergeInto
                    ? kindMeta(mergeInto, categories).label
                    : null;

                  return (
                    <li
                      key={cat.slug}
                      className="aloft-cat-row"
                      style={{ '--k': meta.color } as CSSProperties}
                    >
                      <div className="aloft-cat-main">
                        <span className="aloft-cat-name">
                          <i aria-hidden />
                          <b>{cat.label}</b>
                        </span>
                        <span
                          className="aloft-cat-count aloft-mono aloft-muted"
                          aria-label={thoughtCountLabel(count)}
                        >
                          {count}
                        </span>
                        <div className="aloft-cat-actions">
                          <button
                            type="button"
                            className="aloft-cat-btn"
                            aria-label={`Rename ${cat.label}`}
                            aria-expanded={mode === 'rename'}
                            disabled={busy}
                            onClick={() =>
                              mode === 'rename'
                                ? cancelAction()
                                : openAction(
                                    { slug: cat.slug, mode: 'rename' },
                                    cat.label,
                                  )
                            }
                          >
                            <PencilIcon size={14} strokeWidth={1.75} />
                          </button>
                          <button
                            type="button"
                            className="aloft-cat-btn"
                            aria-label={`Merge ${cat.label}`}
                            aria-expanded={mode === 'merge'}
                            disabled={busy}
                            onClick={() =>
                              mode === 'merge'
                                ? cancelAction()
                                : openAction({ slug: cat.slug, mode: 'merge' })
                            }
                          >
                            <GitMergeIcon size={14} strokeWidth={1.75} />
                          </button>
                          <button
                            type="button"
                            className="aloft-cat-btn aloft-cat-btn-danger"
                            aria-label={`Delete ${cat.label}`}
                            aria-expanded={mode === 'delete'}
                            disabled={busy}
                            onClick={() =>
                              mode === 'delete'
                                ? cancelAction()
                                : openAction({ slug: cat.slug, mode: 'delete' })
                            }
                          >
                            <Trash2Icon size={14} strokeWidth={1.75} />
                          </button>
                        </div>
                      </div>

                      {mode === 'rename' && (
                        <div className="aloft-cat-panel">
                          <div className="aloft-cat-inline">
                            <input
                              ref={renameInputRef}
                              type="text"
                              value={renameValue}
                              maxLength={CATEGORY_LABEL_MAX}
                              aria-label={`New name for ${cat.label}`}
                              disabled={busy}
                              onChange={(event) =>
                                setRenameValue(event.target.value)
                              }
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault();
                                  void submitRename(cat.slug);
                                }
                                if (event.key === 'Escape') {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  cancelAction();
                                }
                              }}
                            />
                            <button
                              type="button"
                              className="aloft-cat-pill aloft-cat-pill-primary"
                              disabled={busy || !renameValue.trim()}
                              onClick={() => void submitRename(cat.slug)}
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              className="aloft-cat-pill"
                              disabled={busy}
                              onClick={cancelAction}
                            >
                              Cancel
                            </button>
                          </div>
                          {error && (
                            <p className="aloft-cat-error" role="alert">
                              {error}
                            </p>
                          )}
                        </div>
                      )}

                      {mode === 'merge' && targets && (
                        <div className="aloft-cat-panel">
                          <div className="aloft-cat-inline">
                            <select
                              aria-label={`Merge ${cat.label} into`}
                              value={mergeInto}
                              disabled={busy}
                              onChange={(event) =>
                                setMergeInto(event.target.value)
                              }
                            >
                              <option value="">Merge into…</option>
                              {targets.custom.length > 0 && (
                                <optgroup label="Custom">
                                  {targets.custom.map((target) => (
                                    <option
                                      key={target.slug}
                                      value={target.slug}
                                    >
                                      {target.label}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                              <optgroup label="Built-in">
                                {targets.builtin.map((target) => (
                                  <option key={target} value={target}>
                                    {kindMeta(target, categories).label}
                                  </option>
                                ))}
                              </optgroup>
                            </select>
                            <button
                              type="button"
                              className="aloft-cat-pill aloft-cat-pill-primary"
                              disabled={busy || !mergeInto}
                              onClick={() =>
                                void submitRemove(cat.slug, mergeInto)
                              }
                            >
                              Merge
                            </button>
                            <button
                              type="button"
                              className="aloft-cat-pill"
                              disabled={busy}
                              onClick={cancelAction}
                            >
                              Cancel
                            </button>
                          </div>
                          <p className="aloft-cat-hint">
                            {targetLabel
                              ? count > 0
                                ? `Moves ${thoughtCountLabel(count)} into ${targetLabel} and deletes ${cat.label}.`
                                : `Deletes ${cat.label} (no thoughts to move).`
                              : 'Choose a category to move thoughts into.'}
                          </p>
                          {error && (
                            <p className="aloft-cat-error" role="alert">
                              {error}
                            </p>
                          )}
                        </div>
                      )}

                      {mode === 'delete' && (
                        <div className="aloft-cat-panel">
                          <p className="aloft-cat-hint">
                            {count > 0
                              ? `Move ${thoughtCountLabel(count)} to Unsorted and delete ${cat.label}?`
                              : `Delete ${cat.label}?`}
                          </p>
                          <div className="aloft-cat-inline">
                            <button
                              type="button"
                              className="aloft-cat-pill aloft-cat-pill-danger"
                              disabled={busy}
                              onClick={() => void submitRemove(cat.slug)}
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              className="aloft-cat-pill"
                              disabled={busy}
                              onClick={cancelAction}
                            >
                              Cancel
                            </button>
                          </div>
                          {error && (
                            <p className="aloft-cat-error" role="alert">
                              {error}
                            </p>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-label="Built-in categories">
            <h3 className="aloft-mono aloft-muted aloft-sheet-subhead">
              Built-in
            </h3>
            <ul className="aloft-cat-builtins">
              {BUILTIN_ORDER.map((k) => {
                const meta = kindMeta(k, categories);
                const count = counts.get(k) ?? 0;
                return (
                  <li key={k} style={{ '--k': meta.color } as CSSProperties}>
                    <i aria-hidden />
                    <span>
                      {k === 'finance' && (
                        <LockIcon size={11} strokeWidth={1.75} />
                      )}
                      {meta.label}
                    </span>
                    <small className="aloft-mono">{count}</small>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </div>
    </dialog>
  );
}
