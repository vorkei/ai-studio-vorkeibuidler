import type { ZodError } from 'zod';

const FIELD_LABELS_SK: Record<string, string> = {
  id: 'Identifikátor',
  projectId: 'Projekt',
  role: 'Rola',
  content: 'Text správy',
  createdAt: 'Čas vytvorenia',
  attachments: 'Prílohy',
  kind: 'Typ prílohy',
  name: 'Názov súboru',
  mimeType: 'Formát súboru',
  sizeBytes: 'Veľkosť súboru',
  previewUrl: 'Náhľad prílohy',
  textContent: 'Obsah textovej prílohy',
  ownerScope: 'Účet (ownerScope)',
  projectTitle: 'Názov projektu',
  promptDraft: 'Rozpísaný koncept',
  savedAt: 'Čas uloženia',
  schemaVersion: 'Verzia schémy',
};

export interface FormattedValidationError {
  summary: string;
  fieldErrors: Record<string, string>;
}

/**
 * Converts a ZodError into clean, field-level Slovak validation messages
 * without exposing raw stack traces or internal schema dumps.
 */
export function formatZodErrorsSlovak(error: ZodError): FormattedValidationError {
  const fieldErrors: Record<string, string> = {};

  for (const issue of error.issues) {
    const pathKey = issue.path.length > 0 ? issue.path.map(String).join('.') : 'form';
    if (!fieldErrors[pathKey]) {
      const rootField = issue.path[0] ? String(issue.path[0]) : '';
      const label = FIELD_LABELS_SK[rootField];
      const msg = issue.message?.trim() || 'Neplatná hodnota.';
      fieldErrors[pathKey] = label && !msg.includes(label) ? `${label}: ${msg}` : msg;
    }
  }

  const firstMessage = Object.values(fieldErrors)[0] ?? 'Odoslané dáta nie sú v platnom formáte.';
  return {
    summary: firstMessage,
    fieldErrors,
  };
}
