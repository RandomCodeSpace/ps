'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronLeftIcon, LockIcon, XIcon } from 'lucide-react';
import {
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type Bounds,
  buildMap,
  fitView,
  layoutFocus,
  layoutMap,
  linkCurve,
  type MapBranch,
  type MapLink,
  type MapModel,
  type Point,
  type View,
  zoomAt,
} from '@/lib/mind-map';
import type { Category, Thought } from '@/lib/thoughts';
import { kindMeta } from './kinds';
import { swipe } from './swipe';
import { loadThoughts } from './thought-store';

const CORAL = '#FCA3A4';
const VAULT = 'vault';
const dayLabel = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const percent = (confidence: number) => `${Math.round(confidence * 100)}%`;

function clip(body: string, max = 22): string {
  const line = body.trim().replace(/\s+/g, ' ');
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

// shortcut: widths are estimated from the character count, so wide scripts
// (CJK) can overflow a pill; measure the text once that matters.
function pillWidth(label: string, big: boolean, count?: string, lock = false) {
  return (
    label.length * (big ? 12.5 : 10.5) * 0.56 +
    (big ? 30 : 24) +
    (count ? count.length * 6.2 + 14 : 0) +
    (lock ? 10 : 0)
  );
}

function Pill({
  cx,
  y,
  label,
  color,
  node,
  big = false,
  count,
  lock = false,
  ring = false,
}: {
  cx: number;
  y: number;
  label: string;
  color: string;
  node?: string;
  big?: boolean;
  count?: string;
  lock?: boolean;
  ring?: boolean;
}) {
  const w = pillWidth(label, big, count, lock);
  const h = big ? 28 : 22;
  const x0 = cx - w / 2;
  const dot = x0 + (big ? 12 : 10);
  return (
    <g data-node={node} opacity={lock ? 0.6 : undefined}>
      <rect
        className="mindmap-shadow"
        x={x0}
        y={y - h / 2 + 3}
        width={w}
        height={h}
        rx={h / 2}
      />
      <rect
        className="mindmap-pill"
        x={x0}
        y={y - h / 2}
        width={w}
        height={h}
        rx={h / 2}
      />
      {lock ? (
        <path
          d={`M${dot - 3} ${y - 1}h7v5.5h-7zM${dot - 1.6} ${y - 1}v-2a1.9 1.9 0 0 1 3.8 0v2`}
          fill="none"
          stroke={color}
          strokeWidth={1.3}
        />
      ) : (
        <circle cx={dot} cy={y} r={big ? 3.5 : 3} fill={color} />
      )}
      <text
        className={big ? 'mindmap-label mindmap-label-big' : 'mindmap-label'}
        x={dot + (big ? 9 : 8) + (lock ? 2 : 0)}
        y={y + (big ? 4.5 : 3.8)}
      >
        {label}
      </text>
      {count && (
        <text
          className="mindmap-count"
          x={x0 + w - (big ? 10 : 8)}
          y={y + 3.2}
          textAnchor="end"
        >
          {count}
        </text>
      )}
      {ring && (
        <circle
          className="mindmap-flag"
          cx={x0 + w - 1}
          cy={y - h / 2 + 1}
          r={4.5}
        />
      )}
    </g>
  );
}

// The small mono tag on a link: its confidence, or where it leads.
function Tag({
  x,
  y,
  label,
  color,
  node,
}: Point & { label: string; color: string; node?: string }) {
  const w = label.length * 6.1 + 12;
  return (
    <g data-node={node}>
      <rect
        className="mindmap-tag"
        x={x}
        y={y - 9}
        width={w}
        height={18}
        rx={9}
        stroke={color}
      />
      <text className="mindmap-count mindmap-tag-text" x={x + 6} y={y + 3.3}>
        {label}
      </text>
    </g>
  );
}

function LinkLine({
  d,
  color,
  proposed,
}: {
  d: string;
  color: string;
  proposed: boolean;
}) {
  return (
    <path
      d={d}
      fill="none"
      stroke={color}
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeDasharray={proposed ? '3 4' : undefined}
      opacity={proposed ? 1 : 0.8}
    />
  );
}

type Scene = { bounds: Bounds; content: ReactNode };
type Meta = (kind: string) => { label: string; color: string };

function overviewScene(model: MapModel, meta: Meta): Scene {
  const layout = layoutMap(model.branches);
  const at = new Map<string, { at: Point; color: string }>();
  for (const branch of layout.branches)
    for (const leaf of branch.leaves)
      at.set(leaf.id, { at: leaf.at, color: meta(branch.kind).color });

  return {
    bounds: layout.bounds,
    content: (
      <>
        <defs>
          <radialGradient id="mm-orb" cx=".34" cy=".28" r=".8">
            <stop offset="0" stopColor="#fff" />
            <stop offset=".12" stopColor="#D9D3F6" />
            <stop offset=".4" stopColor="#8F9BEB" />
            <stop offset=".78" stopColor="#1F3E86" />
            <stop offset="1" stopColor="#031A51" />
          </radialGradient>
          <radialGradient id="mm-halo">
            <stop offset="0" stopColor="#8F9BEB" stopOpacity=".35" />
            <stop offset="1" stopColor="#8F9BEB" stopOpacity="0" />
          </radialGradient>
          {layout.branches.map((b, i) => (
            <linearGradient
              key={b.kind}
              id={`mm-g${i}`}
              gradientUnits="userSpaceOnUse"
              x1={0}
              y1={0}
              x2={b.at.x * 1.6}
              y2={b.at.y * 1.6}
            >
              <stop offset="0" stopColor={meta(b.kind).color} />
              <stop
                offset="1"
                stopColor={meta(b.kind).color}
                stopOpacity=".5"
              />
            </linearGradient>
          ))}
        </defs>
        {layout.branches.map((b, i) => (
          <path
            key={b.kind}
            d={b.limb + b.twigs}
            fill={`url(#mm-g${i})`}
            opacity={model.branches[i]?.locked ? 0.55 : undefined}
          />
        ))}
        {model.links.map((l) => {
          const a = at.get(l.aId);
          const b = at.get(l.bId);
          if (!a || !b) return null;
          const curve = linkCurve(a.at, b.at);
          const proposed = l.status === 'proposed';
          return (
            <g key={l.id}>
              <LinkLine d={curve.d} color={a.color} proposed={proposed} />
              {proposed && (
                <Tag
                  x={curve.mid.x - 18}
                  y={curve.mid.y}
                  label={`${percent(l.confidence)} ?`}
                  color={a.color}
                />
              )}
            </g>
          );
        })}
        {layout.branches.flatMap((b) =>
          b.leaves.map((leaf) => (
            <g key={leaf.id} data-node={`leaf:${leaf.id}`}>
              {/* Finger-sized hit area around a small dot. */}
              <circle cx={leaf.at.x} cy={leaf.at.y} r={13} fill="transparent" />
              <circle
                cx={leaf.at.x}
                cy={leaf.at.y}
                r={3.2}
                fill={meta(b.kind).color}
              />
              {model.open.has(leaf.id) && (
                <circle
                  cx={leaf.at.x}
                  cy={leaf.at.y}
                  r={6.5}
                  fill="none"
                  stroke={CORAL}
                  strokeWidth={1.6}
                />
              )}
            </g>
          )),
        )}
        {layout.branches.map((b, i) => (
          <Pill
            key={b.kind}
            cx={b.at.x}
            y={b.at.y}
            label={meta(b.kind).label}
            color={meta(b.kind).color}
            node={`kind:${b.kind}`}
            count={String(model.branches[i]?.count ?? 0)}
            lock={model.branches[i]?.locked}
            big
          />
        ))}
        <circle r={58} fill="url(#mm-halo)" />
        <circle r={30} fill="url(#mm-orb)" />
        <ellipse cx={-9} cy={-11} rx={9} ry={6} fill="#fff" opacity={0.55} />
        <text className="mindmap-you" y={48} textAnchor="middle">
          You
        </text>
        <text className="mindmap-count" y={62} textAnchor="middle">
          {plural(model.total, 'thought')}
        </text>
      </>
    ),
  };
}

function focusScene(branch: MapBranch, model: MapModel, meta: Meta): Scene {
  const { label, color } = meta(branch.kind);
  const rootWidth = pillWidth(label, true, String(branch.count));
  const layout = layoutFocus(
    branch.thoughts.map((t) => t.id),
    rootWidth / 2,
  );
  const labels = new Map(branch.thoughts.map((t) => [t.id, clip(t.body)]));
  // Links leave from the right end of a thought's pill.
  const ends = new Map(
    layout.leaves.map((leaf) => [
      leaf.id,
      {
        x: leaf.at.x + pillWidth(labels.get(leaf.id) ?? '', false),
        y: leaf.at.y,
      },
    ]),
  );
  const kindOf = new Map(
    model.branches.flatMap((b) => b.thoughts.map((t) => [t.id, b.kind])),
  );

  return {
    bounds: layout.bounds,
    content: (
      <>
        <defs>
          <radialGradient id="mm-halo">
            <stop offset="0" stopColor={color} stopOpacity=".45" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </radialGradient>
          <linearGradient
            id="mm-g0"
            gradientUnits="userSpaceOnUse"
            x1={0}
            y1={0}
            x2={180}
            y2={0}
          >
            <stop offset="0" stopColor={color} />
            <stop offset="1" stopColor={color} stopOpacity=".55" />
          </linearGradient>
        </defs>
        <path d={layout.twigs} fill="url(#mm-g0)" />
        {model.links.map((l) => {
          const a = ends.get(l.aId);
          const b = ends.get(l.bId);
          const from = a ?? b;
          if (!from) return null;
          const proposed = l.status === 'proposed';
          if (a && b) {
            // Bow to the right, clear of the labels.
            const [top, bottom] = a.y < b.y ? [a, b] : [b, a];
            const curve = linkCurve(bottom, top);
            return (
              <g key={l.id}>
                <LinkLine d={curve.d} color={color} proposed={proposed} />
                {proposed && (
                  <Tag
                    x={curve.mid.x - 6}
                    y={curve.mid.y}
                    label={`${percent(l.confidence)} ?`}
                    color={color}
                  />
                )}
              </g>
            );
          }
          // The other end lives on another branch: point at it.
          const other = kindOf.get(a ? l.bId : l.aId);
          if (!other) return null;
          const there = meta(other);
          return (
            <g key={l.id}>
              <LinkLine
                d={`M${from.x} ${from.y}h22`}
                color={there.color}
                proposed={proposed}
              />
              <Tag
                x={from.x + 22}
                y={from.y}
                label={`${proposed ? `${percent(l.confidence)} ` : ''}→ ${there.label.toUpperCase()}`}
                color={there.color}
                node={`kind:${other}`}
              />
            </g>
          );
        })}
        <circle r={46} fill="url(#mm-halo)" />
        <Pill
          cx={0}
          y={0}
          label={label}
          color={color}
          count={String(branch.count)}
          big
        />
        {layout.leaves.map((leaf) => {
          const text = labels.get(leaf.id) ?? '';
          return (
            <Pill
              key={leaf.id}
              cx={leaf.at.x + pillWidth(text, false) / 2}
              y={leaf.at.y}
              label={text}
              color={color}
              node={`leaf:${leaf.id}`}
              ring={model.open.has(leaf.id)}
            />
          );
        })}
      </>
    ),
  };
}

function applyView(layer: SVGGElement | null, { x, y, k }: View) {
  layer?.setAttribute('transform', `translate(${x} ${y}) scale(${k})`);
}

// Pan, pinch and wheel write the transform straight to one <g>, at most once
// per frame, so a gesture never re-renders React or lays anything out.
function MapCanvas({
  scene,
  onTap,
}: {
  scene: Scene;
  onTap: (node: string | null) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const layer = useRef<SVGGElement>(null);
  const view = useRef<View>({ x: 0, y: 0, k: 1 });
  const frame = useRef(0);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef({ moved: 0, node: null as string | null, tapAt: 0 });

  const schedule = useCallback(() => {
    frame.current ||= requestAnimationFrame(() => {
      frame.current = 0;
      applyView(layer.current, view.current);
    });
  }, []);

  const fit = useCallback(() => {
    const box = svg.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    view.current = fitView(scene.bounds, box.width, box.height);
    applyView(layer.current, view.current);
  }, [scene.bounds]);
  useLayoutEffect(fit, [fit]);

  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    // Not passive: the page must not scroll or zoom under the map.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = element.getBoundingClientRect();
      // Trackpad pinch arrives as ctrl+wheel; plain wheel or two fingers pan.
      view.current = event.ctrlKey
        ? zoomAt(
            view.current,
            { x: event.clientX - box.left, y: event.clientY - box.top },
            Math.exp(-event.deltaY * 0.01),
          )
        : {
            ...view.current,
            x: view.current.x - event.deltaX,
            y: view.current.y - event.deltaY,
          };
      schedule();
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', onWheel);
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [schedule]);

  function onPointerDown(event: PointerEvent<SVGSVGElement>) {
    if (pointers.current.size === 0)
      gesture.current = {
        ...gesture.current,
        moved: 0,
        node:
          (event.target as Element)
            .closest('[data-node]')
            ?.getAttribute('data-node') ?? null,
      };
    else gesture.current.moved = Infinity;
    pointers.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent<SVGSVGElement>) {
    const prev = pointers.current.get(event.pointerId);
    if (!prev) return;
    const now = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, now);
    const other = [...pointers.current].find(
      ([id]) => id !== event.pointerId,
    )?.[1];
    const dx = now.x - prev.x;
    const dy = now.y - prev.y;
    if (!other) {
      gesture.current.moved += Math.abs(dx) + Math.abs(dy);
      view.current = {
        ...view.current,
        x: view.current.x + dx,
        y: view.current.y + dy,
      };
    } else {
      // Pinch: zoom about the midpoint; this finger moved the midpoint by half.
      const box = event.currentTarget.getBoundingClientRect();
      const before = Math.hypot(prev.x - other.x, prev.y - other.y) || 1;
      const after = Math.hypot(now.x - other.x, now.y - other.y) || 1;
      const zoomed = zoomAt(
        view.current,
        {
          x: (now.x + other.x) / 2 - box.left,
          y: (now.y + other.y) / 2 - box.top,
        },
        after / before,
      );
      view.current = { ...zoomed, x: zoomed.x + dx / 2, y: zoomed.y + dy / 2 };
    }
    schedule();
  }

  function onPointerUp(event: PointerEvent<SVGSVGElement>) {
    if (!pointers.current.delete(event.pointerId)) return;
    if (
      event.type !== 'pointerup' ||
      pointers.current.size > 0 ||
      gesture.current.moved > 8
    )
      return;
    const { node, tapAt } = gesture.current;
    // Double-tap on empty space fits the map back on screen.
    if (!node && event.timeStamp - tapAt < 320) fit();
    gesture.current.tapAt = node ? 0 : event.timeStamp;
    onTap(node);
  }

  return (
    <svg
      ref={svg}
      className="mindmap-canvas"
      aria-label="Mind map of your thoughts. Switch to List for a readable version."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <g ref={layer}>
        <g className="mindmap-scene">{scene.content}</g>
      </g>
    </svg>
  );
}

type LinksResponse = { links?: MapLink[]; categories?: Category[] };

export function MindMap() {
  const [thoughts, setThoughts] = useState<Thought[]>([]);
  const [links, setLinks] = useState<MapLink[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [storageError, setStorageError] = useState(false);
  const [mode, setMode] = useState<'map' | 'list'>('map');
  const [focus, setFocus] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const router = useRouter();
  const [now] = useState(() => new Date());

  useEffect(() => {
    loadThoughts()
      .then(setThoughts)
      .catch(() => setStorageError(true));
    // Links are an extra: offline or signed out, the map still draws.
    fetch('/api/links', { redirect: 'error' })
      .then((response) =>
        response.ok ? (response.json() as Promise<LinksResponse>) : null,
      )
      .then((data) => {
        if (Array.isArray(data?.links)) setLinks(data.links);
        if (Array.isArray(data?.categories)) setCategories(data.categories);
      })
      .catch(() => {});
  }, []);

  const model = useMemo(
    () => buildMap(thoughts, links, now),
    [thoughts, links, now],
  );
  const meta = useCallback<Meta>(
    (kind) => kindMeta(kind, categories),
    [categories],
  );
  const branch =
    model.branches.find((b) => b.kind === focus && !b.locked) ?? null;
  const scene = useMemo(
    () =>
      branch ? focusScene(branch, model, meta) : overviewScene(model, meta),
    [branch, model, meta],
  );
  const byId = useMemo(
    () =>
      new Map(model.branches.flatMap((b) => b.thoughts.map((t) => [t.id, t]))),
    [model],
  );
  const linksOf = (id: string) =>
    model.links.flatMap((l) => {
      const other = byId.get(l.aId === id ? l.bId : l.bId === id ? l.aId : '');
      return other ? [{ link: l, other }] : [];
    });

  const onTap = useCallback(
    (node: string | null) => {
      const [type, id] = node?.split(':') ?? [];
      if (type === 'leaf' && id) setPicked(id);
      else if (type === 'kind' && id) {
        const locked = model.branches.find((b) => b.kind === id)?.locked;
        setPicked(locked ? VAULT : null);
        if (!locked) setFocus(id);
      } else setPicked(null);
    },
    [model],
  );

  const thought = picked ? byId.get(picked) : undefined;
  const vault = model.branches.find((b) => b.locked);
  const proposed = model.links.filter((l) => l.status === 'proposed').length;
  const openHere = branch?.thoughts.filter((t) => model.open.has(t.id)).length;

  return (
    <div
      className="aloft mindmap"
      {...swipe({
        edge: 'left',
        onSwipe: (to) => {
          if (to !== 'right') return;
          if (!branch) return router.push('/');
          setFocus(null);
          setPicked(null);
        },
      })}
    >
      <div className="aloft-ambient" />
      <header className="mindmap-top">
        <div className="mindmap-row">
          {branch ? (
            <button
              type="button"
              className="aloft-icon aloft-glass"
              onClick={() => {
                setFocus(null);
                setPicked(null);
              }}
              aria-label="Back to the whole map"
            >
              <ChevronLeftIcon size={18} strokeWidth={1.75} />
            </button>
          ) : (
            <Link
              className="aloft-icon aloft-glass"
              href="/"
              aria-label="Back to Today"
            >
              <ChevronLeftIcon size={18} strokeWidth={1.75} />
            </Link>
          )}
          {branch && (
            <nav className="aloft-mono aloft-muted" aria-label="Breadcrumb">
              <button
                type="button"
                className="mindmap-crumb"
                onClick={() => {
                  setFocus(null);
                  setPicked(null);
                }}
              >
                You
              </button>
              {' · '}
              <span aria-current="page">{meta(branch.kind).label}</span>
            </nav>
          )}
          <span className="aloft-sp" />
          <div className="mindmap-seg">
            {(['map', 'list'] as const).map((m) => (
              <button
                key={m}
                type="button"
                className="aloft-mono"
                aria-pressed={mode === m}
                onClick={() => {
                  setMode(m);
                  setPicked(null);
                }}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
        <h1>{branch ? meta(branch.kind).label : 'Mind map'}</h1>
        <p className="aloft-mono aloft-muted">
          {branch
            ? `${plural(branch.count, 'thought')} · ${openHere ?? 0} open`
            : `${model.branches.length} ${model.branches.length === 1 ? 'branch' : 'branches'} · ${plural(model.total, 'thought')} · ${plural(proposed, 'link')} proposed`}
        </p>
        {storageError && (
          <p className="aloft-alert" role="alert">
            This browser blocked on-device storage, so there are no thoughts to
            map.
          </p>
        )}
      </header>

      {mode === 'map' ? (
        // Remount per view so each one starts fitted and fades in.
        <MapCanvas key={branch?.kind ?? ''} scene={scene} onTap={onTap} />
      ) : (
        <main className="mindmap-list">
          <ul>
            {(branch ? [branch] : model.branches).map((b) => (
              <li key={b.kind}>
                <h2>
                  <i style={{ background: meta(b.kind).color }} />
                  {meta(b.kind).label}
                  <small className="aloft-mono aloft-muted">
                    {plural(b.count, 'thought')}
                  </small>
                </h2>
                {b.locked ? (
                  <p className="aloft-muted">
                    <LockIcon size={13} strokeWidth={1.75} aria-hidden />{' '}
                    Locked. Vault notes are never shown on the map.
                  </p>
                ) : (
                  <ul>
                    {b.thoughts.map((t) => (
                      <li key={t.id}>
                        <button type="button" onClick={() => setPicked(t.id)}>
                          {t.body}
                        </button>
                        {model.open.has(t.id) && (
                          <small className="aloft-mono mindmap-open">
                            Open question
                          </small>
                        )}
                        {linksOf(t.id).map(({ link, other }) => (
                          <small key={link.id} className="aloft-muted">
                            {link.status === 'proposed'
                              ? `Proposed link, ${percent(link.confidence)}: `
                              : 'Linked to: '}
                            {clip(other.body, 60)}
                          </small>
                        ))}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          {model.total === 0 && (
            <p className="aloft-muted">
              Nothing to map yet. Capture a thought on Today.
            </p>
          )}
        </main>
      )}

      {mode === 'map' && !picked && (
        <p className="mindmap-hint aloft-glass aloft-mono aloft-muted">
          {branch
            ? 'Tap a thought · Drag · Pinch'
            : 'Drag · Pinch · Double-tap to fit'}
        </p>
      )}

      {(thought || (picked === VAULT && vault)) && (
        <section
          className="mindmap-sheet"
          aria-label={thought ? 'Thought' : 'Vault'}
          aria-live="polite"
        >
          <header>
            <span className="aloft-chip aloft-mono">
              <i
                style={{
                  background: meta(thought?.kind ?? 'finance').color,
                }}
              />
              {meta(thought?.kind ?? 'finance').label}
            </span>
            {thought && (
              <span className="aloft-mono aloft-muted">
                {dayLabel.format(new Date(thought.createdAt))}
              </span>
            )}
            <span className="aloft-sp" />
            <button
              type="button"
              className="aloft-icon"
              onClick={() => setPicked(null)}
              aria-label="Close"
            >
              <XIcon size={16} strokeWidth={1.75} />
            </button>
          </header>
          {thought ? (
            <>
              <p>{thought.body}</p>
              {model.open.has(thought.id) && (
                <small className="aloft-mono mindmap-open">
                  Open question in Sounding
                </small>
              )}
              {linksOf(thought.id).map(({ link, other }) => (
                <button
                  key={link.id}
                  type="button"
                  className="mindmap-linked"
                  onClick={() => setPicked(other.id)}
                >
                  <small className="aloft-mono aloft-muted">
                    {link.status === 'proposed'
                      ? `Proposed · ${percent(link.confidence)}`
                      : 'Linked'}
                  </small>
                  {clip(other.body, 80)}
                </button>
              ))}
            </>
          ) : (
            <p>
              {plural(vault?.count ?? 0, 'note')} in the Vault. They stay locked
              here and are never drawn on the map.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
