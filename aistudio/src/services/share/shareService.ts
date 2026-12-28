/**
 * VORKEI 1-Click Instant Shareable Link Service
 * Vytvára a manažuje verejné odkazy pre klientov bez nutnosti prihlasovania.
 */

import { apiUrl } from '../../lib/api';
import { apiHeaders } from '../../lib/csrf';

export interface InstantShareResponse {
  ok: boolean;
  shareId: string;
  shareUrl: string;
  title: string;
  error?: string;
}

export async function createInstantShare(
  projectId: string,
  title: string,
  html: string
): Promise<InstantShareResponse> {
  const url = apiUrl('/api/share/create');
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    // apiHeaders pridá X-CSRF-Token z lov_csrf cookie (auth režim ho vyžaduje).
    headers: apiHeaders(),
    body: JSON.stringify({
      projectId,
      title,
      html
    })
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `HTTP ${res.status}`);
  }

  const data = (await res.json()) as InstantShareResponse;
  // Bez LOV_APP_URL server vráti iba /p/<id>; do schránky a QR kódu patrí úplná adresa.
  return { ...data, shareUrl: new URL(data.shareUrl, window.location.origin).href };
}

/** Vlastník zruší verejný odkaz; obsah sa na serveri hneď zmaže. */
export async function revokeInstantShare(shareId: string): Promise<void> {
  const res = await fetch(apiUrl(`/api/share/${encodeURIComponent(shareId)}/revoke`), {
    method: 'POST',
    credentials: 'include',
    headers: apiHeaders()
  });
  // 404 = odkaz už neexistuje (vypršal alebo bol zrušený), cieľ je splnený.
  if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
}

export async function getInstantShare(shareId: string) {
  const url = apiUrl(`/api/share/${encodeURIComponent(shareId)}`);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return await res.json();
}
