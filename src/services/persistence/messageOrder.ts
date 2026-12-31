import type { StoredTurn } from './db';

interface Ordered {
  id: string;
  role: 'user' | 'assistant' | 'system';
  seq?: number;
}

/** Next position in a conversation: grows with every message, also when two devices write offline. */
export function nextSeq(messages: Ordered[]): number {
  return messages.reduce((max, m) => Math.max(max, (m.seq ?? 0) + 1), Date.now());
}

/**
 * Sorts by position. Old messages have none and use their time of creation, which one save gives
 * to a question and its answer alike, so the question goes first.
 */
export function sortMessages<T extends Ordered>(messages: T[]): T[] {
  return [...messages].sort(
    (a, b) =>
      (a.seq ?? 0) - (b.seq ?? 0) ||
      Number(a.role === 'assistant') - Number(b.role === 'assistant') ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** Gives old messages without a position one that keeps the order they are in. */
export function withSeq<T extends Ordered>(messages: T[]): Array<T & { seq: number }> {
  let next = Date.now() + messages.length;
  return messages
    .map((_, i) => messages[messages.length - 1 - i])
    .map(m => {
      next = m.seq ?? next - 1;
      return { ...m, seq: next };
    })
    .reverse();
}

/** A message of the conversation as this device stores it. */
export function messageFromTurn(turn: StoredTurn & { id: string }) {
  return {
    id: turn.id,
    role: turn.role,
    text: turn.content,
    done: true,
    ...(turn.seq !== undefined ? { seq: turn.seq } : {}),
    ...(turn.intent ? { intent: turn.intent } : {}),
  };
}
