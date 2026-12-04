'use client';

import {
  ArrowUpIcon,
  MessageCircleQuestionMarkIcon,
  XIcon,
} from 'lucide-react';
import { type SubmitEvent, useState } from 'react';
import { type AskResult, type Citation, QUESTION_MAX } from '@/lib/ask';
import { hostOf } from './sources';
import { swipe } from './swipe';

type State =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'error'; message: string }
  | { kind: 'done'; result: AskResult };

function Reference({ cite, active }: { cite: Citation; active: boolean }) {
  return (
    <li id={`ask-cite-${cite.n}`} className="ask-cite" data-active={active}>
      <span className="ask-n aloft-mono">{cite.n}</span>
      <div>
        <small className="aloft-mono">
          {cite.type === 'source' ? 'Saved page' : 'Your note'}
        </small>
        {cite.type === 'source' && cite.url ? (
          <a href={cite.url} target="_blank" rel="noopener noreferrer">
            {cite.title ?? hostOf(cite.url)}
          </a>
        ) : null}
        <p>{cite.text}</p>
      </div>
    </li>
  );
}

function AskSheet({ onClose }: { onClose: () => void }) {
  const [question, setQuestion] = useState('');
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [active, setActive] = useState<number | null>(null);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const asked = question.trim();
    if (!asked || state.kind === 'busy') return;
    setState({ kind: 'busy' });
    setActive(null);
    try {
      const response = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        body: JSON.stringify({ question: asked }),
      });
      const data = (await response.json().catch(() => null)) as
        | (AskResult & { error?: { message?: string } })
        | null;
      if (!response.ok || !data)
        return setState({
          kind: 'error',
          message:
            data?.error?.message ?? 'The question could not be answered.',
        });
      setState({ kind: 'done', result: data });
    } catch {
      setState({ kind: 'error', message: 'Ask needs a connection.' });
    }
  }

  function show(n: number) {
    setActive(n);
    document
      .getElementById(`ask-cite-${n}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  const result = state.kind === 'done' ? state.result : null;

  return (
    <dialog open className="sounding ask" aria-label="Ask your notes">
      <div className="sounding-ambient" />
      <header
        className="sounding-top"
        {...swipe({ onSwipe: (to) => to === 'down' && onClose() })}
      >
        <span className="aloft-mono">Ask</span>
        <button
          type="button"
          className="sounding-close"
          onClick={onClose}
          aria-label="Close Ask"
        >
          <XIcon size={18} strokeWidth={1.75} />
        </button>
      </header>

      <form className="ask-form" onSubmit={submit}>
        <input
          type="search"
          enterKeyHint="search"
          value={question}
          maxLength={QUESTION_MAX}
          placeholder="Ask your notes"
          aria-label="Question"
          onChange={(event) => setQuestion(event.target.value)}
        />
        <button
          type="submit"
          className="aloft-send aloft-orb"
          disabled={!question.trim() || state.kind === 'busy'}
          aria-label="Ask"
        >
          <ArrowUpIcon size={18} strokeWidth={2} />
        </button>
      </form>
      <p className="ask-hint aloft-mono">
        Answers come only from your notes and saved pages · never the Vault
      </p>

      <div aria-live="polite">
        {state.kind === 'busy' && (
          <p className="ask-status aloft-mono">Searching your notes…</p>
        )}
        {state.kind === 'error' && (
          <p className="sounding-note" role="alert">
            {state.message}
          </p>
        )}
        {result && !result.answer && (
          <p className="sounding-note">{result.message}</p>
        )}
        {result?.answer && (
          <section className="ask-answer aloft-enter" aria-label="Answer">
            <p className="sounding-note">
              {result.answer.split(/(\[\d+\])/).map((part, i) => {
                const n = /^\[(\d+)\]$/.exec(part)?.[1];
                if (!n || !result.citations.some((c) => c.n === Number(n)))
                  return part;
                return (
                  <button
                    key={i}
                    type="button"
                    className="ask-ref"
                    aria-label={`Show reference ${n}`}
                    onClick={() => show(Number(n))}
                  >
                    {n}
                  </button>
                );
              })}
            </p>
            <ol className="ask-cites">
              {result.citations.map((cite) => (
                <Reference
                  key={cite.n}
                  cite={cite}
                  active={active === cite.n}
                />
              ))}
            </ol>
          </section>
        )}
      </div>
    </dialog>
  );
}

// Header entry for Ask; owns the sheet's open state.
export function Ask() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="aloft-icon aloft-glass"
        aria-label="Ask your notes"
        onClick={() => setOpen(true)}
      >
        <MessageCircleQuestionMarkIcon size={16} strokeWidth={1.75} />
      </button>
      {open && <AskSheet onClose={() => setOpen(false)} />}
    </>
  );
}
