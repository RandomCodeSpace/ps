'use client';

import { XIcon } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import { GAP_ANSWER_MAX } from '@/lib/gap';
import type { Link, Question } from '@/lib/sounding';
import type { Category, Thought, ThoughtKind } from '@/lib/thoughts';
import { kindMeta, pickable } from './kinds';
import { NewCategory } from './new-category';
import { swipe } from './swipe';

export type DueChoice = 'done' | 'tomorrow' | 'drop';

type SoundingProps = {
  // Snapshot taken when Sounding opened, so answering does not reshuffle it.
  questions: Question[];
  stale: Question[];
  categories: Category[];
  onCreateCategory: (label: string) => Promise<Category | string>;
  onKind: (thought: Thought, kind: ThoughtKind) => void;
  onDue: (thought: Thought, choice: DueChoice) => void;
  onLink: (link: Link, accept: boolean) => void;
  onGap: (thought: Thought, question: string, answer: string) => void;
  onLater: (key: string) => void;
  onReset: (key: string) => void;
  onClose: () => void;
};

const dueLabel = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const pad = (n: number) => String(n).padStart(2, '0');

// Altimeter: the arc fills as questions are answered.
function Gauge({ done, total }: { done: number; total: number }) {
  const r = 92;
  const circumference = 2 * Math.PI * r;
  const sweep = (circumference * 240) / 360;
  const filled = sweep * (total === 0 ? 1 : done / total);
  return (
    <svg className="sounding-gauge" viewBox="0 0 220 190" aria-hidden>
      <defs>
        <linearGradient id="sounding-arc" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#8F9BEB" />
          <stop offset=".5" stopColor="#DBACE2" />
          <stop offset="1" stopColor="#FED8C2" />
        </linearGradient>
      </defs>
      {Array.from({ length: 13 }, (_, i) => {
        const angle = ((150 + i * 20) * Math.PI) / 180;
        const x1 = 110 + Math.cos(angle) * 104;
        const y1 = 110 + Math.sin(angle) * 104;
        const x2 = 110 + Math.cos(angle) * (i % 3 === 0 ? 112 : 108);
        const y2 = 110 + Math.sin(angle) * (i % 3 === 0 ? 112 : 108);
        return (
          <line
            key={i}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="rgb(255 255 255 / 0.25)"
            strokeWidth="1.5"
          />
        );
      })}
      <circle
        cx="110"
        cy="110"
        r={r}
        fill="none"
        stroke="rgb(255 255 255 / 0.08)"
        strokeWidth="10"
        strokeLinecap="round"
        strokeDasharray={`${sweep} ${circumference}`}
        transform="rotate(150 110 110)"
      />
      <circle
        className="sounding-arc"
        cx="110"
        cy="110"
        r={r}
        fill="none"
        stroke="url(#sounding-arc)"
        strokeWidth="10"
        strokeLinecap="round"
        strokeDasharray={`${filled} ${circumference}`}
        transform="rotate(150 110 110)"
      />
    </svg>
  );
}

function Prompt({ question }: { question: Question }) {
  if (question.type === 'link') {
    return (
      <>
        <h2>
          Are these about <span>the same thing?</span>
        </h2>
        <p className="sounding-note">{question.a.body}</p>
        <p className="sounding-tether aloft-mono">
          {Math.round(question.link.confidence * 100)}% likely
        </p>
        <p className="sounding-note">{question.b.body}</p>
      </>
    );
  }
  if (question.type === 'due') {
    return (
      <>
        <h2>
          Did this <span>happen?</span>
        </h2>
        <p className="sounding-note">
          {question.thought.body}
          {question.thought.dueAt && (
            <small className="aloft-mono">
              Due {dueLabel.format(new Date(question.thought.dueAt))}
            </small>
          )}
        </p>
      </>
    );
  }
  if (question.type === 'gap') {
    return (
      <>
        <h2>
          What’s <span>missing here?</span>
        </h2>
        <p className="sounding-note">{question.thought.body}</p>
        <p className="sounding-ask">{question.question}</p>
      </>
    );
  }
  return (
    <>
      <h2>
        What kind of thought <span>is this?</span>
      </h2>
      <p className="sounding-note">{question.thought.body}</p>
    </>
  );
}

// A short typed answer that is added to the note the question is about.
function GapAnswer({
  label,
  onAnswer,
}: {
  label: string;
  onAnswer: (answer: string) => void;
}) {
  const [answer, setAnswer] = useState('');
  return (
    <form
      className="sounding-gap"
      onSubmit={(event) => {
        event.preventDefault();
        if (answer.trim()) onAnswer(answer);
      }}
    >
      <input
        value={answer}
        maxLength={GAP_ANSWER_MAX}
        placeholder="Type a short answer"
        aria-label={label}
        enterKeyHint="done"
        onChange={(event) => setAnswer(event.target.value)}
      />
      <button
        type="submit"
        className="sounding-primary"
        disabled={!answer.trim()}
      >
        Add to note
      </button>
    </form>
  );
}

export function Sounding({
  questions,
  stale,
  categories,
  onCreateCategory,
  onKind,
  onDue,
  onLink,
  onGap,
  onLater,
  onReset,
  onClose,
}: SoundingProps) {
  const [step, setStep] = useState(0);
  const total = questions.length;
  const question = questions[step];
  const next = () => setStep((s) => s + 1);

  return (
    <dialog open className="sounding" aria-label="Sounding">
      <div className="sounding-ambient" />
      <header
        className="sounding-top"
        {...swipe({ onSwipe: (to) => to === 'down' && onClose() })}
      >
        <span className="aloft-mono">Sounding</span>
        <button
          type="button"
          className="sounding-close"
          onClick={onClose}
          aria-label="Close Sounding"
        >
          <XIcon size={18} strokeWidth={1.75} />
        </button>
      </header>

      <div className="sounding-dial">
        <Gauge done={Math.min(step, total)} total={total} />
        <div className="sounding-readout">
          <b>
            {pad(Math.min(step, total))}
            <em>/{pad(total)}</em>
          </b>
          <span className="aloft-mono">
            {question ? `${total - step} to go` : 'All sorted'}
          </span>
        </div>
      </div>

      {question ? (
        <section key={question.key} className="sounding-card aloft-enter">
          <Prompt question={question} />
          <div className="sounding-choices">
            {question.type === 'link' && (
              <>
                <button
                  type="button"
                  className="sounding-primary"
                  onClick={() => {
                    onLink(question.link, true);
                    next();
                  }}
                >
                  Link them
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onLink(question.link, false);
                    next();
                  }}
                >
                  Not related
                </button>
              </>
            )}
            {question.type === 'gap' && (
              <GapAnswer
                label={question.question}
                onAnswer={(answer) => {
                  onGap(question.thought, question.question, answer);
                  next();
                }}
              />
            )}
            {question.type === 'due' &&
              (
                [
                  ['done', 'Done'],
                  ['tomorrow', 'Tomorrow'],
                  ['drop', 'Drop the reminder'],
                ] as const
              ).map(([choice, label], index) => (
                <button
                  key={choice}
                  type="button"
                  className={index === 0 ? 'sounding-primary' : undefined}
                  onClick={() => {
                    onDue(question.thought, choice);
                    next();
                  }}
                >
                  {label}
                </button>
              ))}
            {question.type === 'kind' &&
              pickable(categories).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  style={
                    { '--k': kindMeta(kind, categories).color } as CSSProperties
                  }
                  onClick={() => {
                    onKind(question.thought, kind);
                    next();
                  }}
                >
                  <i />
                  {kindMeta(kind, categories).label}
                </button>
              ))}
            {question.type === 'kind' && (
              <NewCategory
                onCreate={async (label) => {
                  const result = await onCreateCategory(label);
                  if (typeof result === 'string') return result;
                  onKind(question.thought, result.slug);
                  next();
                  return null;
                }}
              />
            )}
          </div>
          <div className="sounding-later aloft-mono">
            <button
              type="button"
              onClick={() => {
                onLater(question.key);
                next();
              }}
            >
              Later
            </button>
            <span>Moves it to tomorrow · 3 times and it is set aside</span>
          </div>
        </section>
      ) : (
        <section className="sounding-card aloft-enter">
          <h2>
            {total === 0 ? 'Nothing to sort.' : 'All sorted.'}{' '}
            <span>See you tomorrow.</span>
          </h2>
          {stale.length > 0 && (
            <details className="sounding-stale">
              <summary className="aloft-mono">{stale.length} set aside</summary>
              <ul>
                {stale.map((q) => (
                  <li key={q.key}>
                    <p>
                      {q.type === 'link'
                        ? `${q.a.body} ↔ ${q.b.body}`
                        : q.thought.body}
                    </p>
                    <button type="button" onClick={() => onReset(q.key)}>
                      Ask again
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="sounding-choices">
            <button
              type="button"
              className="sounding-primary"
              onClick={onClose}
            >
              Back to Today
            </button>
          </div>
        </section>
      )}
    </dialog>
  );
}
