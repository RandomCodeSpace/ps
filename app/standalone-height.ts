import { type RefObject, useEffect } from 'react';

// Pins html/body/shell height to the physical screen in iOS Home Screen apps
// that under-report the viewport by a safe-area inset. `ref` is the full-screen shell.
export function useStandaloneHeight(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = document.documentElement;
    const shell = ref.current;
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
  }, [ref]);
}
