import { MAX_ACTIVITY_DETAIL_LENGTH, type GenerateStreamEvent } from '../shared/contracts/schemas.ts';

/** Extracts only text fragments from thought_summary content (object or array). */
export function extractThoughtSummaryText(content: unknown): string {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map(block => {
        if (block && typeof block === 'object' && (block as { type?: unknown }).type === 'text') {
          const text = (block as { text?: unknown }).text;
          return typeof text === 'string' ? text : '';
        }
        return '';
      })
      .join('');
  }
  if (typeof content === 'object' && (content as { type?: unknown }).type === 'text') {
    const text = (content as { text?: unknown }).text;
    return typeof text === 'string' ? text : '';
  }
  return '';
}

/** Stateful tracker that groups streamed thought_summary chunks and suppresses thought_signature. */
export function createThoughtStreamTracker(maxChars = MAX_ACTIVITY_DETAIL_LENGTH) {
  let counter = 0;
  let activeStepId: string | null = null;
  let activeChars = 0;

  const closeActive = (): GenerateStreamEvent | null => {
    if (!activeStepId) return null;
    const stepId = activeStepId;
    activeStepId = null;
    activeChars = 0;
    return { type: 'thought', stepId, delta: '', done: true };
  };

  return {
    handleEvent(event: unknown): GenerateStreamEvent[] {
      if (!event || typeof event !== 'object') return [];
      const rec = event as {
        event_type?: unknown;
        step?: { type?: unknown };
        delta?: { type?: unknown; content?: unknown };
      };

      if (rec.event_type === 'step.start' && rec.step?.type === 'thought') {
        const events: GenerateStreamEvent[] = [];
        const closed = closeActive();
        if (closed) events.push(closed);
        counter += 1;
        activeStepId = `thought_${counter}`;
        activeChars = 0;
        return events;
      }

      if (rec.event_type === 'step.delta' && rec.delta) {
        if (rec.delta.type === 'thought_signature') {
          // Internal backend signature hash — never exposed to client UI.
          return [];
        }
        if (rec.delta.type === 'thought_summary') {
          const rawText = extractThoughtSummaryText(rec.delta.content);
          if (!rawText) return [];
          if (!activeStepId) {
            counter += 1;
            activeStepId = `thought_${counter}`;
            activeChars = 0;
          }
          const remaining = maxChars - activeChars;
          if (remaining <= 0) return [];
          const clipped = rawText.slice(0, remaining);
          activeChars += clipped.length;
          return [{ type: 'thought', stepId: activeStepId, delta: clipped }];
        }
      }

      if (rec.event_type === 'step.stop') {
        const closed = closeActive();
        return closed ? [closed] : [];
      }

      return [];
    },
    flush(): GenerateStreamEvent[] {
      const closed = closeActive();
      return closed ? [closed] : [];
    },
  };
}
