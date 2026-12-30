import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };
import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from 'jose';

const JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

export type TokenCheck =
  | { ok: true; uid: string }
  | { ok: false; reason: 'invalid' | 'unverified_email' | 'unavailable' };

export type TokenVerifier = (token: string) => Promise<TokenCheck>;

/** Verifies Firebase ID tokens: signature, audience, issuer, expiry and a verified e-mail. */
export function createFirebaseTokenVerifier(
  projectId: string,
  getKey: JWTVerifyGetKey = createRemoteJWKSet(new URL(JWKS_URL)),
): TokenVerifier {
  return async token => {
    try {
      const { payload } = await jwtVerify(token, getKey, {
        algorithms: ['RS256'],
        audience: projectId,
        issuer: `https://securetoken.google.com/${projectId}`,
        requiredClaims: ['sub', 'exp', 'iat'],
        clockTolerance: 5,
      });
      if (!payload.sub) return { ok: false, reason: 'invalid' };
      if (payload.email_verified !== true) return { ok: false, reason: 'unverified_email' };
      return { ok: true, uid: payload.sub };
    } catch (err) {
      // Token faults are the caller's; anything else means Google's keys could not be loaded.
      const tokenFault =
        err instanceof errors.JOSEError &&
        !(err instanceof errors.JWKSTimeout) &&
        !(err instanceof errors.JWKSInvalid) &&
        err.code !== 'ERR_JOSE_GENERIC';
      return { ok: false, reason: tokenFault ? 'invalid' : 'unavailable' };
    }
  };
}

export function readBearerToken(header: string | undefined): string | null {
  const match = /^Bearer ([A-Za-z0-9_\-.]+)$/.exec(header?.trim() ?? '');
  return match ? match[1] : null;
}

let currentVerifier: TokenVerifier = createFirebaseTokenVerifier(firebaseConfig.projectId);

export const verifyIdToken: TokenVerifier = token => currentVerifier(token);

/** Replaces the Google-backed verifier; used only by the test suite. */
export function setTokenVerifier(verifier: TokenVerifier): void {
  currentVerifier = verifier;
}
