import crypto from 'node:crypto';
import type { Decision, ServerStore, StoredDoc } from './store.ts';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export const PRICED_MODEL = 'gemini-helium';

/**
 * PRICED_MODEL, paid standard tier, in millionths of a dollar per token.
 * Source: https://ai.google.dev/gemini-api/docs/pricing (30. 12. 2026).
 */
const PRICE = { input: 1.5, cachedInput: 0.075, output: 7.5 };

/** Google recommends at least this much, because thinking counts towards it. */
export const MAX_OUTPUT_TOKENS = 65_536;

export interface UsageConfig {
  perMinute: number;
  perDay: number;
  dailyCostUsd: number;
}

function readLimit(env: NodeJS.ProcessEnv, name: string, fallback: number, whole: boolean): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || (whole && !Number.isInteger(value))) {
    throw new Error(`${name} musí byť ${whole ? 'celé ' : ''}nezáporné číslo.`);
  }
  return value;
}

export function readUsageConfig(env: NodeJS.ProcessEnv = process.env): UsageConfig {
  return {
    perMinute: 20,
    perDay: readLimit(env, 'DAILY_REQUESTS_PER_ACCOUNT', 50, true),
    dailyCostUsd: readLimit(env, 'DAILY_COST_LIMIT_USD', 10, false),
  };
}

export interface TokenUsage {
  total_input_tokens?: number;
  total_cached_tokens?: number;
  total_output_tokens?: number;
  total_thought_tokens?: number;
}

/** Price of one finished answer in millionths of a dollar, or null when Google did not report it. */
export function usageCost(usage: TokenUsage | undefined): number | null {
  if (!usage) return null;
  const cached = usage.total_cached_tokens ?? 0;
  const input = Math.max(0, (usage.total_input_tokens ?? 0) - cached);
  // The types do not say whether the output count includes thinking, so both are counted.
  const output = (usage.total_output_tokens ?? 0) + (usage.total_thought_tokens ?? 0);
  return Math.ceil(input * PRICE.input + cached * PRICE.cachedInput + output * PRICE.output);
}

/** Estimates, not values from Google: one token for two characters, and a generous size for a picture. */
const CHARS_PER_TOKEN = 2;
const TOKENS_PER_IMAGE = 3_000;
const HIDDEN_THINKING_TOKENS = 16_384;

const inputCost = (inputChars: number, images: number) =>
  (inputChars / CHARS_PER_TOKEN + images * TOKENS_PER_IMAGE) * PRICE.input;

/** The most that one call can cost; this is set aside before the call. */
export function estimateReservation(inputChars: number, images: number): number {
  return Math.ceil(inputCost(inputChars, images) + MAX_OUTPUT_TOKENS * PRICE.output);
}

/** A stopped call reports no usage. Its price is estimated from what had already arrived. */
export function estimateStopped(inputChars: number, images: number, receivedChars: number): number {
  const output = Math.min(MAX_OUTPUT_TOKENS, receivedChars / CHARS_PER_TOKEN + HIDDEN_THINKING_TOKENS);
  return Math.ceil(inputCost(inputChars, images) + output * PRICE.output);
}

export interface Reservation {
  accountKey: string;
  costKey: string;
  day: string;
  micros: number;
}

export type Admission =
  | { ok: true; reservation: Reservation }
  | { ok: false; reason: 'minute' | 'day' | 'cost' };

const count = (doc: StoredDoc | null, field: string) => Number(doc?.[field] ?? 0);

/**
 * Limits shared by all running servers. The check and the count happen in one transaction, so
 * parallel requests cannot pass together. Days change at midnight UTC.
 */
export function createUsageLimits(store: ServerStore, config: UsageConfig, now: () => number = Date.now) {
  const costCap = config.dailyCostUsd * 1_000_000;
  const accountKeyOf = (uid: string) => `usage:${crypto.createHash('sha256').update(uid).digest('hex')}`;

  return {
    /** What the account can still use today. */
    async today(uid: string): Promise<{ limit: number; remaining: number; resetsAt: number }> {
      const at = now();
      const account = await store.get(accountKeyOf(uid));
      const used = account?.['day'] === new Date(at).toISOString().slice(0, 10) ? count(account, 'requests') : 0;
      return {
        limit: config.perDay,
        remaining: Math.max(0, config.perDay - used),
        resetsAt: (Math.floor(at / DAY_MS) + 1) * DAY_MS,
      };
    },

    admit(uid: string, micros: number): Promise<Admission> {
      const at = now();
      const day = new Date(at).toISOString().slice(0, 10);
      const accountKey = accountKeyOf(uid);
      const costKey = `cost:${day}`;
      return store.transact([accountKey, costKey], ([account, cost]): Decision<Admission> => {
        const recent = (Array.isArray(account?.['recent']) ? account['recent'] : []).filter(
          time => at - time < MINUTE_MS,
        );
        const today = account?.['day'] === day ? count(account, 'requests') : 0;
        const spent = count(cost, 'micros');
        if (recent.length >= config.perMinute) return { result: { ok: false, reason: 'minute' } };
        if (today >= config.perDay) return { result: { ok: false, reason: 'day' } };
        if (spent + micros > costCap) return { result: { ok: false, reason: 'cost' } };
        return {
          result: { ok: true, reservation: { accountKey, costKey, day, micros } },
          writes: {
            [accountKey]: { day, requests: today + 1, recent: [...recent, at], expiresAt: at + 2 * DAY_MS },
            [costKey]: { micros: spent + micros, expiresAt: at + 40 * DAY_MS },
          },
        };
      });
    },

    /** Replaces the reserved price with the real one. */
    settle(reservation: Reservation, micros: number): Promise<void> {
      return store.transact([reservation.costKey], ([cost]) => ({
        result: undefined,
        writes: cost
          ? {
              [reservation.costKey]: {
                ...cost,
                micros: Math.max(0, count(cost, 'micros') - reservation.micros + micros),
              },
            }
          : {},
      }));
    },

    /** Gives back a request that Google refused before it started. */
    release({ accountKey, costKey, day, micros }: Reservation): Promise<void> {
      return store.transact([accountKey, costKey], ([account, cost]) => ({
        result: undefined,
        writes: {
          ...(account && account['day'] === day
            ? { [accountKey]: { ...account, requests: Math.max(0, count(account, 'requests') - 1) } }
            : {}),
          ...(cost ? { [costKey]: { ...cost, micros: Math.max(0, count(cost, 'micros') - micros) } } : {}),
        },
      }));
    },
  };
}
