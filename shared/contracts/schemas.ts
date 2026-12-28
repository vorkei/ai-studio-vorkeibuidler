import { z } from 'zod';

/** Bump major version whenever a breaking change removes or narrows a required field. */
export const CONTRACT_VERSION = '1.0.0' as const;

export const MAX_MESSAGE_CONTENT_LENGTH = 4000;
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_TEXT_BYTES = 200 * 1024; // 200 KB

const SAFE_PREVIEW_PROTOCOLS = new Set(['https:', 'http:', 'blob:']);

function isSafePreviewUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return SAFE_PREVIEW_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

export const AttachmentKindSchema = z.enum(['text', 'image']);
export type AttachmentKindContract = z.infer<typeof AttachmentKindSchema>;

export const AttachmentSchema = z
  .object({
    id: z.string().trim().min(1, 'Chýba identifikátor prílohy.'),
    kind: AttachmentKindSchema,
    name: z
      .string()
      .trim()
      .min(1, 'Názov prílohy nesmie byť prázdny.')
      .max(180, 'Názov prílohy môže mať najviac 180 znakov.'),
    mimeType: z.string().trim().min(1, 'Chýba typ súboru (MIME).').max(120),
    sizeBytes: z
      .number()
      .int('Veľkosť prílohy musí byť celé číslo.')
      .nonnegative('Veľkosť prílohy nemôže byť záporná.'),
    previewUrl: z.string().min(1).refine(isSafePreviewUrl, {
      message: 'Náhľadový odkaz prílohy má nepodporovaný formát.',
    }).optional(),
    textContent: z.string().max(MAX_TEXT_BYTES, 'Textová príloha presahuje limit 200 KB.').optional(),
  })
  .superRefine((att, ctx) => {
    if (att.kind === 'image') {
      if (!att.mimeType.startsWith('image/')) {
        ctx.addIssue({
          code: 'custom',
          path: ['mimeType'],
          message: 'Obrázková príloha musí mať typ image/*.',
        });
      }
      if (att.sizeBytes > MAX_IMAGE_BYTES) {
        ctx.addIssue({
          code: 'custom',
          path: ['sizeBytes'],
          message: 'Obrázok presahuje maximálnu veľkosť 5 MB.',
        });
      }
    } else if (att.kind === 'text') {
      if (att.sizeBytes > MAX_TEXT_BYTES) {
        ctx.addIssue({
          code: 'custom',
          path: ['sizeBytes'],
          message: 'Textová príloha presahuje maximálnu veľkosť 200 KB.',
        });
      }
    }
  });
export type AttachmentContract = z.infer<typeof AttachmentSchema>;

export const MessageRoleSchema = z.enum(['user', 'assistant', 'system']);
export type MessageRoleContract = z.infer<typeof MessageRoleSchema>;

export const MessageSchema = z.object({
  id: z.string().trim().min(1, 'Chýba identifikátor správy.'),
  projectId: z.string().trim().min(1, 'Chýba identifikátor projektu.'),
  role: MessageRoleSchema,
  content: z
    .string()
    .trim()
    .min(1, 'Správa nemôže byť prázdna.')
    .max(
      MAX_MESSAGE_CONTENT_LENGTH,
      `Správa môže mať najviac ${MAX_MESSAGE_CONTENT_LENGTH} znakov.`,
    ),
  createdAt: z.string().trim().min(1, 'Chýba čas vytvorenia správy.'),
  attachments: z
    .array(AttachmentSchema)
    .max(
      MAX_ATTACHMENTS_PER_MESSAGE,
      `Správa môže obsahovať najviac ${MAX_ATTACHMENTS_PER_MESSAGE} príloh.`,
    )
    .default([]),
});
export type MessageContract = z.infer<typeof MessageSchema>;

const InvalidOwnerScopeTokens = new Set(['null', 'undefined', 'none', 'anonymous', '']);

export const DraftRecordSchema = z.object({
  ownerScope: z
    .string({ message: 'Koncept musí obsahovať platný identifikátor účtu (ownerScope).' })
    .trim()
    .min(1, 'Identifikátor účtu (ownerScope) nesmie byť prázdny.')
    .max(200, 'Identifikátor účtu (ownerScope) je príliš dlhý.')
    .refine(val => !InvalidOwnerScopeTokens.has(val.toLowerCase()), {
      message: 'Koncept nemá priradený platný účet (ownerScope).',
    }),
  projectId: z.string().trim().min(1, 'Chýba identifikátor projektu.'),
  projectTitle: z.string().max(160, 'Názov projektu môže mať najviac 160 znakov.'),
  promptDraft: z.string().max(10000, 'Koncept zadania môže mať najviac 10 000 znakov.'),
  savedAt: z.string().trim().min(1, 'Chýba čas uloženia konceptu.'),
  schemaVersion: z
    .number()
    .int('Verzia schémy musí byť celé číslo.')
    .min(1, 'Verzia schémy musí byť aspoň 1.'),
});
export type DraftRecordContract = z.infer<typeof DraftRecordSchema>;

export const ApiErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'OWNER_SCOPE_MISMATCH',
  'PAYLOAD_TOO_LARGE',
  'UNAUTHORIZED',
  'RATE_LIMITED',
  'NETWORK_ERROR',
  'INTERNAL_ERROR',
]);
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

export const ApiErrorResponseSchema = z.object({
  ok: z.literal(false),
  code: ApiErrorCodeSchema,
  message: z.string().min(1),
  retryable: z.boolean(),
  fieldErrors: z.record(z.string(), z.string()).optional(),
});
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;

export function createApiResponseSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.discriminatedUnion('ok', [
    z.object({
      ok: z.literal(true),
      data: dataSchema,
    }),
    ApiErrorResponseSchema,
  ]);
}

export type ApiResponse<T> =
  | { ok: true; data: T }
  | ApiErrorResponse;
