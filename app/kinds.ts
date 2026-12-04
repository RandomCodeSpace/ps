import type { BuiltinKind, Category } from '@/lib/thoughts';

type KindMeta = { label: string; color: string };

const BUILTIN: Record<BuiltinKind, KindMeta> = {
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

// "Ten countries" stops that read on both light and dark glass.
const PALETTE = [
  '#DBACE2',
  '#FDC192',
  '#51A5FB',
  '#B4A3E9',
  '#8CD0F1',
  '#FDAC62',
  '#A149A8',
  '#72B8FC',
];

function isBuiltin(kind: string): kind is BuiltinKind {
  return Object.hasOwn(BUILTIN, kind);
}

// Label and colour for any kind; a user category gets a stable palette colour.
export function kindMeta(kind: string, categories: Category[]): KindMeta {
  if (isBuiltin(kind)) return BUILTIN[kind];
  let hash = 0;
  for (const ch of kind) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  const label =
    categories.find((c) => c.slug === kind)?.label ??
    kind.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
  return { label, color: PALETTE[hash % PALETTE.length] ?? '#9AA3B2' };
}

// Kinds offered as chips: built-ins (not Unsorted), then the user's own.
export function pickable(categories: Category[]): string[] {
  return [
    ...(Object.keys(BUILTIN) as BuiltinKind[]).filter((k) => k !== 'inbox'),
    ...categories.map((c) => c.slug),
  ];
}
