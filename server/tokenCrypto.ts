import crypto from 'node:crypto';

const VERSION = 'v1';

function deriveKey(secret: string): Buffer {
  return Buffer.from(crypto.hkdfSync('sha256', secret, '', 'vorkei/github-token/v1', 32));
}

/** AES-256-GCM. `context` ties the text to its record, so it cannot be moved to another one. */
export function encryptSecret(plain: string, secret: string, context: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(secret), iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [VERSION, ...[iv, cipher.getAuthTag(), body].map(part => part.toString('base64url'))].join('.');
}

/** Returns null for a changed text, another key or another record. */
export function decryptSecret(value: string, secret: string, context: string): string | null {
  const [version, iv, tag, body] = value.split('.');
  if (version !== VERSION || !iv || !tag || !body) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(secret), Buffer.from(iv, 'base64url'), {
      authTagLength: 16,
    });
    decipher.setAAD(Buffer.from(context, 'utf8'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
