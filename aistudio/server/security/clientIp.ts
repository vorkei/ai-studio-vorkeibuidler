import type { Context } from 'hono';

/* Trusted-proxy client IP resolution (P0 — rate-limit correctness behind a
   reverse proxy; zdieľané share routerom aj /api/auth/* limitmi).

   Pravidlá:
   - Forwarding hlavičky sa honored IBA keď je okamžitý peer (socket IP)
     v TRUSTED_PROXIES. Inak sa ignorujú — klient si X-Forwarded-For
     nevie sfalšovať priamym pripojením.
   - X-Forwarded-For sa prechádza ZPRAVA a preskakujú sa dôveryhodné hopy;
     prvý nedôveryhodný záznam je klient. Klient môže falšovať záznamy
     NAĽAVO, ale pravý najkrajší pripája dôveryhodná proxy
     ($proxy_add_x_forwarded_for) a ten sa falšovať nedá.
   - Bez nakonfigurovaného TRUSTED_PROXIES zdieľajú všetci klienti za proxy
     jeden bucket (fail-closed voči spoofingu; operátor musí proxy nastaviť).
   - nginx vyžaduje `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`
     (deploy/vps-redeploy.sh ju dopĺňa); Caddy ju pripája automaticky. */

function normalizeIp(ip: string): string {
  let v = ip.trim().toLowerCase();
  if (v.startsWith('::ffff:')) v = v.slice('::ffff:'.length); // IPv6-mapped IPv4
  return v;
}

function trustedSet(): Set<string> {
  return new Set(
    (process.env.TRUSTED_PROXIES ?? '')
      .split(',')
      .map(normalizeIp)
      .filter(Boolean)
  );
}

function peerIp(c: Context): string {
  const env = (c as unknown as { env?: { incoming?: { socket?: { remoteAddress?: string } } } }).env;
  return normalizeIp(env?.incoming?.socket?.remoteAddress ?? '');
}

/** Vráti IP klienta pre rate-limit kľúč. Nikdy nedôveruje hlavičkám od
 *  nedôveryhodného peera. */
export function clientIp(c: Context): string {
  const peer = peerIp(c);
  const trusted = trustedSet();
  if (!peer || !trusted.has(peer)) return peer || 'unknown';
  const fwd = c.req.header('x-forwarded-for');
  if (!fwd) return peer;
  const chain = fwd.split(',').map(normalizeIp).filter(Boolean);
  for (let i = chain.length - 1; i >= 0; i--) {
    if (!trusted.has(chain[i])) return chain[i];
  }
  return peer; // celý reťazec tvoria dôveryhodné proxy — kľúčuj podľa peera
}
