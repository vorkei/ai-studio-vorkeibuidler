/* WS-1 per-user rate limiter: Redis (INCR + EXPIRE) s in-memory fallbackom.
   Async rozhranie — agent/autofix ho awaitujú; memory varianta odpovedá okamžite. */

export interface AsyncRateLimiter {
  (key: string): Promise<boolean>;
}

/** Drops buckets whose newest hit left the window, so client-chosen keys cannot grow the map forever. */
export function pruneHits(hits: Map<string, number[]>, now: number, maxKeys = 5_000): void {
  if (hits.size <= maxKeys) return;
  for (const [key, list] of hits) if (!list.length || now - list[list.length - 1] >= 60_000) hits.delete(key);
}

/** Synchrónny in-memory limiter pre routery s vlastnými bucket limitmi
 *  (auth, google) — bez závislosti na server/index.ts (žiadny import cycle).
 *  Rovnaká sémantika ako makeRateLimiter v index.ts: sliding 60 s okno. */
export function makeSyncRateLimiter(maxPerMin: number): (key: string) => boolean {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const now = Date.now();
    pruneHits(hits, now);
    const list = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
    if (list.length >= maxPerMin) {
      hits.set(key, list);
      return false;
    }
    list.push(now);
    hits.set(key, list);
    return true;
  };
}

export function makeInMemoryRateLimiter(maxPerMin: number): AsyncRateLimiter {
  const hits = new Map<string, number[]>();
  return async (key: string): Promise<boolean> => {
    const now = Date.now();
    pruneHits(hits, now);
    const list = (hits.get(key) ?? []).filter(t => now - t < 60_000);
    if (list.length >= maxPerMin) {
      hits.set(key, list);
      return false;
    }
    list.push(now);
    hits.set(key, list);
    return true;
  };
}

interface RedisLike {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
}

export function makeRedisRateLimiter(redis: RedisLike, maxPerMin: number): AsyncRateLimiter {
  const local = makeInMemoryRateLimiter(maxPerMin);
  return async (key: string): Promise<boolean> => {
    const full = `rl:${Math.floor(Date.now() / 60_000)}:${key}`;
    try {
      const count = await redis.incr(full);
      if (count === 1) await redis.expire(full, 90);
      return count <= maxPerMin;
    } catch {
      return local(key); /* výpadok Redis: limit platí ďalej aspoň v rámci procesu */
    }
  };
}

/** Lazy ioredis loader — vracia null keď modul/URL chýba (fallback memory). */
export async function loadRedis(redisUrl: string | undefined): Promise<RedisLike | null> {
  if (!redisUrl) return null;
  try {
    const modName = 'ioredis';
    const mod = (await import(/* @vite-ignore */ modName)) as unknown as { default: new (url: string, opts?: unknown) => RedisLike };
    return new mod.default(redisUrl, { maxRetriesPerRequest: 1 });
  } catch {
    return null;
  }
}
