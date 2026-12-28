import type { z } from 'zod';
import {
  AttachmentSchema,
  DraftRecordSchema,
  MessageSchema,
  createApiResponseSchema,
  formatZodErrorsSlovak,
  type ApiResponse,
  type AttachmentContract,
  type DraftRecordContract,
  type MessageContract,
} from '../../../shared/contracts';

/** Runtime-validates an attachment before adding it to the composer. */
export function validateAttachment(input: unknown): ApiResponse<AttachmentContract> {
  const result = AttachmentSchema.safeParse(input);
  if (result.success) {
    return { ok: true, data: result.data };
  }
  const formatted = formatZodErrorsSlovak(result.error);
  const isSizeError = result.error.issues.some(
    issue => issue.path.includes('sizeBytes') || issue.message.includes('MB') || issue.message.includes('KB'),
  );
  return {
    ok: false,
    code: isSizeError ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION_ERROR',
    message: formatted.summary,
    retryable: false,
    fieldErrors: formatted.fieldErrors,
  };
}

/** Runtime-validates an outgoing message (including attachments) before sending. */
export function validateOutgoingMessage(input: unknown): ApiResponse<MessageContract> {
  const result = MessageSchema.safeParse(input);
  if (result.success) {
    return { ok: true, data: result.data };
  }
  const formatted = formatZodErrorsSlovak(result.error);
  const isSizeError = result.error.issues.some(
    issue => issue.message.includes('MB') || issue.message.includes('KB'),
  );
  return {
    ok: false,
    code: isSizeError ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION_ERROR',
    message: formatted.summary,
    retryable: false,
    fieldErrors: formatted.fieldErrors,
  };
}

/**
 * Runtime-validates a draft recovery record AND enforces strict ownerScope equality.
 * Fails closed immediately if ownerScope is missing or belongs to another account.
 */
export function validateAndAuthorizeDraft(
  rawDraft: unknown,
  activeOwnerScope: string | null | undefined,
  onSecurityWarning?: (message: string, details: { expected?: string; received?: string }) => void,
): ApiResponse<DraftRecordContract> {
  if (!activeOwnerScope || !activeOwnerScope.trim()) {
    const msg = 'Aktívny účet nie je prihlásený — obnova konceptu bola zablokovaná.';
    onSecurityWarning?.(msg, {});
    return {
      ok: false,
      code: 'OWNER_SCOPE_MISMATCH',
      message: msg,
      retryable: false,
    };
  }

  const parsed = DraftRecordSchema.safeParse(rawDraft);
  if (!parsed.success) {
    const formatted = formatZodErrorsSlovak(parsed.error);
    const missingScope = parsed.error.issues.some(issue => issue.path[0] === 'ownerScope');
    if (missingScope) {
      onSecurityWarning?.('Koncept nemá platný ownerScope — záznam bol zablokovaný.', {
        expected: activeOwnerScope,
      });
    }
    return {
      ok: false,
      code: missingScope ? 'OWNER_SCOPE_MISMATCH' : 'VALIDATION_ERROR',
      message: formatted.summary,
      retryable: false,
      fieldErrors: formatted.fieldErrors,
    };
  }

  if (parsed.data.ownerScope !== activeOwnerScope.trim()) {
    const msg =
      'Koncept patrí inému účtu — obnova bola okamžite zablokovaná kvôli ochrane dát.';
    console.warn('[VORKEI contract guard] ownerScope mismatch blocked', {
      expected: activeOwnerScope,
      received: parsed.data.ownerScope,
    });
    onSecurityWarning?.(msg, {
      expected: activeOwnerScope,
      received: parsed.data.ownerScope,
    });
    return {
      ok: false,
      code: 'OWNER_SCOPE_MISMATCH',
      message: msg,
      retryable: false,
    };
  }

  return { ok: true, data: parsed.data };
}

/** Validates an incoming server API envelope response against a Zod data schema. */
export function parseApiResponse<T extends z.ZodTypeAny>(
  payload: unknown,
  dataSchema: T,
): ApiResponse<z.infer<T>> {
  const envelopeSchema = createApiResponseSchema(dataSchema);
  const parsed = envelopeSchema.safeParse(payload);
  if (parsed.success) {
    return parsed.data as ApiResponse<z.infer<T>>;
  }
  const formatted = formatZodErrorsSlovak(parsed.error);
  return {
    ok: false,
    code: 'VALIDATION_ERROR',
    message: `Server vrátil neočakávaný formát odpovede: ${formatted.summary}`,
    retryable: true,
    fieldErrors: formatted.fieldErrors,
  };
}
