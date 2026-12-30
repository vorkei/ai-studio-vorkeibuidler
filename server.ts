import 'dotenv/config';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import {
  GenerateRequestSchema,
  MAX_GENERATE_BODY_BYTES,
  type GenerateRequestContract,
  type GenerateStreamEvent,
} from './shared/contracts/schemas.ts';
import { registerGitHubRoutes } from './server/githubRoutes.ts';
import { isAllowedGenerateOrigin } from './server/oauthHelpers.ts';
import { productionProblems, readModel, readPublicOrigin } from './server/config.ts';
import { securityHeaders } from './server/securityHeaders.ts';
import { makeError, readJsonBody, requireUser } from './server/http.ts';
import { log, logError } from './server/log.ts';
import { getServerStore, serverStoreKind } from './server/store.ts';
import {
  PRICED_MODEL,
  createUsageLimits,
  readUsageConfig,
  type Admission,
} from './server/usageLimits.ts';
import { answerRequest, prepareCall } from './server/answer.ts';
import type { GenerationOutcome } from './server/generation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const isMainEntry =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === __filename;

if (isMainEntry && IS_PROD) {
  const problems = productionProblems();
  if (problems.length > 0) {
    log('ERROR', `Server sa nespustil. Oprav nastavenia:\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
}

/** Proxies close a silent connection; a comment line keeps it open while the model is thinking. */
const heartbeatMs = () => Number(process.env.SSE_HEARTBEAT_MS) || 15_000;

let shuttingDown = false;
/** Ends the answers that are still running when the server has to stop. */
const runningAnswers = new Set<() => void>();
export const endRunningAnswers = () => runningAnswers.forEach(end => end());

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

/** A compressed event stream would wait in a buffer and the answer would arrive in one piece. */
function compressExceptStreams() {
  return compression({
    filter: (req, res) =>
      !String(res.getHeader('Content-Type')).startsWith('text/event-stream') && compression.filter(req, res),
  });
}

/** What an answer cost and how it ended. Never what was asked, by whom, or what was made. */
function logAnswer(data: GenerateRequestContract, { result, status, ms, htmlChars, lostParts, cost, tokens }: GenerationOutcome) {
  const usd = Math.round(cost / 100) / 10_000;
  const edit = Boolean(data.currentHtml?.trim());
  log('INFO', '[api/generate]', { result, status, ms, intent: data.intent, mode: data.mode, edit, htmlChars, lostParts, ...tokens, usd });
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
  const first = prepareCall(data);

  const usageConfig = readUsageConfig();
  const usageLimits = createUsageLimits(getServerStore(), usageConfig);
  let admission: Admission;
  try {
    admission = await usageLimits.admit(uid, first.reservation);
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
  const reservations = [admission.reservation];
  if (res.destroyed) {
    // The person left while the limits were being checked, so nothing is sent to Google.
    await usageLimits.release(reservations[0]).catch(err => logError('[api/generate]', err));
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

  let outcomes: GenerationOutcome[] = [];
  try {
    outcomes = await answerRequest({
      apiKey,
      data,
      first,
      signal: abortController.signal,
      send: event => sendSse(res, event),
      // The second try counts in the limits like any other request.
      buyRetry: async micros => {
        const more = await usageLimits.admit(uid, micros).catch(err => {
          logError('[api/generate] Úložisko limitov neodpovedá:', err);
          return null;
        });
        if (more?.ok) reservations.push(more.reservation);
        return more?.ok ?? false;
      },
      onOutcome: outcome => logAnswer(data, outcome),
    });
  } finally {
    clearInterval(heartbeat);
    runningAnswers.delete(stopForRestart);
    try {
      for (const [i, outcome] of outcomes.entries()) {
        if (outcome.refusedByGoogle) await usageLimits.release(reservations[i]);
        else await usageLimits.settle(reservations[i], outcome.cost);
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

/** Networks and chats show the picture of a shared link only when its address is whole. */
function withPublicAddress(html: string): string {
  const origin = readPublicOrigin();
  return origin ? html.replace('property="og:image" content="/', `property="og:image" content="${origin}/`) : html;
}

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
    res.type('html').send(withPublicAddress(fs.readFileSync(indexFile, 'utf8')));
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
    log('INFO', `VORKEI server beží na http://0.0.0.0:${PORT} (${IS_PROD ? 'produkcia' : 'vývoj'})`);
  });
  if (!IS_PROD) return;

  stopOnSignal(server);
  if (readModel() !== PRICED_MODEL) {
    log('WARNING', `GEMINI_MODEL nie je ${PRICED_MODEL}. Denný strop nákladov sa stále počíta podľa jeho cien.`);
  }
  if (serverStoreKind() === 'memory') {
    log('WARNING', 'SERVER_STORE=memory: limity a GitHub pripojenia platia iba pre tento jeden server a po reštarte sa stratia.');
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
