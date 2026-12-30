import type { LostParts } from '../../../shared/contracts';

const plural = (count: number, one: string, few: string, many: string) =>
  `${count} ${count === 1 ? one : count < 5 ? few : many}`;

/** Fewer missing names than this are usually just renamed. */
const MANY_NAMES = 3;

/** What to tell the person about an edit that dropped something, or null when it is not worth it. */
export function describeLostParts(lost: LostParts): string | null {
  const parts = [
    ...(lost.forms > 0 ? [plural(lost.forms, 'formulár', 'formuláre', 'formulárov')] : []),
    ...(lost.buttons > 0 ? [plural(lost.buttons, 'tlačidlo', 'tlačidlá', 'tlačidiel')] : []),
    ...(lost.storageKeys.length > 0 ? ['čítanie uložených dát'] : []),
    ...(lost.names.length >= MANY_NAMES
      ? [plural(lost.names.length, 'pomenovaná časť', 'pomenované časti', 'pomenovaných častí')]
      : []),
  ];
  const size = lost.shrunkBy > 0.3 ? `Kód je o ${Math.round(lost.shrunkBy * 100)} % kratší.` : '';
  if (parts.length === 0) return size || null;
  return `Po úprave chýba: ${parts.join(', ')}.${size ? ` ${size}` : ''}`;
}
