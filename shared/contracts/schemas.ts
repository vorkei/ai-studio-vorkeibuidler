import { z } from 'zod';

/** Bump major version whenever a breaking change removes or narrows a required field. */
export const CONTRACT_VERSION = '1.0.0' as const;

/*
 * Text limits, in characters as `string.length` counts them. This is the only place they are set;
 * firestore.rules allows three bytes for each.
 */
/** What the person writes in one go. */
export const MAX_PROMPT_LENGTH = 8_000;
export const MAX_DECISIONS_LENGTH = 3_000;
export const MAX_VERSION_NOTE_LENGTH = 8_000;
/** An answer or a plan from AI, and any message kept in the conversation. */
export const MAX_MESSAGE_CONTENT_LENGTH = 40_000;
/** An idea that is still being written. */
export const MAX_DRAFT_LENGTH = 40_000;
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_TEXT_BYTES = 200 * 1024; // 200 KB
/** All attachments of one message together, before encoding. */
export const MAX_ATTACHMENTS_TOTAL_BYTES = 12 * 1024 * 1024; // 12 MB
/** What both the browser can pick and Gemini can read. */
export const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

/** Pictures travel as base64, which is a third longer. */
export const base64Length = (bytes: number): number => Math.ceil(bytes / 3) * 4;

/**
 * The largest request for AI: encoded attachments and 6 MB for the page, the conversation and JSON
 * itself. Cloud Run accepts at most 32 MiB.
 */
export const MAX_GENERATE_BODY_BYTES = base64Length(MAX_ATTACHMENTS_TOTAL_BYTES) + 6 * 1024 * 1024;

/** The same check before the files are read in the browser and after they arrive on the server. */
export function checkAttachments(
  attachments: ReadonlyArray<{ kind: string; name: string; mimeType: string; sizeBytes: number }>,
): string | null {
  if (attachments.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    return `Správa môže obsahovať najviac ${MAX_ATTACHMENTS_PER_MESSAGE} príloh.`;
  }
  for (const { kind, name, mimeType, sizeBytes } of attachments) {
    if (kind === 'image' && !IMAGE_MIME_TYPES.includes(mimeType)) {
      return `Obrázok „${name}“ musí byť vo formáte PNG, JPEG, WebP alebo GIF.`;
    }
    if (kind === 'image' && sizeBytes > MAX_IMAGE_BYTES) {
      return `Obrázok „${name}“ presahuje limit 5 MB.`;
    }
    if (kind !== 'image' && sizeBytes > MAX_TEXT_BYTES) {
      return `Súbor „${name}“ presahuje limit 200 KB.`;
    }
  }
  if (attachments.reduce((sum, { sizeBytes }) => sum + sizeBytes, 0) > MAX_ATTACHMENTS_TOTAL_BYTES) {
    return 'Prílohy spolu presahujú limit 12 MB. Odober niektorú alebo použi menšie obrázky.';
  }
  return null;
}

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
    /** Optional base64 image payload sent to /api/generate (never persisted in Firestore). */
    dataBase64: z.string().max(base64Length(MAX_IMAGE_BYTES), 'Obrázok presahuje maximálnu veľkosť 5 MB.').optional(),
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
}).superRefine((message, ctx) => {
  if (message.role === 'user' && message.content.length > MAX_PROMPT_LENGTH) {
    ctx.addIssue({
      code: 'custom',
      path: ['content'],
      message: `Zadanie môže mať najviac ${MAX_PROMPT_LENGTH} znakov.`,
    });
  }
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
  promptDraft: z.string().max(MAX_DRAFT_LENGTH, 'Koncept zadania môže mať najviac 40 000 znakov.'),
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

/** How many requests for AI the account has left today; `resetsAt` is in milliseconds. */
export const DailyUsageSchema = z.object({
  limit: z.number().int().nonnegative(),
  remaining: z.number().int().nonnegative(),
  resetsAt: z.number().int(),
});
export type DailyUsage = z.infer<typeof DailyUsageSchema>;

export const GenerationModeSchema = z.enum(['fast', 'balanced', 'deep']);
export type GenerationMode = z.infer<typeof GenerationModeSchema>;

export const SubmitIntentSchema = z.enum(['plan', 'code', 'auto']);
export type SubmitIntent = z.infer<typeof SubmitIntentSchema>;

export const MAX_CURRENT_HTML_BYTES = 500_000;

function attachmentBytes({ kind, dataBase64 = '', textContent = '' }: AttachmentContract): number {
  if (kind === 'text') return new TextEncoder().encode(textContent).length;
  if (dataBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(dataBase64)) return 0;
  return (dataBase64.length / 4) * 3 - (dataBase64.endsWith('==') ? 2 : dataBase64.endsWith('=') ? 1 : 0);
}

export const GenerateHistoryTurnSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().max(MAX_MESSAGE_CONTENT_LENGTH),
});
export type GenerateHistoryTurn = z.infer<typeof GenerateHistoryTurnSchema>;

export const GenerateRequestSchema = z.object({
  projectId: z.string().trim().min(1, 'Chýba identifikátor projektu.').max(128),
  projectTitle: z.string().trim().max(160).optional(),
  prompt: z
    .string()
    .trim()
    .min(1, 'Zadanie nesmie byť prázdne.')
    .max(MAX_PROMPT_LENGTH, `Zadanie môže mať najviac ${MAX_PROMPT_LENGTH} znakov.`),
  /** The plan the person approved, complete. */
  approvedPlan: z
    .string()
    .trim()
    .max(MAX_MESSAGE_CONTENT_LENGTH, `Plán môže mať najviac ${MAX_MESSAGE_CONTENT_LENGTH} znakov.`)
    .optional(),
  mode: GenerationModeSchema.default('balanced'),
  intent: SubmitIntentSchema.default('auto'),
  /** What holds for the whole project; the person sees and edits it. */
  decisions: z.string().trim().max(MAX_DECISIONS_LENGTH).optional(),
  /** Repairs only the faults listed in the prompt by the automatic check. */
  autoRepair: z.boolean().optional(),
  currentHtml: z.string().max(MAX_CURRENT_HTML_BYTES, 'Aktuálne HTML presahuje limit 500 KB.').nullable().optional(),
  history: z.array(GenerateHistoryTurnSchema).max(20).optional(),
  attachments: z
    .array(AttachmentSchema)
    .max(MAX_ATTACHMENTS_PER_MESSAGE, `Správa môže obsahovať najviac ${MAX_ATTACHMENTS_PER_MESSAGE} príloh.`)
    .superRefine((attachments, ctx) => {
      // The sizes come from the browser, so the real ones are counted from the data.
      const real = attachments.map(att => ({ ...att, sizeBytes: attachmentBytes(att) }));
      const broken = real.find(att => att.kind === 'image' && att.sizeBytes === 0);
      const message = broken
        ? `Obrázok „${broken.name}“ sa nepodarilo prečítať. Pridaj ho znova.`
        : checkAttachments(real);
      if (message) ctx.addIssue({ code: 'custom', message });
    })
    .default([]),
});
export type GenerateRequestContract = z.infer<typeof GenerateRequestSchema>;

export const MAX_ACTIVITY_STEPS_PER_MESSAGE = 30;
export const MAX_ACTIVITY_DETAIL_LENGTH = 1500;

export const ActivityStepKindSchema = z.enum([
  'thought',
  'context',
  'phase',
  'artifact',
  'status',
]);
export type ActivityStepKind = z.infer<typeof ActivityStepKindSchema>;

export const ActivityStepStatusSchema = z.enum(['running', 'done', 'error']);
export type ActivityStepStatus = z.infer<typeof ActivityStepStatusSchema>;

export const ActivityStepSchema = z.object({
  id: z.string().trim().min(1).max(80),
  kind: ActivityStepKindSchema,
  title: z.string().trim().min(1).max(120),
  detail: z.string().max(MAX_ACTIVITY_DETAIL_LENGTH).optional(),
  status: ActivityStepStatusSchema,
  startedAt: z.number().finite().nonnegative(),
  endedAt: z.number().finite().nonnegative().optional(),
});
export type ActivityStep = z.infer<typeof ActivityStepSchema>;

export const LostPartsSchema = z.object({
  names: z.array(z.string()),
  storageKeys: z.array(z.string()),
  forms: z.number().int().nonnegative(),
  buttons: z.number().int().nonnegative(),
  /** How much smaller the whole document is, from 0 to 1. */
  shrunkBy: z.number().min(0).max(1),
});
export type LostParts = z.infer<typeof LostPartsSchema>;

export const GenerateStreamEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('phase'),
    phase: z.enum(['text', 'code']),
  }),
  z.object({
    type: z.literal('thought'),
    stepId: z.string().trim().min(1).max(80),
    delta: z.string(),
    done: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('text'),
    delta: z.string(),
  }),
  z.object({
    type: z.literal('html'),
    html: z.string(),
    suggestedTitle: z.string().max(160).optional(),
  }),
  z.object({
    type: z.literal('done'),
    hasHtml: z.boolean(),
    summary: z.string(),
    /** Parts of the previous version that the edit dropped although nobody asked for it. */
    lost: LostPartsSchema.optional(),
  }),
  z.object({
    type: z.literal('error'),
    error: ApiErrorResponseSchema,
  }),
]);
export type GenerateStreamEvent = z.infer<typeof GenerateStreamEventSchema>;

export const MAX_GITHUB_FILES = 50;
export const MAX_GITHUB_FILE_BYTES = 1_000_000;
export const MAX_GITHUB_DELETIONS = 200;
/** The list of files that VORKEI created in a repository; only these it may offer to delete. */
export const GITHUB_MANIFEST_PATH = '.vorkei-manifest.json';

function isSafeRepoPath(filePath: string): boolean {
  if (!filePath || filePath.startsWith('/') || filePath.includes('\\') || filePath.includes('\0')) {
    return false;
  }
  const segments = filePath.split('/');
  return segments.every(seg => seg.length > 0 && seg !== '.' && seg !== '..');
}

function isSafeBranchName(branch: string): boolean {
  if (!branch || branch.startsWith('-') || branch.startsWith('/') || branch.endsWith('/') || branch.endsWith('.lock')) {
    return false;
  }
  if (branch.includes('..') || branch.includes('@{') || /[\s~^:?*[\\]/.test(branch)) {
    return false;
  }
  return true;
}

export const GitHubUserSchema = z.object({
  login: z.string().min(1),
  name: z.string().nullable().optional(),
  avatarUrl: z.string().url().optional(),
});
export type GitHubUser = z.infer<typeof GitHubUserSchema>;

export const GitHubStatusSchema = z.object({
  configured: z.boolean(),
  connected: z.boolean(),
  callbackUrl: z.string().min(1),
  user: GitHubUserSchema.optional(),
});
export type GitHubStatus = z.infer<typeof GitHubStatusSchema>;

export const GitHubRepoSchema = z.object({
  id: z.number().int(),
  name: z.string().min(1),
  fullName: z.string().min(1),
  owner: z.string().min(1),
  defaultBranch: z.string().min(1),
  isPrivate: z.boolean(),
  htmlUrl: z.string().url(),
  updatedAt: z.string(),
});
export type GitHubRepo = z.infer<typeof GitHubRepoSchema>;

export const GitHubPathSchema = z
  .string()
  .trim()
  .min(1, 'Cesta súboru nesmie byť prázdna.')
  .max(240, 'Cesta súboru je príliš dlhá.')
  .refine(isSafeRepoPath, {
    message: 'Cesta súboru obsahuje neplatné znaky alebo relatívny skok (..).',
  });

export const GitHubFileSchema = z.object({
  path: GitHubPathSchema,
  content: z
    .string()
    .max(MAX_GITHUB_FILE_BYTES, 'Súbor presahuje maximálnu povolenú veľkosť 1 MB.'),
});
export type GitHubFileContract = z.infer<typeof GitHubFileSchema>;

export const GitHubPushRequestSchema = z
  .object({
    mode: z.enum(['existing', 'new']),
    owner: z
      .string()
      .trim()
      .max(100)
      .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})?$/, 'Neplatný vlastník repozitára.')
      .optional(),
    repo: z
      .string()
      .trim()
      .min(1, 'Názov repozitára nesmie byť prázdny.')
      .max(100, 'Názov repozitára môže mať najviac 100 znakov.')
      .regex(/^[A-Za-z0-9._-]+$/, 'Názov repozitára môže obsahovať iba písmená, čísla, bodku, pomlčku a podčiarkovník.'),
    isPrivate: z.boolean().default(true),
    description: z.string().trim().max(250).optional(),
    branch: z
      .string()
      .trim()
      .min(1, 'Názov vetvy nesmie byť prázdny.')
      .max(100, 'Názov vetvy je príliš dlhý.')
      .refine(isSafeBranchName, {
        message: 'Názov vetvy obsahuje nepovolené znaky.',
      })
      .default('main'),
    commitMessage: z
      .string()
      .trim()
      .min(1, 'Commit správa nesmie byť prázdna.')
      .max(200, 'Commit správa môže mať najviac 200 znakov.'),
    files: z
      .array(GitHubFileSchema)
      .min(1, 'Export musí obsahovať aspoň jeden súbor.')
      .max(MAX_GITHUB_FILES, `Export môže obsahovať najviac ${MAX_GITHUB_FILES} súborov.`),
    /** `head` from the overview the person has seen. An existing repository is not changed without it. */
    expectedHead: z.string().max(64).nullable().optional(),
    /** Files the person agreed to delete. */
    deletions: z.array(GitHubPathSchema).max(MAX_GITHUB_DELETIONS).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.mode === 'existing' && (!data.owner || !data.owner.trim())) {
      ctx.addIssue({
        code: 'custom',
        path: ['owner'],
        message: 'Pri existujúcom repozitári chýba vlastník (owner).',
      });
    }
  });
export type GitHubPushRequest = z.infer<typeof GitHubPushRequestSchema>;

/** What an export would do to the repository. */
export const GitHubPreviewSchema = z.object({
  /** The commit this overview belongs to; null for an empty repository. */
  head: z.string().nullable(),
  newBranch: z.boolean(),
  added: z.array(z.string()),
  /** `foreign`: VORKEI did not write what is in the repository now. */
  changed: z.array(z.object({ path: z.string(), foreign: z.boolean() })),
  deleted: z.array(z.string()),
  /** Created by VORKEI and not in this version, but edited by somebody else, so they stay. */
  kept: z.array(z.string()),
  unchanged: z.number().int().nonnegative(),
});
export type GitHubPreview = z.infer<typeof GitHubPreviewSchema>;

export const GitHubPushResultSchema = z.object({
  repoFullName: z.string().min(1),
  repoUrl: z.string().url(),
  branch: z.string().min(1),
  commitSha: z.string().min(1),
  commitUrl: z.string().url(),
  createdRepo: z.boolean(),
  fileCount: z.number().int().positive(),
});
export type GitHubPushResult = z.infer<typeof GitHubPushResultSchema>;
