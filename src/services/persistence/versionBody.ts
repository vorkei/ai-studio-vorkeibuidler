import type { VfsFile } from '../../lib/vfs/filesFor';

/** Content of one version: the page and, when there are more files, all of them as JSON. */
export interface VersionBody {
  html: string;
  sourceFiles?: string;
}

/** The form a version body has in its Firestore document. */
export type StoredBody = { html: string; files?: string } | { html: ''; gz: Uint8Array<ArrayBuffer> };

/** Firestore refuses documents over 1 MiB; the rest is left for ids and overhead. */
export const VERSION_BODY_MAX_BYTES = 900 * 1024;

const byteLength = (text: string) => new TextEncoder().encode(text).byteLength;

function isFileList(value: unknown): value is VfsFile[] {
  return (
    Array.isArray(value) &&
    value.every(
      (file: unknown) =>
        typeof file === 'object' &&
        file !== null &&
        'name' in file &&
        typeof file.name === 'string' &&
        'content' in file &&
        typeof file.content === 'string',
    )
  );
}

function parseFiles(json: string | undefined): VfsFile[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    return isFileList(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** All files of a version; a version with one file has only `index.html`. */
export function versionFiles(body: VersionBody): VfsFile[] {
  const files = parseFiles(body.sourceFiles);
  return files.length > 0 ? files : [{ name: 'index.html', content: body.html, modified: false }];
}

async function transform(
  bytes: Uint8Array<ArrayBuffer>,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

/**
 * Prepares a version for Firestore: as text when it fits, otherwise compressed.
 * Returns null when it does not fit even then; it must stay on the device and the person must know.
 */
export async function encodeVersionBody(body: VersionBody): Promise<StoredBody | null> {
  const others = versionFiles(body)
    .filter(file => file.name !== 'index.html')
    .map(({ name, content }) => ({ name, content }));
  const files = others.length > 0 ? JSON.stringify(others) : undefined;
  if (byteLength(body.html) + byteLength(files ?? '') <= VERSION_BODY_MAX_BYTES) {
    return { html: body.html, ...(files ? { files } : {}) };
  }
  if (typeof CompressionStream === 'undefined') return null;
  const packed = new TextEncoder().encode(JSON.stringify({ html: body.html, files }));
  const gz = await transform(packed, new CompressionStream('gzip'));
  return gz.byteLength <= VERSION_BODY_MAX_BYTES ? { html: '', gz } : null;
}

export async function decodeVersionBody(stored: {
  html: string;
  files?: string;
  gz?: Uint8Array;
}): Promise<VersionBody> {
  let { html, files } = stored;
  if (stored.gz) {
    const text = new TextDecoder().decode(
      await transform(new Uint8Array(stored.gz), new DecompressionStream('gzip')),
    );
    const unpacked = JSON.parse(text) as { html: string; files?: string };
    html = unpacked.html;
    files = unpacked.files;
  }
  const others = parseFiles(files);
  if (others.length === 0) return { html };
  return {
    html,
    sourceFiles: JSON.stringify([
      { name: 'index.html', content: html, modified: false },
      ...others.map(file => ({ ...file, modified: false })),
    ]),
  };
}
