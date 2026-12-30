import 'dotenv/config';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { GoogleGenAI } from '@google/genai';
import {
  GenerateRequestSchema,
  MAX_ACTIVITY_DETAIL_LENGTH,
  MAX_GENERATE_BODY_BYTES,
  MAX_MESSAGE_CONTENT_LENGTH,
  type ApiErrorResponse,
  type GenerateStreamEvent,
  type GenerationMode,
  type SubmitIntent,
} from './shared/contracts/schemas.ts';
import { registerGitHubRoutes } from './server/githubRoutes.ts';
import { isAllowedGenerateOrigin } from './server/oauthHelpers.ts';
import { productionProblems } from './server/config.ts';
import { securityHeaders } from './server/securityHeaders.ts';
import { logError, makeError, readJsonBody, requireUser } from './server/http.ts';
import { getServerStore, serverStoreKind } from './server/store.ts';
import {
  MAX_OUTPUT_TOKENS,
  createUsageLimits,
  estimateReservation,
  estimateStopped,
  readUsageConfig,
  usageCost,
  type Admission,
} from './server/usageLimits.ts';
import { createOutputMarkers, formatOutputMarkers, readGeneratedHtml } from './server/generatedHtml.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const isMainEntry =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === __filename;

if (isMainEntry && IS_PROD) {
  const problems = productionProblems();
  if (problems.length > 0) {
    console.error(`Server sa nespustil. Oprav nastavenia:\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
}

const MODEL_NAME = 'gemini-helium';

/** Proxies close a silent connection; a comment line keeps it open while the model is thinking. */
const heartbeatMs = () => Number(process.env.SSE_HEARTBEAT_MS) || 15_000;

let shuttingDown = false;
/** Ends the answers that are still running when the server has to stop. */
const runningAnswers = new Set<() => void>();
export const endRunningAnswers = () => runningAnswers.forEach(end => end());

const THINKING_BY_MODE: Record<GenerationMode, 'low' | 'medium' | 'high'> = {
  fast: 'low',
  balanced: 'medium',
  deep: 'high',
};

/**
 * A quick brake per address, in this process only. It runs before the sign-in check, so strangers
 * cannot make the server write to the shared storage. The limits per account are in usageLimits.ts.
 */
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 20;
const rateBuckets = new Map<string, number[]>();

export function resetRateLimits(): void {
  rateBuckets.clear();
}

export function checkRateLimit(clientKey: string): boolean {
  const now = Date.now();
  const prev = rateBuckets.get(clientKey) ?? [];
  const active = prev.filter(ts => now - ts < RATE_WINDOW_MS);
  if (active.length >= RATE_MAX_REQUESTS) {
    rateBuckets.set(clientKey, active);
    return false;
  }
  active.push(now);
  rateBuckets.set(clientKey, active);
  if (rateBuckets.size > 500) {
    for (const [key, timestamps] of rateBuckets.entries()) {
      const kept = timestamps.filter(ts => now - ts < RATE_WINDOW_MS);
      if (kept.length === 0) rateBuckets.delete(key);
      else rateBuckets.set(key, kept);
    }
  }
  return true;
}

function humanizeZodMessage(path: ReadonlyArray<PropertyKey>, message: string): string {
  if (/^Invalid input:/i.test(message)) {
    const field = path.length > 0 ? path.map(String).join('.') : 'vstup';
    return `Chýba alebo má neplatný formát pole „${field}“.`;
  }
  return message;
}

function formatZodFieldErrors(issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of issues) {
    const key = issue.path.length > 0 ? issue.path.map(String).join('.') : 'root';
    if (!result[key]) {
      result[key] = humanizeZodMessage(issue.path, issue.message);
    }
  }
  return result;
}

function sendSse(res: Response, event: GenerateStreamEvent): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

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

function extractTitle(html: string): string | undefined {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!match) return undefined;
  const raw = match[1].replace(/\s+/g, ' ').trim();
  if (!raw || raw.length > 80) return undefined;
  return raw;
}

export function buildSystemInstruction(hasCurrentHtml: boolean, intent: SubmitIntent): string {
  if (intent === 'plan') {
    const planLines = [
      'Si skúsený frontend architekt pre nástroj VORKEI.',
      'Vždy odpovedaj v slovenčine.',
      'REŽIM PLÁNOVANIA (BEZ ZMENY KÓDU):',
      '- Tvojou jedinou úlohou je pripraviť stručný, jasný a akčný plán riešenia priamo do chatu.',
      '- Popíš: (1) cieľ úpravy alebo novej obrazovky, (2) navrhované rozloženie / sekcie, (3) kľúčové interaktívne prvky a (4) konkrétne kroky realizácie.',
      '- Použi prehľadné odrážky alebo krátke sekcie v markdown formáte.',
      '- NIKDY nevypisuj oddeľovače, kompletné HTML dokumenty (<!doctype html>, <html>) ani dlhé bloky kódu.',
      '- Ak je požiadavka nejasná, navrhni rozumné predvolené riešenie a uveď 1–2 voliteľné doplňujúce otázky na koniec.',
    ];
    if (hasCurrentHtml) {
      planLines.push(
        '- Používateľ už má existujúcu aplikáciu (`currentHtml`). V pláne zohľadni jej aktuálnu štruktúru a uveď, ktoré časti zostanú zachované a čo presne sa zmení.',
      );
    }
    return planLines.join('\n');
  }

  const base = [
    'Si skúsený frontend architekt pre nástroj VORKEI.',
    'Vždy odpovedaj v slovenčine (text vysvetlenia aj viditeľné texty v aplikácii).',
  ];

  if (intent === 'auto') {
    base.push(
      'AUTOMATICKÝ REŽIM:',
      '- Ak sa používateľ iba pýta otázku, žiada analýzu, odporúčanie alebo plán bez zadania upraviť/vytvoriť kód, odpovedaj iba čistým slovenským textom/plánom bez oddeľovača a bez HTML.',
      `- Ak používateľ žiada vytvoriť, navrhnúť, upraviť alebo opraviť aplikáciu, použi presný dvojfázový formát nižšie.`,
    );
  }

  base.push(
    'Formát výstupu pre generovanie alebo úpravu kódu je prísne dvojfázový:',
    `1. Najprv napíš stručné, prirodzené vysvetlenie pre používateľa (1 až 3 krátke vety, bez HTML značiek a bez markdown kódových blokov).`,
    '2. Potom na novom riadku vypíš presný začiatočný oddeľovač, ktorý je na konci správy používateľa.',
    '3. Hneď za oddeľovačom vypíš kompletný, samostatne funkčný HTML dokument začínajúci <!doctype html> až po </html>.',
    '4. Na úplný koniec na samostatnom riadku vypíš presný koncový oddeľovač z konca správy používateľa.',
    'Pravidlá pre vygenerované HTML:',
    '- Vlož všetko CSS do <style> a všetok JavaScript do <script> (žiadne neexistujúce lokálne súbory ani rozbité externé obrázky).',
    '- Dizajn musí byť čistý, responzívny (mobil od 360px, tablet aj desktop), kontrastný a prístupný (bez horizontálneho pretekania).',
    '- Použi výhradne zmysluplný slovenský obsah, funkčné interaktívne prvky a čistú typografiu.',
    '- Vyhni sa `alert()`, `confirm()` a `prompt()` — používaj vlastné modály alebo inline správy.',
    '- Nikdy neobaluj HTML do ```html blokov.',
  );

  if (hasCurrentHtml) {
    base.push(
      'REŽIM ITERATÍVNEJ ÚPRAVY:',
      '- Používateľ upravuje existujúcu aplikáciu (dostaneš aktuálne `currentHtml`).',
      '- Zachovaj všetky existujúce fungujúce sekcie, štýly, interaktivitu a štruktúru.',
      '- Zmeň iba tie časti, ktoré používateľ požaduje (alebo oprav chyby, na ktoré upozornil).',
      '- Výsledok musí byť opäť celý kompletný dokument <!doctype html>...</html>, nie iba úryvok ani diff.',
    );
  }

  return base.join('\n');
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

const FALLBACK_HTML_PATTERNS: RegExp[] = [
  /```html\s*\n?\s*<!doctype\s+html/i,
  /```html\s*\n?\s*<html[\s>]/i,
  /<!doctype\s+html/i,
  /<html[\s>]/i,
];

function findHtmlBoundary(
  buffer: string,
  startMarker: string,
): { markerIndex: number; skipLength: number } | null {
  const explicit = buffer.indexOf(startMarker);
  if (explicit !== -1) {
    return { markerIndex: explicit, skipLength: startMarker.length };
  }
  for (const pattern of FALLBACK_HTML_PATTERNS) {
    const match = pattern.exec(buffer);
    if (match) {
      return { markerIndex: match.index, skipLength: 0 };
    }
  }
  return null;
}

/** A compressed event stream would wait in a buffer and the answer would arrive in one piece. */
function compressExceptStreams() {
  return compression({
    filter: (req, res) =>
      !String(res.getHeader('Content-Type')).startsWith('text/event-stream') && compression.filter(req, res),
  });
}

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(securityHeaders(IS_PROD));
// Cloud Run keeps some addresses ending in "z" for itself, so outside monitoring can use /health.
app.get(['/healthz', '/health'], (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(shuttingDown ? 503 : 200).json({ ok: !shuttingDown });
});
app.use(compressExceptStreams());
app.use(cookieParser());
app.get('/api/usage', async (req: Request, res: Response) => {
  const uid = await requireUser(req, res, 'Prihlás sa, aby si videl zostatok na dnes.');
  if (!uid) return;
  res.setHeader('Cache-Control', 'no-store');
  try {
    res.json({ ok: true, data: await createUsageLimits(getServerStore(), readUsageConfig()).today(uid) });
  } catch (err) {
    logError('[api/usage]', err);
    res.status(503).json(makeError('INTERNAL_ERROR', 'Zostatok sa teraz nedá zistiť.', true));
  }
});

app.post('/api/generate', async (req: Request, res: Response) => {
  if (
    !isAllowedGenerateOrigin(
      req.get('origin'),
      req.get('host'),
      req.get('sec-fetch-site'),
    )
  ) {
    res.status(403).json(
      makeError(
        'UNAUTHORIZED',
        'Požiadavka z nepovoleného pôvodu bola odmietnutá.',
        false,
      ),
    );
    return;
  }

  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkRateLimit(clientIp)) {
    res.status(429).json(
      makeError(
        'RATE_LIMITED',
        'Posielaš príliš veľa požiadaviek naraz. Počkaj chvíľu a skús to znova.',
        true,
      ),
    );
    return;
  }

  // Only signed-in accounts may spend AI credit.
  const uid = await requireUser(
    req,
    res,
    'Na tvorbu s AI sa musíš prihlásiť. Prihlás sa znova a skús to ešte raz.',
  );
  if (!uid) return;
  // Only now, so that strangers cannot make the server read large bodies.
  if (!(await readJsonBody(req, res, MAX_GENERATE_BODY_BYTES))) return;
  const parsed = GenerateRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    const fieldErrors = formatZodFieldErrors(parsed.error.issues);
    const hasSizeIssue = parsed.error.issues.some(issue =>
      /limit|presahuje|maximálnu/i.test(issue.message),
    );
    res.status(hasSizeIssue ? 413 : 400).json(
      makeError(
        hasSizeIssue ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION_ERROR',
        parsed.error.issues[0]
          ? humanizeZodMessage(parsed.error.issues[0].path, parsed.error.issues[0].message)
          : 'Neplatné vstupné dáta pre generovanie.',
        false,
        fieldErrors,
      ),
    );
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    res.status(500).json(
      makeError(
        'INTERNAL_ERROR',
        'Chýba serverový kľúč GEMINI_API_KEY. Nastav ho v Settings > Secrets a reštartuj server.',
        false,
      ),
    );
    return;
  }

  const data = parsed.data;
  const intent: SubmitIntent = data.intent;
  const hasCurrentHtml = typeof data.currentHtml === 'string' && data.currentHtml.trim().length > 0;
  const thinkingLevel = THINKING_BY_MODE[data.mode];

  // Assemble multimodal input array strictly on the server.
  const inputParts: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: string; data: string }
  > = [];

  const textSections: string[] = [];
  if (data.projectTitle && data.projectTitle.trim()) {
    textSections.push(`Názov projektu: ${data.projectTitle.trim()}`);
  }
  if (data.history && data.history.length > 0) {
    const recent = data.history.slice(-8);
    textSections.push(
      'Predchádzajúca konverzácia:\n' +
        recent.map(turn => `${turn.role === 'user' ? 'Používateľ' : 'VORKEI'}: ${turn.content}`).join('\n'),
    );
  }
  if (hasCurrentHtml && data.currentHtml) {
    textSections.push(`Aktuálne HTML aplikácie (currentHtml):\n${data.currentHtml}`);
  }

  for (const att of data.attachments) {
    if (att.kind === 'text' && att.textContent) {
      textSections.push(`[Textová príloha: ${att.name}]\n${att.textContent}`);
    }
  }

  if (data.approvedPlan) {
    textSections.push(`Plán, ktorý používateľ schválil:\n${data.approvedPlan}`);
  }
  textSections.push(`Aktuálne zadanie používateľa:\n${data.prompt}`);
  inputParts.push({ type: 'text', text: textSections.join('\n\n') });

  for (const att of data.attachments) {
    if (att.kind === 'image' && att.dataBase64) {
      inputParts.push({
        type: 'image',
        mime_type: att.mimeType,
        data: att.dataBase64,
      });
    }
  }

  const markers = createOutputMarkers();
  if (intent !== 'plan') {
    inputParts.push({ type: 'text', text: formatOutputMarkers(markers) });
  }

  const systemInstruction = buildSystemInstruction(hasCurrentHtml, intent);
  const inputChars = inputParts.reduce(
    (sum, part) => sum + (part.type === 'text' ? part.text.length : 0),
    systemInstruction.length,
  );
  const imageCount = inputParts.filter(part => part.type === 'image').length;

  const usageConfig = readUsageConfig();
  const usageLimits = createUsageLimits(getServerStore(), usageConfig);
  let admission: Admission;
  try {
    admission = await usageLimits.admit(uid, estimateReservation(inputChars, imageCount));
  } catch (err) {
    logError('[api/generate] Úložisko limitov neodpovedá:', err);
    res.status(503).json(
      makeError('INTERNAL_ERROR', 'Tvorba s AI teraz nie je dostupná. Skús to o chvíľu znova.', true),
    );
    return;
  }
  if (!admission.ok) {
    const messages = {
      minute: 'Posielaš príliš veľa požiadaviek naraz. Počkaj chvíľu a skús to znova.',
      day: `Dnešný limit ${usageConfig.perDay} požiadaviek na AI si už vyčerpal. Skús to znova zajtra.`,
      cost: 'Dnešný spoločný limit tvorby s AI je vyčerpaný. Skús to znova zajtra.',
    };
    res.status(429).json(
      makeError('RATE_LIMITED', messages[admission.reason], admission.reason === 'minute'),
    );
    return;
  }
  const { reservation } = admission;
  if (res.destroyed) {
    // The person left while the limits were being checked, so nothing is sent to Google.
    await usageLimits.release(reservation).catch(err => logError('[api/generate]', err));
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  const abortController = new AbortController();
  const handleDisconnect = () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  };
  res.on('close', handleDisconnect);
  const stopForRestart = () => {
    sendSse(res, {
      type: 'error',
      error: makeError('INTERNAL_ERROR', 'Server sa práve reštartuje. Skús to o chvíľu znova.', true),
    });
    abortController.abort();
  };
  runningAnswers.add(stopForRestart);
  const heartbeat = setInterval(() => {
    if (!res.writableEnded && !res.destroyed) res.write(': ping\n\n');
  }, heartbeatMs());

  sendSse(res, { type: 'phase', phase: 'text' });

  // What the call cost: finished parts report it, an unfinished part is estimated.
  let reportedCost = 0;
  let receivedChars = 0;
  let partOpen = true;
  let created = false;
  let refusedByGoogle = false;

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const stream = await ai.interactions.create({
      model: MODEL_NAME,
      input: inputParts,
      system_instruction: systemInstruction,
      generation_config: {
        thinking_level: thinkingLevel,
        thinking_summaries: 'auto',
        max_output_tokens: MAX_OUTPUT_TOKENS,
      },
      store: false,
      stream: true,
    }, { signal: abortController.signal });

    const thoughtTracker = createThoughtStreamTracker();
    let phase: 'text' | 'code' = 'text';
    let textBuffer = '';
    let htmlBuffer = '';
    let emittedTextLength = 0;
    let suppressedPlanHtml = false;
    // Only the last `interaction.completed` counts: the SDK continues long answers on its own and
    // sends one for every part. A stream that just stops leaves this empty.
    let finalStatus = '';

    // Hold back enough trailing chars so partial markers never leak into assistant chat text.
    const HOLD_BACK_CHARS = markers.start.length + 16;

    for await (const event of stream) {
      if (abortController.signal.aborted) break;

      const thoughtEvents = thoughtTracker.handleEvent(event);
      for (const te of thoughtEvents) {
        if (te.type === 'thought') receivedChars += te.delta.length;
        sendSse(res, te);
      }

      if (event.event_type === 'interaction.created') {
        finalStatus = '';
        created = true;
        partOpen = true;
      } else if (event.event_type === 'interaction.completed') {
        finalStatus = event.interaction.status;
        const cost = usageCost(event.interaction.usage);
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
          sendSse(res, closed);
        }
        const chunk = event.delta.text;
        receivedChars += chunk.length;

        if (intent === 'plan') {
          if (suppressedPlanHtml) continue;
          textBuffer += chunk;
          const boundary = findHtmlBoundary(textBuffer, markers.start);
          if (boundary) {
            const before = textBuffer.slice(0, boundary.markerIndex).trimEnd();
            if (before.length > 0) {
              emittedTextLength += before.length;
              sendSse(res, { type: 'text', delta: before });
            }
            textBuffer = '';
            suppressedPlanHtml = true;
          } else if (textBuffer.length > HOLD_BACK_CHARS) {
            const safeSlice = textBuffer.slice(0, textBuffer.length - HOLD_BACK_CHARS);
            textBuffer = textBuffer.slice(textBuffer.length - HOLD_BACK_CHARS);
            emittedTextLength += safeSlice.length;
            sendSse(res, { type: 'text', delta: safeSlice });
          }
          continue;
        }

        if (phase === 'text') {
          textBuffer += chunk;
          const boundary = findHtmlBoundary(textBuffer, markers.start);
          if (boundary) {
            const before = textBuffer.slice(0, boundary.markerIndex).trimEnd();
            if (before.length > 0) {
              emittedTextLength += before.length;
              sendSse(res, { type: 'text', delta: before });
            }
            phase = 'code';
            htmlBuffer = textBuffer.slice(boundary.markerIndex + boundary.skipLength);
            textBuffer = '';
            sendSse(res, { type: 'phase', phase: 'code' });
          } else if (textBuffer.length > HOLD_BACK_CHARS) {
            const safeSlice = textBuffer.slice(0, textBuffer.length - HOLD_BACK_CHARS);
            textBuffer = textBuffer.slice(textBuffer.length - HOLD_BACK_CHARS);
            emittedTextLength += safeSlice.length;
            sendSse(res, { type: 'text', delta: safeSlice });
          }
        } else {
          htmlBuffer += chunk;
        }
      }
    }

    if (abortController.signal.aborted) {
      return;
    }

    for (const closed of thoughtTracker.flush()) {
      sendSse(res, closed);
    }

    if (phase === 'text' && textBuffer.length > 0) {
      const boundary = findHtmlBoundary(textBuffer, markers.start);
      if (boundary) {
        const before = textBuffer.slice(0, boundary.markerIndex).trimEnd();
        if (before.length > 0) {
          emittedTextLength += before.length;
          sendSse(res, { type: 'text', delta: before });
        }
        if (intent !== 'plan') {
          phase = 'code';
          htmlBuffer = textBuffer.slice(boundary.markerIndex + boundary.skipLength);
          sendSse(res, { type: 'phase', phase: 'code' });
        }
        textBuffer = '';
      } else {
        emittedTextLength += textBuffer.length;
        sendSse(res, { type: 'text', delta: textBuffer });
        textBuffer = '';
      }
    }

    const refuse = (reason: string, message: string) => {
      console.warn(`[api/generate] Odpoveď odmietnutá: ${reason}`);
      sendSse(res, { type: 'error', error: makeError('INTERNAL_ERROR', message, true) });
    };
    if (finalStatus !== 'completed') {
      refuse(
        finalStatus || 'spojenie sa skončilo bez výsledku',
        finalStatus === 'incomplete'
          ? 'Odpoveď bola príliš dlhá a AI ju nedokončila. Skús zadanie zjednodušiť alebo rozdeliť.'
          : 'AI odpoveď nedokončila. Skús to znova.',
      );
      return;
    }

    if (emittedTextLength > MAX_MESSAGE_CONTENT_LENGTH) {
      refuse('text je príliš dlhý', 'AI napísala príliš dlhý text namiesto aplikácie. Skús to znova.');
      return;
    }

    const generated = phase === 'code' ? readGeneratedHtml(htmlBuffer, markers.end) : null;
    if (generated && !generated.ok) {
      refuse(generated.reason, 'AI vrátila neúplnú alebo chybnú stránku. Skús to znova.');
      return;
    }
    const cleanedHtml = generated?.html ?? '';
    const hasHtml = cleanedHtml !== '';

    if (hasHtml) {
      const suggestedTitle = extractTitle(cleanedHtml);
      sendSse(res, {
        type: 'html',
        html: cleanedHtml,
        ...(suggestedTitle ? { suggestedTitle } : {}),
      });
    } else if (emittedTextLength === 0) {
      sendSse(res, {
        type: 'error',
        error: makeError(
          'INTERNAL_ERROR',
          'Model nevrátil žiadny obsah. Skús zadanie mierne spresniť.',
          true,
        ),
      });
      return;
    }

    sendSse(res, {
      type: 'done',
      hasHtml,
      summary: hasHtml
        ? 'Návrh aplikácie je pripravený v náhľade.'
        : intent === 'plan'
          ? 'Plán je pripravený bez zmeny kódu.'
          : 'Odpoveď je dokončená bez novej verzie HTML.',
    });
  } catch (err) {
    if (abortController.signal.aborted) {
      return;
    }
    logError('[api/generate] Chyba pri volaní Gemini API:', err);
    refusedByGoogle = !created;
    sendSse(res, { type: 'error', error: classifyUpstreamError(err) });
  } finally {
    clearInterval(heartbeat);
    runningAnswers.delete(stopForRestart);
    try {
      if (refusedByGoogle) await usageLimits.release(reservation);
      else {
        const unfinished = partOpen ? estimateStopped(inputChars, imageCount, receivedChars) : 0;
        await usageLimits.settle(reservation, reportedCost + unfinished);
      }
    } catch (err) {
      // The reserved price stays counted, so the daily limit still holds.
      logError('[api/generate] Cena sa nedala zapísať:', err);
    }
    if (!res.writableEnded) res.end();
    res.off('close', handleDisconnect);
  }
});

registerGitHubRoutes(app);

app.use('/api', (_req: Request, res: Response) => {
  const message = 'Táto adresa API neexistuje.';
  res.status(404).json({ ...makeError('VALIDATION_ERROR', message, false), error: message });
});

/** Serves the built app. A missing file is a 404, any other address opens the app itself. */
export function registerFallbackRoutes(site: Express, distDir: string): void {
  site.use(compressExceptStreams());
  site.use(
    express.static(distDir, {
      index: false,
      setHeaders(res, filePath) {
        if (filePath.endsWith(`${path.sep}index.html`) || filePath.endsWith(`${path.sep}sw.js`)) {
          res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }),
  );
  site.use((req: Request, res: Response) => {
    const isPage = !req.path.startsWith('/assets/') && !path.basename(req.path).includes('.');
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !isPage) {
      res.status(404).type('text').send('Súbor neexistuje.');
      return;
    }
    const indexFile = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexFile)) {
      res.status(404).type('text').send('Aplikácia nie je zostavená (chýba dist/index.html).');
      return;
    }
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.sendFile(indexFile);
  });
}

/** Anything unexpected: the person gets a plain message and the log only the kind of the error. */
function handleUnexpectedError(err: unknown, req: Request, res: Response, next: NextFunction): void {
  logError(`[${req.method}]`, err);
  if (res.headersSent) {
    next(err);
    return;
  }
  res.status(500).json(makeError('INTERNAL_ERROR', 'Na serveri nastala chyba. Skús to o chvíľu znova.', true));
}

/** Cloud Run ends the process 10 seconds after SIGTERM. */
const STOP_ANSWERS_AFTER_MS = 7_000;
const EXIT_AFTER_MS = 9_000;

function stopOnSignal(server: http.Server): void {
  const stop = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    server.close(() => process.exit(0));
    // An open connection without a request would hold the server until it times out.
    setInterval(() => server.closeIdleConnections(), 200);
    setTimeout(endRunningAnswers, STOP_ANSWERS_AFTER_MS);
    setTimeout(() => process.exit(0), EXIT_AFTER_MS);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

async function startServer(): Promise<void> {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    registerFallbackRoutes(app, path.resolve(__dirname, 'dist'));
  }
  app.use(handleUnexpectedError);

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`VORKEI server beží na http://0.0.0.0:${PORT} (${IS_PROD ? 'produkcia' : 'vývoj'})`);
  });
  if (!IS_PROD) return;

  stopOnSignal(server);
  if (serverStoreKind() === 'memory') {
    console.warn('SERVER_STORE=memory: limity a GitHub pripojenia platia iba pre tento jeden server a po reštarte sa stratia.');
    return;
  }
  try {
    await getServerStore().get('startup');
  } catch (err) {
    logError(
      'Server nemá prístup k Firestore, tvorba s AI ani GitHub nebudú fungovať. Pridaj účtu servera rolu roles/datastore.user. Dôvod:',
      err,
    );
  }
}

if (isMainEntry) {
  void startServer();
}
