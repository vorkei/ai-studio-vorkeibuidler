import { clearPreviewStorage } from '../features/workspace/previewStorage';
import { sendRemainingWork, useStore } from '../stores/useAppStore';
import { fetchWithIdToken, signOutAccount } from './auth';
import { buildCleanProjectBundle, slugifyProjectName, triggerBrowserDownload } from './export/projectExport';
import { wipeAccount } from './persistence/accountWipe';
import { clearCloudSyncCacheForUser, loadCloudHomeDraft } from './persistence/cloudStore';
import { persistenceScope, type StoredProject } from './persistence/db';
import {
  listDeletedElsewhere,
  listDeletedHere,
  listPendingLocalProjects,
  readLocalWorkspace,
  selectPersistenceScope,
} from './persistence/projectStore';
import { listRecoveryEntriesForCurrentScope, type Recovery } from './persistence/recovery';
import { settleWithin } from './persistence/reconcile';
import { versionFiles } from './persistence/versionBody';

/** Work that exists only in this browser and that signing out would delete. */
export interface UnsentWork {
  title: string;
  detail: string;
}

const SEND_LIMIT_MS = 6_000;
const CHANNEL = 'vorkei-sign-out';

type TabMessage =
  | { type: 'ask'; id: string; database: string }
  | { type: 'busy'; id: string; tab: string }
  | { type: 'answer'; id: string; tab: string; unsent: UnsentWork[] }
  | { type: 'leave'; database: string };

const tabId = Math.random().toString(36).slice(2);

/** What only this tab knows about; everything else is in the shared storage of the browser. */
function unsentInThisTab(): UnsentWork[] {
  const { generating, saveOpenEditor, projectTitle } = useStore.getState();
  return [
    ...(generating ? [{ title: projectTitle, detail: 'AI ešte píše odpoveď' }] : []),
    ...(saveOpenEditor
      ? [{ title: projectTitle, detail: 'text v editore sa nedal uložiť a v zálohe nebude' }]
      : []),
  ];
}

async function sendFromThisTab(): Promise<UnsentWork[]> {
  await settleWithin(sendRemainingWork().catch(() => {}), SEND_LIMIT_MS);
  return unsentInThisTab();
}

async function askOtherTabs(database: string): Promise<UnsentWork[]> {
  if (typeof BroadcastChannel === 'undefined') return [];
  const channel = new BroadcastChannel(CHANNEL);
  const id = Math.random().toString(36).slice(2);
  const waiting = new Set<string>();
  const unsent: UnsentWork[] = [];
  let changed = () => {};
  channel.onmessage = ({ data }: MessageEvent<TabMessage>) => {
    if (data.type === 'busy' && data.id === id) waiting.add(data.tab);
    if (data.type === 'answer' && data.id === id) {
      waiting.delete(data.tab);
      unsent.push(...data.unsent);
      changed();
    }
  };
  try {
    channel.postMessage({ type: 'ask', id, database } satisfies TabMessage);
    await new Promise(resolve => setTimeout(resolve, 400));
    const answered = await settleWithin(
      new Promise<void>(resolve => {
        changed = () => waiting.size === 0 && resolve();
        changed();
      }),
      SEND_LIMIT_MS + 1_000,
    );
    if (!answered.done) unsent.push({ title: 'Iná otvorená karta', detail: 'neodpovedá, môže mať neuloženú prácu' });
    return unsent;
  } finally {
    channel.close();
  }
}

/** Answers a tab that is signing out, and leaves the account together with it. */
export function followSignOutOfOtherTabs(): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = ({ data }: MessageEvent<TabMessage>) => {
    if (!('database' in data) || data.database !== persistenceScope().databaseName) return;
    if (data.type === 'leave') {
      forgetAccountInMemory();
      return;
    }
    const { id } = data;
    channel.postMessage({ type: 'busy', id, tab: tabId } satisfies TabMessage);
    void sendFromThisTab().then(unsent =>
      channel.postMessage({ type: 'answer', id, tab: tabId, unsent } satisfies TabMessage),
    );
  };
  return () => channel.close();
}

interface LocalWork {
  projects: StoredProject[];
  journals: Recovery[];
}

async function collectLocalWork(): Promise<LocalWork> {
  const projects = [...(await listPendingLocalProjects()), ...(await listDeletedElsewhere())];
  const inCloud = await settleWithin(
    loadCloudHomeDraft(persistenceScope().userId ?? '').catch(() => null),
    4_000,
  );
  const cloudDraft = inCloud.done ? inCloud.value?.promptDraft : undefined;
  const journals: Recovery[] = [];
  for (const journal of listRecoveryEntriesForCurrentScope()) {
    const stored = await readLocalWorkspace(journal.projectId);
    const known = new Set([
      ...(stored?.snapshots ?? []).map(item => item.id),
      ...(stored?.project.conversation ?? []).map(item => item.id),
    ]);
    const lostChanges = [...(journal.changes?.snapshots ?? []), ...(journal.changes?.messages ?? [])].some(
      item => !known.has(item.id),
    );
    const lostText = Boolean(journal.promptDraft.trim()) && journal.promptDraft !== cloudDraft;
    if (lostChanges || lostText) journals.push(journal);
  }
  return { projects, journals };
}

/** Sends what can be sent and returns what would still be lost. */
export async function sendAndListUnsent(): Promise<UnsentWork[]> {
  const { databaseName } = persistenceScope();
  if (!databaseName) return [];
  const [mine, others] = await Promise.all([sendFromThisTab(), askOtherTabs(databaseName)]);
  const { projects, journals } = await collectLocalWork();
  const deletions = (await listDeletedHere()).length;
  return [
    ...projects.map(project => ({
      title: project.title,
      detail: project.deletedElsewhere ? 'vymazaný na inom zariadení, kópia je iba tu' : 'zmeny ešte nie sú v cloude',
    })),
    ...journals
      .filter(journal => !projects.some(project => project.id === journal.projectId))
      .map(journal => ({ title: journal.projectTitle, detail: 'rozpísaný text' })),
    ...(deletions > 0
      ? [{ title: 'Vymazané projekty', detail: `v cloude ešte nie sú vymazané (počet: ${deletions})` }]
      : []),
    ...mine,
    ...others,
  ];
}

/** Every version of the unsent projects as a page that opens without VORKEI, and the conversation. */
export async function downloadUnsentBackup(): Promise<void> {
  const { projects, journals } = await collectLocalWork();
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  for (const id of new Set([...projects.map(p => p.id), ...journals.map(j => j.projectId)])) {
    const journal = journals.find(item => item.projectId === id);
    const stored = await readLocalWorkspace(id);
    const title = stored?.project.title ?? journal?.projectTitle ?? 'Projekt';
    const folder = `${slugifyProjectName(title)}-${id.slice(-6)}`;
    const versions = new Map(
      [...(journal?.changes?.snapshots ?? []), ...(stored?.snapshots ?? [])]
        .filter(version => version.html)
        .map(version => [version.id, version]),
    );
    for (const version of versions.values()) {
      const files = buildCleanProjectBundle(versionFiles(version), {
        title,
        version: version.v,
        kind: version.kind ?? 'custom',
      });
      for (const file of files) zip.file(`${folder}/v${version.v}/${file.path}`, file.content);
    }
    const talk = new Map(
      [
        ...(journal?.changes?.messages ?? []).map(turn => ({ id: turn.id, role: turn.role, text: turn.text })),
        ...(stored?.project.conversation ?? []).map(turn => ({ id: turn.id, role: turn.role, text: turn.content })),
      ].map(turn => [turn.id, `${turn.role === 'user' ? 'Ty' : 'VORKEI'}:\n${turn.text}`]),
    );
    if (journal?.promptDraft.trim()) talk.set('draft', `Rozpísané zadanie:\n${journal.promptDraft}`);
    if (talk.size > 0) zip.file(`${folder}/rozhovor.txt`, [...talk.values()].join('\n\n'));
  }
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  triggerBrowserDownload(blob, `vorkei-zaloha-${new Date().toISOString().slice(0, 10)}.zip`);
}

/** Stops every running save of the account and empties the screen. */
function forgetAccountInMemory(): void {
  // Editing is closed first, otherwise it would be offered again in the next account.
  useStore.getState().setSaveOpenEditor(null);
  selectPersistenceScope({ kind: 'locked' });
  useStore.getState().newProject();
  useStore.getState().setMode('home');
  clearCloudSyncCacheForUser();
  clearPreviewStorage();
}

/** Signs out and deletes everything this browser keeps about the account. */
export async function signOutAndWipe(): Promise<void> {
  const { databaseName, userId } = persistenceScope();
  // Needs the account's token, so it goes first. Without a connection the record expires on its own.
  await settleWithin(
    fetchWithIdToken('/api/github/disconnect', { method: 'POST', credentials: 'include' }).catch(() => null),
    4_000,
  );
  if (databaseName && typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage({ type: 'leave', database: databaseName } satisfies TabMessage);
    channel.close();
  }
  forgetAccountInMemory();
  if (userId) clearCloudSyncCacheForUser(userId);
  try {
    if (databaseName) await wipeAccount(databaseName);
  } finally {
    await signOutAccount();
  }
}
