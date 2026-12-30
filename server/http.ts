import type { Request, Response } from 'express';
import type { ApiErrorResponse } from '../shared/contracts/schemas.ts';
import { readBearerToken, verifyIdToken } from './firebaseAuth.ts';

export function makeError(
  code: ApiErrorResponse['code'],
  message: string,
  retryable: boolean,
  fieldErrors?: Record<string, string>,
): ApiErrorResponse {
  return fieldErrors
    ? { ok: false, code, message, retryable, fieldErrors }
    : { ok: false, code, message, retryable };
}

/** Returns the uid of the signed-in account, or answers the request with an error and returns null. */
export async function requireUser(req: Request, res: Response, signInMessage: string): Promise<string | null> {
  const token = readBearerToken(req.get('authorization'));
  const identity = token ? await verifyIdToken(token) : null;
  if (identity?.ok) return identity.uid;
  if (identity?.reason === 'unavailable') {
    res.status(503).json(
      makeError('INTERNAL_ERROR', 'Prihlásenie sa teraz nedá overiť. Skús to o chvíľu znova.', true),
    );
    return null;
  }
  res.status(401).json(
    makeError(
      'UNAUTHORIZED',
      identity?.reason === 'unverified_email' ? 'Najprv si over e-mail svojho účtu.' : signInMessage,
      false,
    ),
  );
  return null;
}

/**
 * Logs only the kind of a failure. Messages of foreign services can carry request text, tokens or
 * e-mails, so they never reach the log.
 */
export function logError(where: string, err: unknown): void {
  const { name, status, code } = (err ?? {}) as { name?: unknown; status?: unknown; code?: unknown };
  const parts = [name, status, code].filter(part => typeof part === 'string' || typeof part === 'number');
  console.error(where, parts.join(' ') || 'neznáma chyba');
}
