import JSZip from 'jszip';
import type { VfsFile } from '../../lib/vfs/filesFor';
import { loadCloudSnapshotBody } from '../persistence/cloudStore';
import { versionFiles, type VersionBody } from '../persistence/versionBody';
import { persistenceScope } from '../persistence/db';

export interface ProjectExportMeta {
  title: string;
  version: number;
  kind?: string;
  /** Null leaves the time out, so that the same version always gives the same files. */
  exportedAt?: string | null;
}

export interface ExportableSnapshotRef {
  id: string;
  v: number;
  kind: string;
  html: string;
  sourceFiles?: string;
}

/**
 * Generates a safe lowercase ASCII filename slug from a project title
 * (strips Slovak diacritics, collapses punctuation, never returns path segments).
 */
export function slugifyProjectName(title: string): string {
  const normalized = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return normalized || 'vorkei-projekt';
}

/**
 * Ensures relative archive / repository paths never escape the project root.
 */
export function sanitizeExportPath(rawPath: string): string | null {
  const cleaned = rawPath.replace(/\\/g, '/').trim().replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) return null;
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some(seg => seg === '.' || seg === '..')) return null;
  return parts.join('/');
}

/**
 * Strips any internal VORKEI preview injections (inspectorBridge, runtimeBoundary,
 * and preview overlays) so exported HTML/ZIP/GitHub code stays completely clean.
 */
export function stripInternalInjections(html: string): string {
  if (!html) return '';
  let out = html;
  // Remove injected bridge and runtime boundary <script> blocks.
  out = out.replace(
    /<script\b[^>]*id=["']__vorkei_(?:inspector_bridge|runtime_boundary)["'][^>]*>[\s\S]*?<\/script>\s*/gi,
    '',
  );
  // Remove any leftover static overlay/badge markup if serialized from DOM.
  out = out.replace(
    /<div\b[^>]*id=["']__vorkei_(?:inspector_overlay|inspector_badge|crash_overlay)["'][^>]*>[\s\S]*?<\/div>\s*/gi,
    '',
  );
  return out;
}

/** Creates a concise Slovak README.md describing the exported project. */
export function buildProjectReadme(meta: ProjectExportMeta, fileNames: string[]): string {
  const date = meta.exportedAt === null ? '' : `, ${new Date(meta.exportedAt ?? Date.now()).toLocaleString('sk-SK')}`;
  const listedFiles = fileNames.map(name => `- \`${name}\``).join('\n');

  return `# ${meta.title}

Exportované z **VORKEI** (verzia **v${meta.version}**${date}).

## Obsah balíka

${listedFiles}
- \`README.md\`
- \`vorkei.project.json\`

## Ako projekt spustiť

1. Rozbaľ archív (ak používaš \`.zip\`).
2. Otvor \`index.html\` priamo v prehliadači, alebo nahraj priečinok na ľubovoľný statický hosting (napr. GitHub Pages, Netlify, Vercel).
`;
}

/**
 * Creates a clean `vorkei.project.json` manifest without secrets, tokens,
 * user emails, or internal database identifiers.
 */
export function buildProjectManifest(meta: ProjectExportMeta, fileNames: string[]): string {
  const manifest = {
    name: meta.title,
    slug: slugifyProjectName(meta.title),
    version: meta.version,
    kind: meta.kind || 'custom',
    ...(meta.exportedAt === null ? {} : { exportedAt: meta.exportedAt ?? new Date().toISOString() }),
    generator: 'VORKEI',
    files: fileNames,
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/**
 * Builds the cleaned, complete file bundle shared by both ZIP export and GitHub push.
 */
export function buildCleanProjectBundle(
  files: VfsFile[],
  meta: ProjectExportMeta,
): Array<{ path: string; content: string }> {
  const cleanedFiles: Array<{ path: string; content: string }> = [];
  const seen = new Set<string>();

  for (const file of files) {
    const safePath = sanitizeExportPath(file.name);
    if (!safePath || seen.has(safePath)) continue;
    seen.add(safePath);
    const isHtml = /\.html?$/i.test(safePath);
    cleanedFiles.push({
      path: safePath,
      content: isHtml ? stripInternalInjections(file.content) : file.content,
    });
  }

  const primaryFileNames = cleanedFiles.map(item => item.path);
  const exportedAt = meta.exportedAt === null ? null : (meta.exportedAt ?? new Date().toISOString());
  const resolvedMeta: ProjectExportMeta = { ...meta, exportedAt };

  if (!seen.has('README.md')) {
    cleanedFiles.push({
      path: 'README.md',
      content: buildProjectReadme(resolvedMeta, primaryFileNames),
    });
  }
  if (!seen.has('vorkei.project.json')) {
    cleanedFiles.push({
      path: 'vorkei.project.json',
      content: buildProjectManifest(resolvedMeta, primaryFileNames),
    });
  }

  return cleanedFiles;
}

export function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* ignore revoked URL */
    }
  }, 1500);
}

/**
 * Strips internal bridge/boundary scripts and downloads a standalone `<slug>.html` file.
 */
export function downloadStandaloneHtml(projectTitle: string, html: string): string {
  const cleanHtml = stripInternalInjections(html);
  const filename = `${slugifyProjectName(projectTitle)}.html`;
  const blob = new Blob([cleanHtml], { type: 'text/html;charset=utf-8' });
  triggerBrowserDownload(blob, filename);
  return filename;
}

/**
 * Packs all VFS files (cleaned of internal injections) plus README.md and
 * vorkei.project.json into `<slug>.zip` and initiates browser download.
 */
export async function downloadProjectZip(
  projectTitle: string,
  files: VfsFile[],
  meta: ProjectExportMeta,
): Promise<string> {
  const zip = new JSZip();
  const bundle = buildCleanProjectBundle(files, { ...meta, title: projectTitle });

  for (const entry of bundle) {
    zip.file(entry.path, entry.content);
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  const filename = `${slugifyProjectName(projectTitle)}.zip`;
  triggerBrowserDownload(blob, filename);
  return filename;
}

/**
 * Ensures snapshot HTML is available before export — uses in-memory data offline,
 * or lazy-loads missing body from Firestore `snapshotBodies/{id}`.
 */
export async function resolveExportSnapshotData(options: {
  projectId: string;
  snapshot: ExportableSnapshotRef | null;
  liveHtml: string | null;
  vfs: Record<string, VfsFile[]>;
  onLoadedBody?: (snapshotId: string, body: VersionBody) => void;
}): Promise<{ html: string; files: VfsFile[]; version: number; kind: string }> {
  const { projectId, snapshot, liveHtml, vfs, onLoadedBody } = options;

  // A version that is not loaded yet must not be replaced by the page on the screen.
  const html = (snapshot ? snapshot.html : liveHtml) ?? '';
  const kind = snapshot?.kind || 'custom';
  const version = snapshot?.v || 1;

  if (!html && snapshot) {
    const scope = persistenceScope();
    if (scope.kind !== 'account' || !scope.userId) {
      throw new Error('Obsah tejto verzie nie je lokálne dostupný.');
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('Ste offline a táto verzia ešte nie je načítaná z cloudu.');
    }
    const fetched = await loadCloudSnapshotBody(scope.userId, projectId, snapshot.id);
    if (!fetched) {
      throw new Error('Obsah tejto verzie sa v cloude nenašiel.');
    }
    onLoadedBody?.(snapshot.id, fetched);
    return { html: fetched.html, files: versionFiles(fetched), version, kind };
  }

  if (!html.trim()) {
    throw new Error('Tento projekt zatiaľ nemá vygenerovaný HTML kód na export.');
  }

  const existingFiles = snapshot ? vfs[snapshot.id] : undefined;
  const files =
    existingFiles && existingFiles.length > 0
      ? existingFiles.map(file =>
          file.name === 'index.html' && !file.content ? { ...file, content: html } : file,
        )
      : versionFiles({ html, sourceFiles: snapshot?.sourceFiles });

  return { html, files, version, kind };
}
