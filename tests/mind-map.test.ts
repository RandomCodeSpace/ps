import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  buildMap,
  fitView,
  layoutFocus,
  layoutMap,
  LEAF_RING,
  limb,
  LIMB_STEPS,
  linkCurve,
  type MapLink,
  MAX_ZOOM,
  zoomAt,
} from '../lib/mind-map.ts';
import type { Thought } from '../lib/thoughts.ts';

const NOW = new Date('2026-12-04T10:00:00.000Z');
let n = 0;
function thought(over: Partial<Thought> = {}): Thought {
  n++;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    kind: 'idea',
    body: `note ${n}`,
    dueAt: null,
    doneAt: null,
    deleted: false,
    createdAt: `2026-12-01T08:00:${String(n % 60).padStart(2, '0')}.000Z`,
    updatedAt: '2026-12-01T08:00:00.000Z',
    ...over,
  };
}
const link = (
  a: Thought,
  b: Thought,
  status: MapLink['status'] = 'accepted',
): MapLink => ({
  id: `11111111-0000-4000-8000-${a.id.slice(-6)}${b.id.slice(-6)}`,
  aId: a.id,
  bId: b.id,
  confidence: 0.8,
  status,
});

describe('buildMap', () => {
  test('one branch per category, built-ins first, deleted thoughts dropped', () => {
    const map = buildMap(
      [
        thought({ kind: 'zebra' }),
        thought({ kind: 'trip' }),
        thought({ kind: 'build' }),
        thought({ kind: 'build' }),
        thought({ kind: 'build', deleted: true }),
      ],
      [],
      NOW,
    );
    assert.deepEqual(
      map.branches.map((b) => [b.kind, b.count]),
      [
        ['build', 2],
        ['trip', 1],
        ['zebra', 1],
      ],
    );
    assert.equal(map.total, 4);
  });

  test('finance notes are only counted: no text, ids or links leave the Vault', () => {
    const idea = thought();
    const vault = thought({ kind: 'finance', body: 'SECRET-A' });
    const leaked = thought({ kind: 'idea', body: 'pay the EMI SECRET-B' });
    const map = buildMap(
      [idea, vault, leaked],
      [link(idea, vault), link(idea, leaked, 'proposed')],
      NOW,
    );
    const locked = map.branches.find((b) => b.locked);
    assert.deepEqual(locked, {
      kind: 'finance',
      locked: true,
      count: 2,
      thoughts: [],
    });
    assert.deepEqual(map.links, []);
    const dump = JSON.stringify([map.branches, map.links, [...map.open]]);
    assert.ok(!dump.includes('SECRET'));
    assert.ok(!dump.includes(vault.id) && !dump.includes(leaked.id));
  });

  test('open marks unsorted, overdue and proposed-link thoughts', () => {
    const inbox = thought({ kind: 'inbox' });
    const overdue = thought({ dueAt: '2026-12-01T00:00:00.000Z' });
    const a = thought();
    const b = thought();
    const c = thought();
    const d = thought();
    const map = buildMap(
      [inbox, overdue, a, b, c, d],
      [link(a, b, 'proposed'), link(c, d, 'accepted')],
      NOW,
    );
    assert.deepEqual(
      [...map.open].sort(),
      [inbox.id, overdue.id, a.id, b.id].sort(),
    );
  });
});

describe('limb', () => {
  test('is a closed outline that tapers from w0 to w1', () => {
    const d = limb({ x: 0, y: 0 }, { x: 100, y: 0 }, 10, 2, 0.16);
    assert.match(d, /^M.*Z$/);
    const points = d
      .slice(1, -1)
      .split('L')
      .map((pair) => pair.split(' ').map(Number));
    assert.equal(points.length, 2 * (LIMB_STEPS + 1));
    const gap = (i: number, j: number) =>
      Math.hypot(
        (points[i]?.[0] ?? 0) - (points[j]?.[0] ?? 0),
        (points[i]?.[1] ?? 0) - (points[j]?.[1] ?? 0),
      );
    // Outline runs down the left edge and back up the right.
    assert.ok(Math.abs(gap(0, points.length - 1) - 10) < 0.3);
    assert.ok(Math.abs(gap(LIMB_STEPS, LIMB_STEPS + 1) - 2) < 0.3);
  });
});

describe('layoutMap', () => {
  const branch = (kind: string, leaves: number, locked = false) => ({
    kind,
    locked,
    count: leaves,
    thoughts: locked
      ? []
      : Array.from({ length: leaves }, () => thought({ kind })),
  });

  test('spreads branches evenly and points the locked one straight down', () => {
    const { branches } = layoutMap([
      branch('build', 3),
      branch('idea', 2),
      branch('tech', 1),
      branch('finance', 4, true),
    ]);
    const angles = branches.map((b) => b.angle);
    for (let i = 1; i < angles.length; i++)
      assert.ok(
        Math.abs((angles[i] ?? 0) - (angles[i - 1] ?? 0) - Math.PI / 2) < 1e-9,
      );
    const vault = branches[3];
    assert.ok(vault && Math.abs(vault.at.x) < 1e-6 && vault.at.y > 0);
    assert.deepEqual(vault.leaves, []);
  });

  test('keeps every leaf inside its own sector, outside the category ring', () => {
    const input = Array.from({ length: 7 }, (_, i) => branch(`k${i}`, 20));
    const { branches, bounds } = layoutMap(input);
    const step = (2 * Math.PI) / 7;
    const seen = new Set<string>();
    for (const b of branches) {
      assert.equal(b.leaves.length, 20);
      for (const leaf of b.leaves) {
        // Undo the ellipse to compare angles.
        const angle = Math.atan2(leaf.at.y / 185, leaf.at.x / 130);
        const off = Math.atan2(
          Math.sin(angle - b.angle),
          Math.cos(angle - b.angle),
        );
        assert.ok(Math.abs(off) < step / 2);
        assert.ok(
          Math.hypot(leaf.at.x / 130, leaf.at.y / 185) >= LEAF_RING - 1e-9,
        );
        assert.ok(leaf.at.x > bounds.minX && leaf.at.x < bounds.maxX);
        assert.ok(leaf.at.y > bounds.minY && leaf.at.y < bounds.maxY);
        seen.add(`${leaf.at.x.toFixed(1)},${leaf.at.y.toFixed(1)}`);
      }
    }
    assert.equal(seen.size, 140);
  });

  test('handles an empty map and a single leaf', () => {
    assert.deepEqual(layoutMap([]).branches, []);
    const one = layoutMap([branch('idea', 1)]).branches[0];
    assert.equal(one?.leaves.length, 1);
    assert.ok(Number.isFinite(one?.leaves[0]?.at.x));
  });
});

describe('layoutFocus', () => {
  test('stacks leaves in order, centred on the category', () => {
    const { leaves, bounds } = layoutFocus(['a', 'b', 'c']);
    assert.deepEqual(
      leaves.map((l) => l.id),
      ['a', 'b', 'c'],
    );
    const ys = leaves.map((l) => l.at.y);
    assert.equal((ys[0] ?? 0) + (ys[2] ?? 0), 0);
    assert.ok((ys[0] ?? 0) < (ys[1] ?? 0) && (ys[1] ?? 0) < (ys[2] ?? 0));
    assert.ok(bounds.minX < 0 && bounds.maxX > (leaves[0]?.at.x ?? 0));
  });
});

describe('view maths', () => {
  test('fitView centres the bounds and keeps the scale readable', () => {
    const view = fitView(
      { minX: -100, minY: -200, maxX: 300, maxY: 200 },
      400,
      400,
    );
    assert.equal(view.k, 1);
    assert.equal(view.x + 100 * view.k, 200);
    assert.equal(view.y, 200);
    const huge = fitView(
      { minX: -2000, minY: -2000, maxX: 2000, maxY: 2000 },
      390,
      600,
    );
    assert.equal(huge.k, 0.85);
  });

  test('zoomAt keeps the point under the finger fixed and clamps', () => {
    const view = { x: 40, y: -20, k: 1 };
    const p = { x: 150, y: 300 };
    const next = zoomAt(view, p, 2);
    assert.equal(next.k, 2);
    // Same map point under p before and after.
    assert.equal((p.x - view.x) / view.k, (p.x - next.x) / next.k);
    assert.equal((p.y - view.y) / view.k, (p.y - next.y) / next.k);
    assert.equal(zoomAt(view, p, 100).k, MAX_ZOOM);
  });

  test('linkCurve joins its ends and labels the middle of the bow', () => {
    const { d, mid } = linkCurve({ x: 0, y: 0 }, { x: 100, y: 0 });
    assert.match(d, /^M0\.0 0\.0Q.* 100\.0 0\.0$/);
    assert.equal(mid.x, 50);
    assert.ok(mid.y !== 0);
  });
});
