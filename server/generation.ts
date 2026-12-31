import { GoogleGenAI } from '@google/genai';
import {
  MAX_MESSAGE_CONTENT_LENGTH,
  type ApiErrorResponse,
  type GenerateStreamEvent,
  type SubmitIntent,
} from '../shared/contracts/schemas.ts';
import { findHtmlBoundary, type OutputMarkers } from './generatedHtml.ts';
import { readAnswer } from './patch.ts';
import { findLostParts } from './appStructure.ts';
import { makeError } from './http.ts';
import { log, logError } from './log.ts';
import type { ModelRequest } from './modelRequest.ts';
import { createThoughtStreamTracker } from './thoughts.ts';
import { estimateStopped, usageCost } from './usageLimits.ts';

/** What follows the colon can quote the page, so it stays out of the log. */
const withoutDetail = (reason: string) => reason.split(':')[0];

function extractTitle(html: string): string | undefined {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!match) return undefined;
  const raw = match[1].replace(/\s+/g, ' ').trim();
  if (!raw || raw.length > 80) return undefined;
  return raw;
}

function classifyUpstreamError(err: unknown): ApiErrorResponse {
  const anyErr = err as { status?: number; code?: string | number; message?: string };
  const status = typeof anyErr?.status === 'number' ? anyErr.status : undefined;
  const rawMessage = typeof anyErr?.message === 'string' ? anyErr.message : '';

  if (status === 429 || /rate.?limit|quota|resource.?exhausted/i.test(rawMessage)) {
    return makeError(
      'RATE_LIMITED',
      'Limit požiadaviek pre AI službu bol dočasne dosiahnutý. Skús to o chvíľu znova.',
      true,
    );
  }
  if (status === 401 || status === 403 || /api.?key|unauthorized|permission/i.test(rawMessage)) {
    return makeError(
      'UNAUTHORIZED',
      'Server nemá platný kľúč GEMINI_API_KEY. Skontroluj nastavenie v Settings > Secrets.',
      false,
    );
  }
  if (status === 400 || /invalid.?argument|bad.?request/i.test(rawMessage)) {
    return makeError(
      'VALIDATION_ERROR',
      'Požiadavka obsahovala nepodporované dáta alebo prílohu.',
      false,
    );
  }
  return makeError(
    'INTERNAL_ERROR',
    'Generovanie cez AI službu sa nepodarilo dokončiť. Skús to znova.',
    true,
  );
}

export const PATCH_FAILED = makeError(
  'INTERNAL_ERROR',
  'AI nevedela zmenu presne umiestniť, preto ostala predošlá verzia. Skús zadanie napísať konkrétnejšie.',
  true,
);

export interface GenerationOutcome {
  /** The changes could not be placed and nobody has told the person yet: the caller may try once more. */
  unusable?: { reason: string; answer: string };
  /** In millionths of a dollar: finished parts report it, an unfinished part is estimated. */
  cost: number;
  /** Google did not accept the call, so it costs nothing. */
  refusedByGoogle: boolean;
  result: 'ok' | 'stopped' | 'timeout' | 'refused' | 'failed';
  /** The last status Google sent; empty when it sent none. */
  status: string;
  htmlChars: number;
  /** The edit dropped something that nobody asked to remove. */
  lostParts: boolean;
  ms: number;
  /** Only what Google reported. */
  tokens: { input: number; cached: number; output: number; thought: number };
}

export interface GenerationInput {
  apiKey: string;
  intent: SubmitIntent;
  markers: OutputMarkers;
  model: ModelRequest;
  /** The version whose parts must not disappear; see `htmlToProtect`. */
  protect: string | null;
  /** False for the second try, whose failure is final. */
  mayRetry: boolean;
  signal: AbortSignal;
  send: (event: GenerateStreamEvent) => void;
}

/** The SDK alone would try five times, and every accepted call costs money. */
const MAX_RETRIES = 1;

/** Generous on purpose: a long answer with deep thinking is slow, but it is never silent for long. */
const silenceMs = () => Number(process.env.MODEL_SILENCE_MS) || 180_000;
const timeoutMs = () => Number(process.env.MODEL_TIMEOUT_MS) || 15 * 60_000;

/** One answer of the model from the call to a checked page. Every problem ends as an `error` event. */
export async function runGeneration({
  apiKey,
  intent,
  markers,
  model,
  protect,
  mayRetry,
  signal: stopSignal,
  send,
}: GenerationInput): Promise<GenerationOutcome> {
  let reportedCost = 0;
  let receivedChars = 0;
  let partOpen = true;
  let created = false;
  let refusedByGoogle = false;
  const tokens = { input: 0, cached: 0, output: 0, thought: 0 };
  const startedAt = performance.now();
  let result: GenerationOutcome['result'] = 'failed';
  let htmlChars = 0;
  let lostParts = false;
  // Only the last `interaction.completed` counts: the SDK continues long answers on its own and
  // sends one for every part. A stream that just stops leaves this empty.
  let finalStatus = '';
  const outcome = (): GenerationOutcome => ({
    refusedByGoogle,
    result: stopSignal.aborted ? 'stopped' : result,
    status: finalStatus,
    htmlChars,
    lostParts,
    ms: Math.round(performance.now() - startedAt),
    tokens,
    cost: refusedByGoogle ? 0 : reportedCost + (partOpen ? estimateStopped(model.inputChars, model.imageCount, receivedChars) : 0),
  });

  const late = new AbortController();
  const giveUp = () => late.abort();
  const total = setTimeout(giveUp, timeoutMs());
  let silence = setTimeout(giveUp, silenceMs());
  const signal = AbortSignal.any([stopSignal, late.signal]);
  const outOfTime = (): GenerationOutcome => {
    if (stopSignal.aborted) return outcome();
    result = 'timeout';
    send({ type: 'error', error: makeError('INTERNAL_ERROR', 'AI neodpovedala včas. Skús to znova.', true) });
    return outcome();
  };

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const stream = await ai.interactions.create(model.request, { signal, maxRetries: MAX_RETRIES });

    const thoughtTracker = createThoughtStreamTracker();
    let phase: 'text' | 'code' = 'text';
    let textBuffer = '';
    let htmlBuffer = '';
    let emittedTextLength = 0;
    let suppressedPlanHtml = false;
    // Hold back enough trailing chars so partial markers never leak into assistant chat text.
    const HOLD_BACK_CHARS = markers.start.length + 16;

    for await (const event of stream) {
      if (signal.aborted) break;
      clearTimeout(silence);
      silence = setTimeout(giveUp, silenceMs());

      const thoughtEvents = thoughtTracker.handleEvent(event);
      for (const te of thoughtEvents) {
        if (te.type === 'thought') receivedChars += te.delta.length;
        send(te);
      }

      if (event.event_type === 'interaction.created') {
        finalStatus = '';
        created = true;
        partOpen = true;
      } else if (event.event_type === 'interaction.completed') {
        finalStatus = event.interaction.status;
        const { usage } = event.interaction;
        tokens.input += usage?.total_input_tokens ?? 0;
        tokens.cached += usage?.total_cached_tokens ?? 0;
        tokens.output += usage?.total_output_tokens ?? 0;
        tokens.thought += usage?.total_thought_tokens ?? 0;
        const cost = usageCost(usage);
        if (cost !== null) {
          reportedCost += cost;
          receivedChars = 0;
          partOpen = false;
        }
      } else if (event.event_type === 'error') {
        finalStatus = 'failed';
      }

      if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
        for (const closed of thoughtTracker.flush()) {
          send(closed);
        }
        const chunk = event.delta.text;
        receivedChars += chunk.length;

        if (intent === 'plan') {
          if (suppressedPlanHtml) continue;
          textBuffer += chunk;
          const boundary = findHtmlBoundary(textBuffer, markers.start, markers.search);
          if (boundary) {
            const before = textBuffer.slice(0, boundary.markerIndex).trimEnd();
            if (before.length > 0) {
              emittedTextLength += before.length;
              send({ type: 'text', delta: before });
            }
            textBuffer = '';
            suppressedPlanHtml = true;
          } else if (textBuffer.length > HOLD_BACK_CHARS) {
            const safeSlice = textBuffer.slice(0, textBuffer.length - HOLD_BACK_CHARS);
            textBuffer = textBuffer.slice(textBuffer.length - HOLD_BACK_CHARS);
            emittedTextLength += safeSlice.length;
            send({ type: 'text', delta: safeSlice });
          }
          continue;
        }

        if (phase === 'text') {
          textBuffer += chunk;
          const boundary = findHtmlBoundary(textBuffer, markers.start, markers.search);
          if (boundary) {
            const before = textBuffer.slice(0, boundary.markerIndex).trimEnd();
            if (before.length > 0) {
              emittedTextLength += before.length;
              send({ type: 'text', delta: before });
            }
            phase = 'code';
            htmlBuffer = textBuffer.slice(boundary.markerIndex + boundary.skipLength);
            textBuffer = '';
            send({ type: 'phase', phase: 'code' });
          } else if (textBuffer.length > HOLD_BACK_CHARS) {
            const safeSlice = textBuffer.slice(0, textBuffer.length - HOLD_BACK_CHARS);
            textBuffer = textBuffer.slice(textBuffer.length - HOLD_BACK_CHARS);
            emittedTextLength += safeSlice.length;
            send({ type: 'text', delta: safeSlice });
          }
        } else {
          htmlBuffer += chunk;
        }
      }
    }

    if (signal.aborted) return outOfTime();

    for (const closed of thoughtTracker.flush()) {
      send(closed);
    }

    if (phase === 'text' && textBuffer.length > 0) {
      const boundary = findHtmlBoundary(textBuffer, markers.start, markers.search);
      if (boundary) {
        const before = textBuffer.slice(0, boundary.markerIndex).trimEnd();
        if (before.length > 0) {
          emittedTextLength += before.length;
          send({ type: 'text', delta: before });
        }
        if (intent !== 'plan') {
          phase = 'code';
          htmlBuffer = textBuffer.slice(boundary.markerIndex + boundary.skipLength);
          send({ type: 'phase', phase: 'code' });
        }
        textBuffer = '';
      } else {
        emittedTextLength += textBuffer.length;
        send({ type: 'text', delta: textBuffer });
        textBuffer = '';
      }
    }

    const refuse = (reason: string, message: string) => {
      result = 'refused';
      log('WARNING', '[api/generate] Odpoveď odmietnutá', { reason: withoutDetail(reason) });
      send({ type: 'error', error: makeError('INTERNAL_ERROR', message, true) });
    };
    if (finalStatus !== 'completed') {
      refuse(
        finalStatus || 'spojenie sa skončilo bez výsledku',
        finalStatus === 'incomplete'
          ? 'Odpoveď bola príliš dlhá a AI ju nedokončila. Skús zadanie zjednodušiť alebo rozdeliť.'
          : 'AI odpoveď nedokončila. Skús to znova.',
      );
      return outcome();
    }

    if (emittedTextLength > MAX_MESSAGE_CONTENT_LENGTH) {
      refuse('text je príliš dlhý', 'AI napísala príliš dlhý text namiesto aplikácie. Skús to znova.');
      return outcome();
    }

    const generated = phase === 'code' ? readAnswer(model.source, htmlBuffer, markers, protect === null) : null;
    if (generated && !generated.ok && model.source?.patch) {
      if (mayRetry) {
        result = 'refused';
        log('WARNING', '[api/generate] Zmeny sa nedali použiť', { reason: withoutDetail(generated.reason) });
        const answer = htmlBuffer.split(markers.end)[0].trim().slice(0, 20_000);
        return { ...outcome(), unusable: { reason: generated.reason, answer } };
      }
      refuse(generated.reason, PATCH_FAILED.message);
      return outcome();
    }
    if (generated && !generated.ok) {
      refuse(generated.reason, 'AI vrátila neúplnú alebo chybnú stránku. Skús to znova.');
      return outcome();
    }
    const cleanedHtml = generated?.html ?? '';
    const hasHtml = cleanedHtml !== '';

    if (hasHtml) {
      const suggestedTitle = extractTitle(cleanedHtml);
      htmlChars = cleanedHtml.length;
      send({
        type: 'html',
        html: cleanedHtml,
        ...(suggestedTitle ? { suggestedTitle } : {}),
      });
    } else if (emittedTextLength === 0) {
      send({
        type: 'error',
        error: makeError(
          'INTERNAL_ERROR',
          'Model nevrátil žiadny obsah. Skús zadanie mierne spresniť.',
          true,
        ),
      });
      return outcome();
    }

    result = 'ok';
    const lost = protect && hasHtml ? findLostParts(protect, cleanedHtml) : null;
    lostParts = lost !== null;
    send({
      type: 'done',
      hasHtml,
      ...(lost ? { lost } : {}),
      summary: hasHtml
        ? 'Návrh aplikácie je pripravený v náhľade.'
        : intent === 'plan'
          ? 'Plán je pripravený bez zmeny kódu.'
          : 'Odpoveď je dokončená bez novej verzie HTML.',
    });
  } catch (err) {
    if (signal.aborted) return outOfTime();
    logError('[api/generate] Chyba pri volaní Gemini API:', err);
    refusedByGoogle = !created;
    send({ type: 'error', error: classifyUpstreamError(err) });
  } finally {
    clearTimeout(total);
    clearTimeout(silence);
  }
  return outcome();
}
