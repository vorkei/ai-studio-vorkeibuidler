import { z } from "zod";
import type { AppState } from "../../stores/useAppStore";
import { filesFor } from "../../lib/vfs/filesFor";
import {
  listMeta,
  persistenceScope,
  replaceMeta,
  saveMeta,
  subscribePersistenceScope,
} from "../persistence/db";
import { liveTabs, tabId } from "./tabId";
import { inspectProjectSources } from "../export/projectZip";

export interface CodeEditBase {
  projectId: string;
  snapshotId: string;
  liveId: string | null;
  viewingId: string | null;
  branch: string;
  source: string;
  epoch: number;
  draftId: string;
}
export interface CodeTab {
  name: string;
  draft: string;
  saved: string;
}
export function captureCodeEditBase(state: AppState): CodeEditBase | null {
  const snapshot = state.edSnap();
  if (!snapshot || state.workspaceEpoch !== persistenceScope().epoch)
    return null;
  const files = state.vfs[snapshot.id] ?? filesFor(snapshot);
  return {
    projectId: state.projectId,
    snapshotId: snapshot.id,
    liveId: state.liveId,
    viewingId: state.viewing?.id ?? null,
    branch: state.branch,
    epoch: persistenceScope().epoch,
    draftId: state.remoteSnapshotIds[snapshot.id] ?? snapshot.id,
    source: JSON.stringify({
      html: snapshot.html,
      files: files
        .map(({ name, content }) => ({ name, content }))
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    }),
  };
}
export function matchesCodeEditBase(
  state: AppState,
  base: CodeEditBase,
): boolean {
  const current = captureCodeEditBase(state);
  return (
    current !== null &&
    Object.entries(base).every(
      ([key, value]) => Reflect.get(current, key) === value,
    )
  );
}
const Tabs = z
  .array(
    z
      .object({
        name: z.string().min(1).max(200),
        saved: z.string().max(200_000),
        draft: z.string().max(200_000),
      })
      .strict(),
  )
  .max(40);
const RecordSchema = z
  .object({
    version: z.literal(1),
    source: z.string().max(12_000_000),
    tabs: Tabs,
    active: z.string().nullable(),
    time: z.number().optional(),
  })
  .strict();
type Scope = ReturnType<typeof persistenceScope>;
type DraftRecord = z.infer<typeof RecordSchema>;
const PREFIX = "code-draft:v1:";
const key = (base: CodeEditBase) =>
  PREFIX +
  encodeURIComponent(base.projectId) +
  ":" +
  encodeURIComponent(base.draftId);
/** Every browser tab writes its own record, so two open tabs never overwrite each other. */
const ownKey = async (base: CodeEditBase) => key(base) + ":" + (await tabId());

/* A draft that may not be stored (possible key, too large) still survives navigation inside the page. */
const unstored = new Map<string, DraftRecord>();
/* Writes overlap while typing. Only the latest one may decide what stays in memory. */
const revisions = new Map<string, number>();
function revise(id: string) {
  const revision = (revisions.get(id) ?? 0) + 1;
  revisions.set(id, revision);
  return () => revisions.get(id) === revision;
}
subscribePersistenceScope(() => unstored.clear());
if (typeof window !== "undefined")
  window.addEventListener("beforeunload", (event) => {
    if (unstored.size) event.preventDefault();
  });

export const isDirty = (tab: CodeTab) => tab.draft !== tab.saved;
const hasDraft = (value: unknown) => {
  const parsed = RecordSchema.safeParse(value);
  return parsed.success && parsed.data.tabs.some(isDirty);
};

export async function readCodeDraft(scope: Scope, base: CodeEditBase) {
  const own = await ownKey(base);
  const records = (await listMeta(key(base), scope.databaseName)).filter(
    (item) =>
      item.value !== null &&
      (item.key === key(base) || item.key.startsWith(key(base) + ":")),
  );
  let found = records.find((item) => item.key === own);
  if (!found) {
    // Take over a draft whose tab is closed: the newest real one first. Leave drafts of open tabs alone.
    const open = await liveTabs();
    const time = (item: { value: unknown }) =>
      Number(Reflect.get(item.value as object, "time")) || 0;
    found = records
      .filter((item) => !open.has(item.key.slice(key(base).length + 1)))
      .sort(
        (a, b) =>
          Number(hasDraft(b.value)) - Number(hasDraft(a.value)) ||
          time(b) - time(a),
      )[0];
    if (found && persistenceScope().epoch === scope.epoch)
      await replaceMeta(
        [found.key],
        { key: own, value: found.value },
        scope.databaseName,
      );
  }
  const value = found?.value ?? null;
  if (persistenceScope().epoch !== scope.epoch) return null;
  if (value === null) return null;
  const parsed = RecordSchema.safeParse(value);
  if (!parsed.success)
    throw new Error(
      "Neplatný lokálny koncept. Pôvodné zdroje zostali zachované.",
    );
  const files = parsed.data.tabs.map((tab) => ({
    name: tab.name,
    content: tab.draft,
  }));
  if (files.length && inspectProjectSources(files).errors.length)
    throw new Error("Lokálny koncept neprešiel kontrolou súborov.");
  const { time: _time, ...record } = parsed.data;
  return { ...record, stale: record.source !== base.source };
}
/** What the editor should show: the unstored text of this page, otherwise the saved draft. */
export async function loadCodeDraft(scope: Scope, base: CodeEditBase) {
  const kept = unstored.get(key(base));
  if (!kept) return readCodeDraft(scope, base);
  return { ...kept, stale: kept.source !== base.source };
}
export async function writeCodeDraft(
  scope: Scope,
  base: CodeEditBase,
  tabs: CodeTab[],
  active: string | null,
) {
  const value = {
    version: 1 as const,
    source: base.source,
    tabs,
    active,
    time: Date.now(),
  };
  const isLatest = revise(key(base));
  try {
    const record = RecordSchema.parse(value);
    const files = record.tabs.map((tab) => ({
      name: tab.name,
      content: tab.draft,
    }));
    if (files.length && inspectProjectSources(files).errors.length)
      throw new Error(
        "Koncept obsahuje nepovolené zdroje alebo možný kľúč. Nezálohoval sa.",
      );
    if (scope.databaseName === null) throw new Error("Úložisko je zamknuté.");
    const own = await ownKey(base);
    await saveMeta(own, record, scope.databaseName);
    if (isLatest()) unstored.delete(key(base));
  } catch (error) {
    if (
      isLatest() &&
      persistenceScope().epoch === scope.epoch &&
      scope.databaseName !== null
    )
      unstored.set(key(base), value);
    throw error;
  }
}
export async function clearCodeDraft(scope: Scope, base: CodeEditBase) {
  revise(key(base));
  unstored.delete(key(base));
  await replaceMeta([await ownKey(base)], null, scope.databaseName);
}
/** Signing out removes the drafts of this account from the device. */
export async function clearAllCodeDrafts(databaseName: string | null) {
  unstored.clear();
  if (databaseName === null) return;
  const records = await listMeta(PREFIX, databaseName);
  await replaceMeta(
    records.map((item) => item.key),
    null,
    databaseName,
  );
}
