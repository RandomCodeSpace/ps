import type { ComponentProps, PointerEvent } from 'react';

export type SwipeDirection = 'left' | 'right' | 'down';

type SwipeOptions = {
  onSwipe: (direction: SwipeDirection) => void;
  // Only swipes that start within EDGE px of this screen edge count, like the
  // iOS back gesture a Home Screen app does not get.
  edge?: 'left' | 'right';
  // Move the element with the finger while it is dragged sideways.
  follow?: boolean;
};

const EDGE = 24;
const DISTANCE = 72;
const starts = new WeakMap<Element, { x: number; y: number }>();

function direction(dx: number, dy: number): SwipeDirection | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < DISTANCE) return null;
  if (Math.abs(dx) > Math.abs(dy) * 1.5) return dx > 0 ? 'right' : 'left';
  if (dy > 0 && dy > Math.abs(dx) * 1.5) return 'down';
  return null;
}

function reset(el: HTMLElement) {
  starts.delete(el);
  el.style.transform = '';
  el.style.transition = '';
  delete el.dataset.swipe;
}

// Pointer handlers for touch swipes. Pair with CSS touch-action so the
// browser keeps vertical scrolling (pan-y) and hands sideways moves to us;
// when the browser takes a gesture over it sends pointercancel and the swipe
// is dropped.
export function swipe({ onSwipe, edge, follow = false }: SwipeOptions) {
  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (event.pointerType === 'mouse') return;
      const x = event.clientX;
      const nearLeft = x < EDGE;
      const nearRight = x > window.innerWidth - EDGE;
      if (
        edge === 'left'
          ? !nearLeft
          : edge === 'right'
            ? !nearRight
            : nearLeft || nearRight
      )
        return;
      starts.set(event.currentTarget, { x, y: event.clientY });
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      const el = event.currentTarget;
      const start = starts.get(el);
      if (!start || !follow) return;
      const dx = event.clientX - start.x;
      if (Math.abs(dx) < Math.abs(event.clientY - start.y)) return;
      el.style.transition = 'none';
      el.style.transform = `translateX(${dx}px)`;
      const armed = direction(dx, 0);
      if (armed) el.dataset.swipe = armed;
      else delete el.dataset.swipe;
    },
    onPointerUp(event: PointerEvent<HTMLElement>) {
      const el = event.currentTarget;
      const start = starts.get(el);
      reset(el);
      if (!start) return;
      const found = direction(event.clientX - start.x, event.clientY - start.y);
      if (found) onSwipe(found);
    },
    onPointerCancel(event: PointerEvent<HTMLElement>) {
      reset(event.currentTarget);
    },
  };
}

// A list row that follows the finger; a component so onSwipe arrives as a prop.
export function SwipeRow({
  onSwipe,
  ...props
}: ComponentProps<'li'> & Pick<SwipeOptions, 'onSwipe'>) {
  return <li {...props} {...swipe({ onSwipe, follow: true })} />;
}
