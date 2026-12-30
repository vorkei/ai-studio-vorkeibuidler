import { getDoc, Timestamp, type DocumentReference } from 'firebase/firestore';

export function toMillis(value: unknown): number {
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

export function clampString(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

export function isSafeDocId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

export function isNotFoundError(error: unknown): boolean {
  if (error && typeof error === 'object' && 'code' in error && error.code === 'not-found') {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('No document to update') || message.includes('NOT_FOUND');
}

export function isPermissionDeniedError(error: unknown): boolean {
  return !!error && typeof error === 'object' && 'code' in error && error.code === 'permission-denied';
}

/**
 * Firestore sends a write under way once more after every renewal of the ID token (hourly) or of the connection.
 * When the server took the first copy, the rules refuse the second one and a finished write looks refused.
 * So a refusal alone says nothing: what is really in the cloud decides.
 */
export async function refusedButGone(error: unknown, ref: DocumentReference): Promise<boolean> {
  return isPermissionDeniedError(error) && !(await getDoc(ref)).exists();
}
