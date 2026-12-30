import { IMAGE_MIME_TYPES, MAX_PROMPT_LENGTH, MAX_TEXT_BYTES, checkAttachments } from '../../../shared/contracts';

export type AttachmentKind = 'image' | 'text' | 'file';

export interface ComposerAttachment {
  id: string;
  kind: AttachmentKind;
  name: string;
  mimeType: string;
  sizeBytes: number;
  /** Temporary object URL for image previews — always revoked on remove/send/unmount. */
  objectUrl?: string;
  /** Original File reference kept only until send so image bytes aren't duplicated in React state. */
  rawFile?: File;
  /** Base64 image bytes without data URL prefix (populated only when dispatching to /api/generate). */
  dataBase64?: string;
  /** Stored text content for pasted .txt files so prompts retain full payload. */
  textContent?: string;
  previewText?: string;
  lineCount?: number;
}

/** Longest part of a text attachment repeated in the conversation; AI gets the whole file separately. */
const SNIPPET_LENGTH = 1_600;

let attachmentSeq = 0;
function nextId(prefix: string): string {
  attachmentSeq += 1;
  return `${prefix}-${Date.now()}-${attachmentSeq}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function countLines(text: string): number {
  if (!text) return 0;
  return text.split(/\r?\n/).length;
}

/** True when pasted text would not fit into a message and should become a .txt attachment. */
export function shouldConvertTextToFile(text: string): boolean {
  return text.length > MAX_PROMPT_LENGTH;
}

export function createTextAttachment(text: string, index: number): ComposerAttachment {
  const bytes = new Blob([text], { type: 'text/plain;charset=utf-8' }).size;
  const normalizedPreview = text.replace(/\s+/g, ' ').trim().slice(0, 140);
  return {
    id: nextId('txt'),
    kind: 'text',
    name: `vlozeny-text-${index}.txt`,
    mimeType: 'text/plain',
    sizeBytes: bytes,
    textContent: text,
    previewText: normalizedPreview,
    lineCount: countLines(text),
  };
}

function isTextLikeFile(file: File): boolean {
  if (file.type.startsWith('text/')) return true;
  // An SVG picture is text, and AI reads it best that way.
  if (['application/json', 'application/xml', 'image/svg+xml'].includes(file.type)) return true;
  return /\.(txt|md|json|log|csv|ts|tsx|js|jsx|mjs|css|html|xml|yml|yaml|sql|sh|svg)$/i.test(file.name);
}

export async function createFileAttachment(file: File, fallbackName?: string): Promise<ComposerAttachment> {
  const rawName = (file.name || fallbackName || 'priloha').trim();
  const safeName = rawName.replace(/[\\/:*?"<>|]/g, '_') || 'priloha';

  if (IMAGE_MIME_TYPES.includes(file.type)) {
    return {
      id: nextId('img'),
      kind: 'image',
      name: safeName,
      mimeType: file.type,
      sizeBytes: file.size,
      objectUrl: URL.createObjectURL(file),
      rawFile: file,
    };
  }

  if (isTextLikeFile(file) && file.size <= MAX_TEXT_BYTES) {
    try {
      const content = await file.text();
      return {
        id: nextId('doc'),
        kind: 'text',
        name: safeName,
        mimeType: file.type || 'text/plain',
        sizeBytes: file.size,
        textContent: content,
        previewText: content.replace(/\s+/g, ' ').trim().slice(0, 140),
        lineCount: countLines(content),
      };
    } catch {
      /* fallback to generic file entry */
    }
  }

  return {
    id: nextId('file'),
    kind: file.type.startsWith('image/') ? 'image' : 'file',
    name: safeName,
    mimeType: file.type || 'application/octet-stream',
    sizeBytes: file.size,
  };
}

/** What is wrong with the attachments, or null. Files without readable content are refused too. */
export function attachmentProblem(attachments: readonly ComposerAttachment[]): string | null {
  const problem = checkAttachments(attachments);
  if (problem) return problem;
  const unreadable = attachments.find(att => att.kind === 'file');
  return unreadable ? `Súbor „${unreadable.name}“ AI nevie prečítať. Pridaj text alebo obrázok.` : null;
}

export function revokeAttachmentUrl(attachment: ComposerAttachment | null | undefined): void {
  if (!attachment?.objectUrl) return;
  try {
    URL.revokeObjectURL(attachment.objectUrl);
  } catch {
    /* ignore revoked URLs */
  }
}

/** Encodes a File to raw base64 without the `data:...;base64,` prefix. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx !== -1 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Nepodarilo sa prečítať prílohu.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Formats user prompt plus attached files/images into a clean plain-text message
 * so the existing store generate(text) flow displays & uses attached context cleanly.
 */
export function formatPromptWithAttachments(
  text: string,
  attachments: readonly ComposerAttachment[],
): string {
  const trimmed = text.trim();
  if (attachments.length === 0) return trimmed;

  // The previews share what is left of the message limit.
  const texts = attachments.filter(att => att.kind === 'text' && att.textContent).length;
  const headings = attachments.reduce((sum, att) => sum + att.name.length + 60, 0);
  const snippetLength = Math.min(
    SNIPPET_LENGTH,
    Math.max(0, Math.floor((MAX_PROMPT_LENGTH - trimmed.length - headings) / Math.max(1, texts))),
  );

  const sections = attachments.map(att => {
    if (att.kind === 'image') {
      return `[Príloha obrázok: ${att.name} (${formatBytes(att.sizeBytes)})]`;
    }
    if (att.kind === 'text' && att.textContent) {
      const snippet =
        att.textContent.length > snippetLength
          ? `${att.textContent.slice(0, snippetLength)}\n… (${att.lineCount ?? countLines(att.textContent)} riadkov celkom)`
          : att.textContent;
      return `[Príloha ${att.name} · ${formatBytes(att.sizeBytes)}]\n${snippet}`;
    }
    return `[Príloha súbor: ${att.name} (${formatBytes(att.sizeBytes)})]`;
  });

  return trimmed ? `${trimmed}\n\n${sections.join('\n\n')}` : sections.join('\n\n');
}
