import type { VfsFile } from '../../lib/vfs/filesFor';
import { versionFiles, type VersionBody } from '../../services/persistence/versionBody';
import type { Message, Snapshot, AppState } from './types';

/** Rebuilds the file tree of each version that has a body. */
export function buildVfs(snapshots: Snapshot[]): Record<string, VfsFile[]> {
  const vfs: Record<string, VfsFile[]> = {};
  for (const snapshot of snapshots) {
    if (snapshot.html) vfs[snapshot.id] = versionFiles(snapshot);
  }
  return vfs;
}

/** Puts a version body that was read from the cloud into the open project. */
export function withLoadedBody(state: AppState, id: string, body: VersionBody): Partial<AppState> {
  return {
    snapshots: state.snapshots.map(item => (item.id === id ? { ...item, ...body } : item)),
    vfs: { ...state.vfs, [id]: versionFiles(body) },
    viewing: state.viewing?.id === id ? { ...state.viewing, ...body } : state.viewing,
  };
}

/** Text typed in the editor becomes a version before the screen changes. False when that is not possible. */
export function closeEditor({ saveOpenEditor }: AppState): boolean {
  return !saveOpenEditor || saveOpenEditor();
}

/** Messages worth keeping: an answer that is still coming or did not finish is not one of them. */
export function finishedMessages(messages: Message[]): Message[] {
  return messages.filter(m => m.done !== false && !m.failed);
}
