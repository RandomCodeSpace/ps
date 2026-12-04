import type { ThoughtKind } from '@/lib/thoughts';

export const KINDS: Record<ThoughtKind, { label: string; color: string }> = {
  inbox: { label: 'Unsorted', color: '#9AA3B2' },
  build: { label: 'Build', color: '#8F9BEB' },
  idea: { label: 'Idea', color: '#72C3F1' },
  tech: { label: 'Tech', color: '#2F8FF5' },
  reminder: { label: 'Reminder', color: '#E8584F' },
  office: { label: 'Office', color: '#7084D7' },
  finance: { label: 'Vault', color: '#FD9149' },
  work: { label: 'Work', color: '#9789CF' },
  trip: { label: 'Trip', color: '#B82B66' },
};
export const PICKABLE = (Object.keys(KINDS) as ThoughtKind[]).filter(
  (kind) => kind !== 'inbox',
);
