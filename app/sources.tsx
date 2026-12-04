'use client';

import { GlobeIcon } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { isPrivate } from '@/lib/sounding';
import { firstUrl, type Source } from '@/lib/sources';
import type { LocalThought } from './thought-store';

// Links read per sync, so a burst of pasted links does not stall the page.
const PER_SYNC = 3;

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

async function loadSources(): Promise<Map<string, Source>> {
  const response = await fetch('/api/sources', { redirect: 'error' });
  if (!response.ok) throw new Error('Sources unavailable.');
  const data = (await response.json()) as { sources: Source[] };
  return new Map(data.sources.map((s) => [s.thoughtId, s]));
}

// Pages read from thought links. `ingest` runs after a sync and asks the
// server to read links it has not read yet, once per session each.
export function useSources() {
  const [sources, setSources] = useState<Map<string, Source>>(new Map());
  const known = useRef<Map<string, Source> | null>(null);
  const tried = useRef(new Set<string>());

  const ingest = useCallback(async (list: LocalThought[]) => {
    try {
      known.current ??= await loadSources();
    } catch {
      return;
    }
    const have = known.current;
    setSources(new Map(have));
    const todo = list
      .filter((t) => !t.deleted && !t.dirty && !isPrivate(t))
      .flatMap((t) => {
        const url = firstUrl(t.body);
        return url && have.get(t.id)?.url !== url && !tried.current.has(t.id)
          ? [{ id: t.id, url }]
          : [];
      })
      .slice(0, PER_SYNC);
    for (const { id, url } of todo) {
      tried.current.add(id);
      setSources((m) =>
        new Map(m).set(id, {
          thoughtId: id,
          url,
          finalUrl: null,
          title: null,
          summary: null,
          points: [],
          quotes: [],
          status: 'pending',
          error: null,
          updatedAt: new Date().toISOString(),
        }),
      );
      let source: Source | null = null;
      try {
        const response = await fetch('/api/sources', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          redirect: 'error',
          body: JSON.stringify({ thoughtId: id }),
        });
        if (response.ok)
          source = ((await response.json()) as { source: Source }).source;
      } catch {
        // Offline or unavailable: tried again next session.
      }
      if (source) have.set(id, source);
      else have.delete(id);
      setSources(new Map(have));
    }
  }, []);

  return { sources, ingest };
}

export function SourceCard({ source }: { source: Source | undefined }) {
  if (!source) return null;
  const href = source.finalUrl ?? source.url;
  const host = hostOf(href);
  const more = source.points.length > 0 || source.quotes.length > 0;
  return (
    <section
      className="aloft-source"
      data-status={source.status}
      aria-label={`Link from ${host}`}
    >
      <p className="aloft-source-host aloft-mono">
        <GlobeIcon size={11} strokeWidth={1.75} aria-hidden />
        {host}
        {source.status === 'pending' && ' · reading'}
      </p>
      {source.status === 'ready' ? (
        <>
          <a href={href} target="_blank" rel="noopener noreferrer">
            {source.title ?? host}
          </a>
          <p>{source.summary}</p>
          {more && (
            <details>
              <summary>
                {source.quotes.length > 0
                  ? 'Key points & quotes'
                  : 'Key points'}
              </summary>
              <ul>
                {source.points.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
              {source.quotes.map((quote) => (
                <blockquote key={quote}>{quote}</blockquote>
              ))}
            </details>
          )}
        </>
      ) : (
        <p className="aloft-source-note">
          {source.status === 'pending'
            ? 'Reading the page…'
            : (source.error ?? 'The page could not be read.')}
        </p>
      )}
    </section>
  );
}
