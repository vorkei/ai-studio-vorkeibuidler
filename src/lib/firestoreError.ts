import { errorKind } from '../../shared/errorKind';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

/** Keeps the code of the original error, but not its message: that can name the account. */
export class CloudError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`Operácia v cloude sa nepodarila (${code}).`);
    this.name = 'CloudError';
    this.code = code;
  }
}

export function isQuotaExceededError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes('Quota exceeded') ||
    message.includes('RESOURCE_EXHAUSTED') ||
    message.includes('resource-exhausted')
  );
}

/** The path is only for the collection it names; ids are left out of the log. */
export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const collection = path?.split('/').filter((_, i) => i % 2 === 0).join('/') ?? '';
  console.error(`Firestore ${operationType} ${collection}:`, errorKind(error));
  const { code } = (error ?? {}) as { code?: unknown };
  throw new CloudError(isQuotaExceededError(error) ? 'resource-exhausted' : typeof code === 'string' ? code : 'unknown');
}
