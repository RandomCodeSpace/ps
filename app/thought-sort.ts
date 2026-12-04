import type { ThoughtKind } from '@/lib/thoughts';

export type SortResult = {
  id: string;
  kind: ThoughtKind;
  confidence: number;
  source: 'clef' | 'local';
};

export async function sortThoughts(
  items: { id: string; body: string }[],
): Promise<SortResult[]> {
  const response = await fetch('/api/thoughts/sort', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ thoughts: items }),
    redirect: 'error',
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: { message?: unknown };
    } | null;
    const message = body?.error?.message;
    throw new Error(
      typeof message === 'string'
        ? message
        : 'The thoughts could not be sorted.',
    );
  }
  const { results } = (await response.json()) as { results: SortResult[] };
  return results;
}
