import { PRICED_MODEL, readUsageConfig } from './usageLimits.ts';

const PLACEHOLDERS = new Set(['MY_APP_URL', 'MY_GEMINI_API_KEY']);

const read = (env: NodeJS.ProcessEnv, name: string) => {
  const value = env[name]?.trim() ?? '';
  return PLACEHOLDERS.has(value) ? '' : value;
};

/** Origins that may show the app in a frame, such as AI Studio. The app itself always may. */
export function readFrameAncestors(env: NodeJS.ProcessEnv = process.env): string[] {
  const origins = read(env, 'FRAME_ANCESTORS').split(/[\s,]+/).filter(Boolean);
  for (const origin of origins) {
    if (!/^https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?$/i.test(origin)) {
      throw new Error('FRAME_ANCESTORS musí byť zoznam adries v tvare https://domena.sk oddelených čiarkou.');
    }
  }
  return origins;
}

/** The model that answers. Another one can cost more than the daily cost limit counts with. */
export function readModel(env: NodeJS.ProcessEnv = process.env): string {
  const model = read(env, 'GEMINI_MODEL') || PRICED_MODEL;
  if (!/^[a-z0-9][a-z0-9.-]{0,99}$/.test(model)) {
    throw new Error('GEMINI_MODEL musí byť názov modelu, napríklad gemini-helium.');
  }
  return model;
}

function isStrongSecret(secret: string): boolean {
  // 32 random bytes are 64 characters in hex and 43 in base64.
  const longEnough = /^[0-9a-f]+$/i.test(secret) ? secret.length >= 64 : secret.length >= 43;
  return longEnough && new Set(secret).size >= 6;
}

function isPublicUrl(value: string): boolean {
  try {
    const url = new URL(value);
    // Plain http only for a local trial of the production build.
    return url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost');
  } catch {
    return false;
  }
}

/** Where people open the app, for example https://vorkei.example, or nothing when it is not set. */
export function readPublicOrigin(env: NodeJS.ProcessEnv = process.env): string {
  const url = read(env, 'APP_URL');
  return isPublicUrl(url) ? new URL(url).origin : '';
}

/** What stops the server from running in production. The messages never contain the values. */
export function productionProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  const problems: string[] = [];
  if (!isPublicUrl(read(env, 'APP_URL'))) {
    problems.push('APP_URL chýba alebo to nie je verejná adresa aplikácie začínajúca https://.');
  }
  if (!isStrongSecret(read(env, 'SESSION_SECRET'))) {
    problems.push('SESSION_SECRET chýba alebo je slabý. Vytvor ho príkazom: openssl rand -hex 32');
  }
  if (!read(env, 'GEMINI_API_KEY')) {
    problems.push('GEMINI_API_KEY chýba.');
  }
  if (!['', 'firestore', 'memory'].includes(read(env, 'SERVER_STORE'))) {
    problems.push('SERVER_STORE môže byť iba firestore alebo memory.');
  }
  for (const check of [() => readUsageConfig(env), () => readFrameAncestors(env), () => readModel(env)]) {
    try {
      check();
    } catch (err) {
      problems.push(err instanceof Error ? err.message : 'Neplatné nastavenie.');
    }
  }
  return problems;
}
