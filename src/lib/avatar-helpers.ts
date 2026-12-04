/** Deterministic gradient pairs for members with no photo, from the mock's palette. */
const DEFAULT_GRADIENT: [string, string] = ['#102A4C', '#1A3E70'];

const PALETTE: [string, string][] = [
  DEFAULT_GRADIENT,
  ['#1A3E70', '#2C5590'],
  ['#8A6512', '#D4A83A'],
  ['#2F6B57', '#3E8F74'],
  ['#4A2E6B', '#6B4494'],
];

/** Stable per-member, so somebody's tile colour does not change between renders. */
export function gradientFor(id: string): [string, string] {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return PALETTE[hash % PALETTE.length] ?? DEFAULT_GRADIENT;
}

export function initialsOf(displayName: string): string {
  const letters = displayName
    .split(/\s+/)
    .map((part) => part.replace(/[^\p{L}]/gu, '').charAt(0))
    .filter(Boolean);
  return (letters.slice(0, 2).join('') || '?').toUpperCase();
}
