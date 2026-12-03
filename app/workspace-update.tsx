'use client';

import { useEffect, useState } from 'react';

export function WorkspaceUpdate({
  version,
  blocked = false,
}: {
  version: string;
  blocked?: boolean;
}) {
  const [availableVersion, setAvailableVersion] = useState<string>();

  useEffect(() => {
    if (!version) return;
    let pending: AbortController | undefined;

    async function check() {
      if (document.hidden || pending) return;
      const controller = new AbortController();
      pending = controller;
      try {
        const response = await fetch('/api/version', {
          cache: 'no-store',
          redirect: 'error',
          signal: controller.signal,
        });
        if (!response.ok) return;
        const data = (await response.json()) as { version?: unknown } | null;
        if (!controller.signal.aborted && typeof data?.version === 'string') {
          setAvailableVersion(data.version);
        }
      } catch {
        // A failed or offline check can retry when the app comes back online.
      } finally {
        pending = undefined;
      }
    }

    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    window.addEventListener('online', check);
    const interval = window.setInterval(check, 60_000);
    return () => {
      pending?.abort();
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('online', check);
      window.clearInterval(interval);
    };
  }, [version]);

  useEffect(() => {
    if (blocked || !availableVersion || availableVersion === version) return;

    function applyUpdate() {
      if (
        !document.hidden &&
        !document.activeElement?.matches('input, select, textarea')
      ) {
        window.location.reload();
      }
    }

    let frame: number | undefined;
    function afterBlur() {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(applyUpdate);
    }

    applyUpdate();
    document.addEventListener('visibilitychange', applyUpdate);
    document.addEventListener('focusout', afterBlur);
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', applyUpdate);
      document.removeEventListener('focusout', afterBlur);
    };
  }, [availableVersion, blocked, version]);

  return null;
}
