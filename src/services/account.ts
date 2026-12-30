import { deleteUser, reauthenticateWithPopup } from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase';
import { sendRemainingWork } from '../stores/useAppStore';
import { fetchWithIdToken } from './auth';
import { triggerBrowserDownload } from './export/projectExport';
import { addWork } from './export/workZip';
import { wipeAccount } from './persistence/accountWipe';
import { deleteAllCloudData, listAllCloudProjects, loadAccountRecords } from './persistence/cloudAccount';
import { clearCloudSyncCacheForUser, loadCloudSnapshotBody, loadCompleteCloudProject } from './persistence/cloudStore';
import { loadProjects, persistenceScope } from './persistence/db';
import { listDeletedElsewhere, readLocalWorkspace } from './persistence/projectStore';
import { sortMessages } from './persistence/messageOrder';
import { listRecoveryEntriesForCurrentScope } from './persistence/recovery';
import { settleWithin } from './persistence/reconcile';
import { leaveAccountInEveryTab } from './signOut';

/** What the server alone knows: the connected GitHub account and today's use of AI. */
async function serverRecords() {
  const read = async (url: string): Promise<unknown> => {
    const response = await fetchWithIdToken(url, { credentials: 'include' });
    return response.ok ? ((await response.json()) as unknown) : 'nepodarilo sa zistiť';
  };
  const [github, usage] = await Promise.all([read('/api/github/status'), read('/api/usage')]);
  return { github, usage };
}

/** The whole project: what the cloud has together with what is still only in this browser. */
async function readWholeProject(uid: string, id: string) {
  const [cloud, local] = await Promise.all([loadCompleteCloudProject(uid, id), readLocalWorkspace(id)]);
  const versions = new Map((local?.snapshots ?? []).map(version => [version.id, version]));
  for (const version of cloud.snapshots) {
    const html = versions.get(version.id)?.html;
    versions.set(version.id, { ...versions.get(version.id), ...version, ...(html ? { html } : {}) });
  }
  const turns = new Map(
    [
      ...(local?.project.conversation ?? []).map(({ content, ...turn }, index) => ({ ...turn, id: turn.id ?? `local-${index}`, text: content })),
      ...cloud.messages,
    ].map(turn => [turn.id, turn]),
  );
  return {
    project: cloud.project ?? local?.project ?? null,
    versions: [...versions.values()].toSorted((a, b) => a.v - b.v),
    messages: sortMessages([...turns.values()]),
  };
}

export interface ExportResult {
  projects: number;
  /** Versions whose content is neither in the cloud nor here. */
  missing: string[];
}

/** Downloads everything about the account: readable apps and conversations, and all records as data. */
export async function downloadAccountData(onProgress: (done: number, all: number) => void): Promise<ExportResult> {
  const { userId } = persistenceScope();
  const user = auth.currentUser;
  if (!userId || user?.uid !== userId) throw new Error('Účet nie je prihlásený.');
  await settleWithin(sendRemainingWork().catch(() => {}), 6_000);

  const [{ default: JSZip }, inCloud, here, onlyHere, records, server] = await Promise.all([
    import('jszip'),
    listAllCloudProjects(userId),
    loadProjects(),
    listDeletedElsewhere(),
    loadAccountRecords(userId),
    serverRecords(),
  ]);
  const journals = listRecoveryEntriesForCurrentScope();
  const ids = [
    ...new Set([
      ...inCloud.map(project => project.id),
      ...[...here, ...onlyHere].map(project => project.id),
      ...journals.filter(journal => journal.promptDraft.trim()).map(journal => journal.projectId),
    ]),
  ];

  const zip = new JSZip();
  const missing: string[] = [];
  const projects = [];
  for (const [index, id] of ids.entries()) {
    onProgress(index, ids.length);
    const { project, versions, messages } = await readWholeProject(userId, id);
    const draft = journals.find(journal => journal.projectId === id)?.promptDraft;
    const title = project?.title ?? 'Rozpísaný nápad';
    const whole = [];
    for (const version of versions) {
      const body = version.html ? version : await loadCloudSnapshotBody(userId, id, version.id);
      if (body) whole.push({ ...version, html: body.html, ...(body.sourceFiles ? { sourceFiles: body.sourceFiles } : {}) });
      else missing.push(`${title} v${version.v}`);
    }
    addWork(zip, { id, title, versions: whole, turns: messages, ...(draft ? { draft } : {}) });
    projects.push({
      ...(project ?? { title }),
      id,
      ...(draft ? { draft } : {}),
      messages,
      // The code is in the folders.
      versions: versions.map(({ html: _html, sourceFiles: _files, ...version }) => version),
    });
  }

  const data = {
    exportedAt: new Date().toISOString(),
    account: {
      id: user.uid,
      email: user.email,
      name: user.displayName,
      photoURL: user.photoURL,
      createdAt: user.metadata.creationTime,
      lastSignInAt: user.metadata.lastSignInTime,
    },
    ...records,
    server,
    projects,
    missing,
  };
  zip.file('udaje.json', JSON.stringify(data, null, 2));
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  triggerBrowserDownload(blob, `vorkei-moje-udaje-${data.exportedAt.slice(0, 10)}.zip`);
  return { projects: ids.length, missing };
}

/** Google lets an account be deleted only a few minutes after a sign-in. */
const FRESH_SIGN_IN_MS = 4 * 60_000;

export interface AccountToDelete {
  userId: string;
  databaseName: string;
}

export function accountToDelete(): AccountToDelete | null {
  const { userId, databaseName } = persistenceScope();
  return userId && databaseName ? { userId, databaseName } : null;
}

/**
 * Deletes the account for ever. Every step can be repeated, so after a failure it starts again from the
 * beginning. The sign-in goes last, because the steps before need it.
 */
export async function deleteAccount({ userId, databaseName }: AccountToDelete): Promise<void> {
  const user = auth.currentUser;
  if (user?.uid !== userId) throw new Error('Účet nie je prihlásený.');
  const { authTime } = await user.getIdTokenResult();
  // Before anything is deleted, and right after the press, otherwise the browser would block the window.
  if (Date.now() - Date.parse(authTime) > FRESH_SIGN_IN_MS) await reauthenticateWithPopup(user, googleProvider);

  const github = await fetchWithIdToken('/api/github/disconnect', { method: 'POST', credentials: 'include' });
  if (!github.ok) throw new Error('GitHub sa nepodarilo odpojiť.');
  leaveAccountInEveryTab(databaseName);
  await deleteAllCloudData(userId);
  clearCloudSyncCacheForUser(userId);
  await wipeAccount(databaseName);
  await deleteUser(user);
}
