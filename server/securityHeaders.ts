import type { RequestHandler } from 'express';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };
import { readFrameAncestors } from './config.ts';

/**
 * Only reported to the browser console for now, nothing is blocked. The preview of a created app is
 * a srcdoc frame and inherits this policy, so its inline scripts need 'unsafe-inline'. Blocking for
 * real makes sense once the preview runs on an address of its own.
 */
const REPORT_ONLY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
  "script-src 'self' 'unsafe-inline' https://apis.google.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://*.googleapis.com",
  `frame-src 'self' https://${firebaseConfig.authDomain} https://accounts.google.com`,
].join('; ');

export function securityHeaders(production: boolean): RequestHandler {
  // In development AI Studio shows the app in a frame from an address that is not known in advance.
  const frameAncestors = production ? ["'self'", ...readFrameAncestors()].join(' ') : null;
  return (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (frameAncestors) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000');
      res.setHeader('Content-Security-Policy', `frame-ancestors ${frameAncestors}`);
      res.setHeader('Content-Security-Policy-Report-Only', REPORT_ONLY_POLICY);
    }
    next();
  };
}
