import type JSZip from 'jszip';
import { versionFiles, type VersionBody } from '../persistence/versionBody';
import { buildCleanProjectBundle, slugifyProjectName } from './projectExport';

export interface WorkToZip {
  id: string;
  title: string;
  versions: Array<VersionBody & { v: number; kind?: string }>;
  turns: Array<{ role: string; text: string }>;
  draft?: string;
}

/** Every version as a page that opens without VORKEI, and the conversation as plain text. */
export function addWork(zip: JSZip, { id, title, versions, turns, draft }: WorkToZip): void {
  const folder = `${slugifyProjectName(title)}-${id.slice(-6)}`;
  for (const version of versions) {
    const files = buildCleanProjectBundle(versionFiles(version), { title, version: version.v, kind: version.kind ?? 'custom' });
    for (const file of files) zip.file(`${folder}/v${version.v}/${file.path}`, file.content);
  }
  const talk = turns.map(turn => `${turn.role === 'user' ? 'Ty' : 'VORKEI'}:\n${turn.text}`);
  if (draft?.trim()) talk.push(`Rozpísané zadanie:\n${draft}`);
  if (talk.length > 0) zip.file(`${folder}/rozhovor.txt`, talk.join('\n\n'));
}
