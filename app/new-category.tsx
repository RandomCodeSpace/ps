'use client';

import { PlusIcon, XIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { CATEGORY_LABEL_MAX } from '@/lib/thoughts';

// "+ New" chip that expands into a name field. onCreate resolves to an
// error message, or null once the category exists.
export function NewCategory({
  onCreate,
}: {
  onCreate: (label: string) => Promise<string | null>;
}) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  function close() {
    setOpen(false);
    setLabel('');
    setError(null);
  }

  async function submit() {
    if (!label.trim() || busy) return;
    setBusy(true);
    const problem = await onCreate(label.trim());
    setBusy(false);
    if (problem) setError(problem);
    else close();
  }

  if (!open)
    return (
      <button type="button" className="aloft-new" onClick={() => setOpen(true)}>
        <PlusIcon size={13} strokeWidth={2} />
        New
      </button>
    );

  return (
    <span className="aloft-new-form">
      <input
        ref={input}
        value={label}
        maxLength={CATEGORY_LABEL_MAX}
        placeholder="New category"
        aria-label="New category name"
        onChange={(event) => setLabel(event.target.value)}
        onKeyDown={(event) => {
          // Enter must not submit the surrounding thought form.
          if (event.key === 'Enter') {
            event.preventDefault();
            void submit();
          }
          if (event.key === 'Escape') close();
        }}
      />
      <button type="button" disabled={!label.trim() || busy} onClick={submit}>
        Add
      </button>
      <button type="button" aria-label="Cancel new category" onClick={close}>
        <XIcon size={13} strokeWidth={2} />
      </button>
      {error && <small role="alert">{error}</small>}
    </span>
  );
}
