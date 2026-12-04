// .ts extensions so Node's test runner can resolve them without a bundler.
import { buildQuestions, isPrivate, type Link } from './sounding.ts';
import { THOUGHT_KINDS, type Thought } from './thoughts.ts';

export type MapLink = Link & { status: 'accepted' | 'proposed' };
export type Point = { x: number; y: number };
export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
export type View = { x: number; y: number; k: number };

export type MapBranch = {
  kind: string;
  // The Vault: counted, never listed. `thoughts` stays empty.
  locked: boolean;
  count: number;
  thoughts: Thought[];
};
export type MapModel = {
  branches: MapBranch[];
  links: MapLink[];
  // Thoughts with an open Sounding question.
  open: Set<string>;
  total: number;
};

// Groups live thoughts into one branch per category. Private (finance) notes
// are only counted into a locked Vault branch; their text and ids stay out.
export function buildMap(
  thoughts: Thought[],
  links: MapLink[],
  now: Date,
): MapModel {
  const live = thoughts.filter((t) => !t.deleted);
  const groups = new Map<string, Thought[]>();
  const shown = new Set<string>();
  let vault = 0;
  for (const t of live) {
    if (isPrivate(t)) {
      vault++;
      continue;
    }
    shown.add(t.id);
    const group = groups.get(t.kind);
    if (group) group.push(t);
    else groups.set(t.kind, [t]);
  }

  const rank = (kind: string) => {
    const index = (THOUGHT_KINDS as readonly string[]).indexOf(kind);
    return index < 0 ? THOUGHT_KINDS.length : index;
  };
  const branches: MapBranch[] = [...groups]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([kind, list]) => ({
      kind,
      locked: false,
      count: list.length,
      thoughts: list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    }));
  if (vault > 0)
    branches.push({
      kind: 'finance',
      locked: true,
      count: vault,
      thoughts: [],
    });

  const kept = links.filter((l) => shown.has(l.aId) && shown.has(l.bId));
  const open = new Set<string>();
  const { ask } = buildQuestions(
    live,
    { links: kept.filter((l) => l.status === 'proposed'), deferrals: [] },
    now,
    Infinity,
  );
  for (const q of ask) {
    if (q.type === 'link') open.add(q.a.id).add(q.b.id);
    else if (shown.has(q.thought.id)) open.add(q.thought.id);
  }
  return { branches, links: kept, open, total: live.length };
}

const fmt = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;

function bezier(a: Point, b: Point, c: Point, d: Point, t: number): Point {
  const u = 1 - t;
  const f = (p: number, q: number, r: number, s: number) =>
    u * u * u * p + 3 * u * u * t * q + 3 * u * t * t * r + t * t * t * s;
  return { x: f(a.x, b.x, c.x, d.x), y: f(a.y, b.y, c.y, d.y) };
}

export const LIMB_STEPS = 16;

// A filled, organically bent branch from a to b, w0 wide at a tapering to w1.
export function limb(
  a: Point,
  b: Point,
  w0: number,
  w1: number,
  bend: number,
): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * len * bend;
  const ny = (dx / len) * len * bend;
  const c1 = { x: a.x + dx * 0.35 + nx, y: a.y + dy * 0.35 + ny };
  const c2 = { x: a.x + dx * 0.7 - nx * 0.4, y: a.y + dy * 0.7 - ny * 0.4 };
  const spine = Array.from({ length: LIMB_STEPS + 1 }, (_, i) =>
    bezier(a, c1, c2, b, i / LIMB_STEPS),
  );
  const left: string[] = [];
  const right: string[] = [];
  spine.forEach((p, i) => {
    const next = spine[Math.min(i + 1, LIMB_STEPS)] ?? p;
    const prev = spine[Math.max(i - 1, 0)] ?? p;
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const tl = Math.hypot(tx, ty) || 1;
    const w = (w0 + (w1 - w0) * (i / LIMB_STEPS)) / 2;
    left.push(fmt(p.x - (ty / tl) * w, p.y + (tx / tl) * w));
    right.push(fmt(p.x + (ty / tl) * w, p.y - (tx / tl) * w));
  });
  return `M${[...left, ...right.reverse()].join('L')}Z`;
}

// A gently bowed curve between two linked thoughts, and where its label sits.
export function linkCurve(a: Point, b: Point): { d: string; mid: Point } {
  const cx = (a.x + b.x) / 2 - (b.y - a.y) * 0.18;
  const cy = (a.y + b.y) / 2 + (b.x - a.x) * 0.18;
  return {
    d: `M${fmt(a.x, a.y)}Q${fmt(cx, cy)} ${fmt(b.x, b.y)}`,
    mid: { x: (a.x + 2 * cx + b.x) / 4, y: (a.y + 2 * cy + b.y) / 4 },
  };
}

export type LaidLeaf = { id: string; at: Point };
export type LaidBranch = {
  kind: string;
  angle: number;
  at: Point;
  limb: string;
  // Every leaf twig of the branch as one path.
  twigs: string;
  leaves: LaidLeaf[];
};
export type Layout = { branches: LaidBranch[]; bounds: Bounds };

// Portrait ellipse the category nodes sit on, sized for a phone.
const RX = 130;
const RY = 185;
const PER_RING = 8;
// Leaves start this many category radii out from the centre.
export const LEAF_RING = 1.38;

function boundsOf(points: Point[], padX: number, padY: number): Bounds {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return {
    minX: Math.min(...xs) - padX,
    minY: Math.min(...ys) - padY,
    maxX: Math.max(...xs) + padX,
    maxY: Math.max(...ys) + padY,
  };
}

// The whole map: "You" at 0,0, branches spread evenly around it, each
// branch's leaves fanned in rings inside its own sector so sectors never mix.
// A locked branch, if any, points straight down.
export function layoutMap(branches: MapBranch[]): Layout {
  const n = branches.length;
  const step = (2 * Math.PI) / Math.max(n, 1);
  const locked = branches.findIndex((b) => b.locked);
  const start =
    locked >= 0 ? Math.PI / 2 - locked * step : -Math.PI / 2 + step / 2;
  const half = Math.min(step * 0.4, 0.7);
  const on = (angle: number, m: number): Point => ({
    x: Math.cos(angle) * RX * m,
    y: Math.sin(angle) * RY * m,
  });

  const laid = branches.map((branch, i): LaidBranch => {
    const angle = start + i * step;
    const at = on(angle, 1);
    const count = branch.thoughts.length;
    const rings = Math.ceil(count / PER_RING);
    const leaves = branch.thoughts.map((t, j) => ({
      id: t.id,
      at: on(
        angle + (count === 1 ? 0 : half * ((2 * j) / (count - 1) - 1)),
        LEAF_RING + 0.17 * (j % rings),
      ),
    }));
    return {
      kind: branch.kind,
      angle,
      at,
      limb: limb({ x: 0, y: 0 }, at, 10, 3.2, i % 2 ? -0.14 : 0.16),
      twigs: leaves.map((l) => limb(at, l.at, 2.6, 1, 0.15)).join(''),
      leaves,
    };
  });
  return {
    branches: laid,
    bounds: boundsOf(
      [
        { x: 0, y: 0 },
        ...laid.flatMap((b) => [b.at, ...b.leaves.map((l) => l.at)]),
      ],
      24,
      24,
    ),
  };
}

const FOCUS_X = 120;
const FOCUS_GAP = 50;

// One branch on its own: the category at 0,0, its thoughts in a readable
// column to the right. A leaf's point is the left edge of its label; twigs
// start `stem` to the right of 0,0, at the edge of the category's own label.
export function layoutFocus(
  ids: string[],
  stem = 0,
): {
  leaves: LaidLeaf[];
  twigs: string;
  bounds: Bounds;
} {
  const leaves = ids.map((id, i) => ({
    id,
    at: {
      x: FOCUS_X + (i % 2) * 22,
      y: (i - (ids.length - 1) / 2) * FOCUS_GAP,
    },
  }));
  const root = { x: stem, y: 0 };
  const bounds = boundsOf([root, ...leaves.map((l) => l.at)], 0, 40);
  return {
    leaves,
    twigs: leaves
      .map((l) => limb(root, l.at, 7, 1.4, l.at.y < 0 ? 0.12 : -0.12))
      .join(''),
    // Room for the category pill on the left and leaf labels on the right.
    bounds: { ...bounds, minX: -stem - 16, maxX: bounds.maxX + 170 },
  };
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export const MIN_ZOOM = 0.3;
export const MAX_ZOOM = 3;

// Centres `bounds` in a width x height viewport. The scale stays readable, so
// a big map overflows the screen (and is panned) instead of shrinking away.
export function fitView(bounds: Bounds, width: number, height: number): View {
  const bw = bounds.maxX - bounds.minX;
  const bh = bounds.maxY - bounds.minY;
  const k = clamp(Math.min(width / bw, height / bh), 0.85, 1.15);
  return {
    k,
    x: width / 2 - ((bounds.minX + bounds.maxX) / 2) * k,
    y: height / 2 - ((bounds.minY + bounds.maxY) / 2) * k,
  };
}

// Zooms by `factor` keeping the map point under screen point `p` in place.
export function zoomAt(view: View, p: Point, factor: number): View {
  const k = clamp(view.k * factor, MIN_ZOOM, MAX_ZOOM);
  const ratio = k / view.k;
  return {
    k,
    x: p.x - (p.x - view.x) * ratio,
    y: p.y - (p.y - view.y) * ratio,
  };
}
