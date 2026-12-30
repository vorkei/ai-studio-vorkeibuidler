import type { GenerateRequestContract, GenerateStreamEvent } from '../shared/contracts/schemas.ts';
import { htmlToProtect } from './appStructure.ts';
import { createOutputMarkers } from './generatedHtml.ts';
import { PATCH_FAILED, runGeneration, type GenerationOutcome } from './generation.ts';
import { buildModelRequest } from './modelRequest.ts';
import { estimateReservation } from './usageLimits.ts';

export function prepareCall(data: GenerateRequestContract, failed?: { reason: string; answer: string }) {
  const markers = createOutputMarkers();
  const model = buildModelRequest(data, markers, failed);
  return { markers, model, reservation: estimateReservation(model.inputChars, model.imageCount) };
}
export type PreparedCall = ReturnType<typeof prepareCall>;

export interface AnswerInput {
  apiKey: string;
  data: GenerateRequestContract;
  first: PreparedCall;
  signal: AbortSignal;
  send: (event: GenerateStreamEvent) => void;
  /** Pays for one more call in advance; false when the limits do not allow it. */
  buyRetry: (reservation: number) => Promise<boolean>;
  onOutcome?: (outcome: GenerationOutcome) => void;
}

/**
 * The whole answer to one request: one call, and one more when AI could not place its changes exactly.
 * Returns what every call cost, in the order they were paid for.
 */
export async function answerRequest({
  apiKey,
  data,
  first,
  signal,
  send,
  buyRetry,
  onOutcome,
}: AnswerInput): Promise<GenerationOutcome[]> {
  const shared = { apiKey, intent: data.intent, protect: htmlToProtect(data), signal };
  const outcome = await runGeneration({ ...shared, ...first, mayRetry: true, send });
  onOutcome?.(outcome);
  if (!outcome.unusable || signal.aborted) return [outcome];

  const second = prepareCall(data, outcome.unusable);
  if (!(await buyRetry(second.reservation))) {
    send({ type: 'error', error: PATCH_FAILED });
    return [outcome];
  }
  const repeated = await runGeneration({
    ...shared,
    ...second,
    mayRetry: false,
    // The person has already read the sentence about the change.
    send: event => {
      if (event.type === 'done' && !event.hasHtml) send({ type: 'error', error: PATCH_FAILED });
      else if (event.type !== 'text' && event.type !== 'phase') send(event);
    },
  });
  onOutcome?.(repeated);
  return [outcome, repeated];
}
