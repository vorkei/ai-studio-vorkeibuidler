import { MAX_DECISIONS_LENGTH } from '../../../shared/contracts';

interface Turn {
  role: 'user' | 'assistant' | 'system';
  text: string;
}

/**
 * The list of decisions is an ordinary message with the role `system`: the newest one is valid. It is
 * saved, synchronised, copied and deleted together with the conversation, without a new kind of data.
 */
const EMPTY_LIST = 'Zoznam rozhodnutí je prázdny.';

export function decisionsOf(messages: readonly Turn[]): string {
  const text = messages.findLast(message => message.role === 'system')?.text ?? '';
  return text === EMPTY_LIST ? '' : text;
}

export const decisionsMessage = (list: string): string =>
  list
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .join('\n') || EMPTY_LIST;

/** AI reads this many of the last questions with their answers. */
const EXCHANGES = 3;

/**
 * The last exchanges for an edit. The first request and a plan that was already built are left out: the
 * app itself shows what came of them, and later they only argue with newer wishes.
 */
export function conversationFor(
  messages: readonly Turn[],
  hasApp: boolean,
  buildPlanPrompt: string,
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const turns = messages.filter(message => message.role !== 'system');
  const first = turns.findIndex(turn => turn.role === 'user');
  const kept = turns.filter((turn, i) => {
    if (!hasApp) return true;
    return i !== first && turns[i + 1]?.text !== buildPlanPrompt;
  });
  const questions = kept.flatMap((turn, i) => (turn.role === 'user' ? [i] : []));
  return kept
    .slice(questions.at(-EXCHANGES) ?? questions[0] ?? kept.length)
    .map(turn => ({ role: turn.role === 'user' ? 'user' : 'assistant', content: turn.text }));
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Sentences that say how the app should be from now on, such as „Nikdy nepoužívaj červenú.“ */
export function lastingWishes(prompt: string): string[] {
  return (prompt.match(/[^.!?\n]+[.!?]?/g) ?? [])
    .map(sentence => sentence.trim())
    .filter(sentence => {
      if (sentence.endsWith('?') || sentence.length > 300) return false;
      const text = plain(sentence);
      return (
        /(?:^|\s)(?:od ?teraz|natrvalo|zapamataj si|pamataj si)(?:\s|,|$)/.test(text) ||
        /^(?:vzdy|nikdy|vsade) (?!ked|sa |si |mi |to |je )\S/.test(text)
      );
    });
}

/** The list with the new wishes at the end, or null when nothing changes or there is no more room. */
export function addWishes(list: string, prompt: string): string | null {
  const known = new Set(list.split('\n').map(plain));
  const fresh = lastingWishes(prompt).filter(wish => !known.has(plain(wish)));
  if (fresh.length === 0) return null;
  const next = [list, ...fresh].filter(Boolean).join('\n');
  return next.length <= MAX_DECISIONS_LENGTH ? next : null;
}
