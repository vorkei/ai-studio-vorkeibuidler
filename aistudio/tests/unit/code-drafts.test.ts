import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "fake-indexeddb/auto";
import { useStore } from "../../src/stores/useAppStore";
import { selectPersistenceScope } from "../../src/services/persistence/projectStore";
import {
  listMeta,
  loadMeta,
  persistenceScope,
  saveMeta,
} from "../../src/services/persistence/db";
import { authApi } from "../../src/services/auth";
import { BLUEPRINT_REGISTRY } from "../../src/templates/registry";
import {
  captureCodeEditBase,
  matchesCodeEditBase,
  clearCodeDraft,
  loadCodeDraft,
  readCodeDraft,
  writeCodeDraft,
} from "../../src/services/editor/codeDrafts";
let serial = 0;
function seed(owner: string, localId = "s", remote = false) {
  selectPersistenceScope({ kind: "account", userId: owner });
  useStore.getState().newProject();
  useStore.setState({
    projectId: "p",
    remoteSnapshotIds: remote ? { [localId]: "remote-s" } : {},
    snapshots: [
      {
        id: localId,
        v: 1,
        prompt: "fixture",
        kind: "manual",
        time: "test",
        html: "<main/>",
      },
    ],
    liveId: localId,
    vfs: {
      [localId]: [{ name: "index.html", content: "original", modified: false }],
    },
  });
  return captureCodeEditBase(useStore.getState())!;
}
const tabs = [
  { name: "index.html", saved: "original", draft: "private draft" },
];
beforeEach(() => {
  serial++;
});
afterEach(() => {
  selectPersistenceScope({ kind: "pilot" });
  useStore.getState().newProject();
});
describe("scoped editor metadata", () => {
  it("restores a draft after actual template persistence changes only the live file order", async () => {
    selectPersistenceScope({ kind: "account", userId: "order-" + serial });
    useStore.getState().newProject();
    useStore.getState().stageTemplate(BLUEPRINT_REGISTRY[1]);
    expect(useStore.getState().approveStagedRun()).toBe(true);
    const before = captureCodeEditBase(useStore.getState())!;
    const files = structuredClone(useStore.getState().vfs[before.snapshotId]);
    const css = files.find((file) => file.name === "src/index.css")!;
    expect(await useStore.getState().persistNow()).toBe(true);
    const pending = [
      {
        name: css.name,
        saved: css.content,
        draft: css.content + "\n/* unsaved colour adjustment */",
      },
    ];
    await writeCodeDraft(persistenceScope(), before, pending, css.name);
    useStore.getState().newProject();
    await useStore.getState().restoreFromDb();
    const after = captureCodeEditBase(useStore.getState())!;
    const restoredFiles = useStore.getState().vfs[after.snapshotId];
    expect(restoredFiles.map((file) => file.name)).not.toEqual(
      files.map((file) => file.name),
    );
    expect(after).toEqual(before);
    expect(matchesCodeEditBase(useStore.getState(), before)).toBe(true);
    expect(await readCodeDraft(persistenceScope(), after)).toMatchObject({
      stale: false,
      tabs: pending,
    });
    expect(restoredFiles.find((file) => file.name === css.name)?.content).toBe(
      css.content,
    );
  });
  it("keeps equal project/snapshot IDs isolated by owner", async () => {
    const a = seed("a" + serial);
    await writeCodeDraft(persistenceScope(), a, tabs, "index.html");
    const b = seed("b" + serial);
    expect(await readCodeDraft(persistenceScope(), b)).toBeNull();
    const restored = seed("a" + serial);
    expect((await readCodeDraft(persistenceScope(), restored))?.tabs).toEqual(
      tabs,
    );
    expect(matchesCodeEditBase(useStore.getState(), a)).toBe(false);
  });
  it("binds in-flight writes and reads to their captured database/epoch", async () => {
    const a = seed("write-a" + serial),
      scope = persistenceScope(),
      writing = writeCodeDraft(scope, a, tabs, "index.html");
    const b = seed("write-b" + serial);
    await writing;
    expect(await readCodeDraft(persistenceScope(), b)).toBeNull();
    seed("write-a" + serial);
    const reading = readCodeDraft(
      persistenceScope(),
      captureCodeEditBase(useStore.getState())!,
    );
    seed("write-b" + serial);
    expect(await reading).toBeNull();
  });
  it("restores remote draft identity across local snapshot ID remapping", async () => {
    const first = seed("remote" + serial, "local-one", true);
    await writeCodeDraft(persistenceScope(), first, tabs, "index.html");
    const second = seed("remote" + serial, "local-two", true);
    expect((await readCodeDraft(persistenceScope(), second))?.tabs).toEqual(
      tabs,
    );
  });
  it("flags changed source without deleting the recoverable draft", async () => {
    const base = seed("stale" + serial);
    await writeCodeDraft(persistenceScope(), base, tabs, "index.html");
    useStore.setState({
      vfs: {
        s: [{ name: "index.html", content: "new source", modified: false }],
      },
    });
    const result = await readCodeDraft(
      persistenceScope(),
      captureCodeEditBase(useStore.getState())!,
    );
    expect(result?.stale).toBe(true);
    expect(result?.tabs[0].draft).toBe("private draft");
  });
  it.each([
    { name: "../x", saved: "", draft: "x" },
    { name: "src/config.ts", saved: "", draft: "ghp_" + "FAKE".repeat(5) },
    { name: "src/a.ts", saved: "", draft: "x".repeat(200_001) },
  ])("does not persist invalid draft $name", async (tab) => {
    const base = seed("bad" + serial);
    await expect(
      writeCodeDraft(persistenceScope(), base, [tab], tab.name),
    ).rejects.toThrow();
    expect(await readCodeDraft(persistenceScope(), base)).toBeNull();
  });
  it("refuses locked persistence", async () => {
    const base = seed("lock" + serial);
    selectPersistenceScope({ kind: "locked" });
    await expect(
      writeCodeDraft(persistenceScope(), base, tabs, "index.html"),
    ).rejects.toThrow();
    expect(captureCodeEditBase(useStore.getState())).toBeNull();
  });
});

describe("drafts of closed tabs and sign-out", () => {
  const record = (draft: string, source: string, time: number) => ({
    version: 1,
    source,
    active: "index.html",
    time,
    tabs: [{ name: "index.html", saved: "original", draft }],
  });
  const prefix = (id = "p", snapshot = "s") => `code-draft:v1:${id}:${snapshot}`;
  const text = async (base: ReturnType<typeof seed>) =>
    (await readCodeDraft(persistenceScope(), base))?.tabs[0].draft;

  it("takes over drafts of closed tabs newest first and loses none", async () => {
    const base = seed("closed-" + serial);
    await saveMeta(prefix(), { ...record("old format", base.source, 0), time: undefined });
    await saveMeta(prefix() + ":a", record("older", base.source, 1));
    await saveMeta(prefix() + ":b", record("newer", base.source, 2));
    await saveMeta(prefix("p", "s2") + ":c", record("other version", base.source, 9));
    for (const expected of ["newer", "older", "old format"]) {
      expect(await text(base)).toBe(expected);
      expect(await text(base)).toBe(expected);
      await clearCodeDraft(persistenceScope(), base);
    }
    expect(await text(base)).toBeUndefined();
    expect(await loadMeta(prefix("p", "s2") + ":c")).not.toBeNull();
  });

  it("removes every draft of the account on sign-out, but not when it fails", async () => {
    const other = seed("other-" + serial);
    await writeCodeDraft(persistenceScope(), other, tabs, "index.html");
    const base = seed("signout-" + serial);
    await writeCodeDraft(persistenceScope(), base, tabs, "index.html");
    const fetched = vi.spyOn(globalThis, "fetch");
    fetched.mockResolvedValueOnce(new Response("{}", { status: 500 }));
    await authApi.logout();
    expect(await text(base)).toBe("private draft");
    fetched.mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }));
    await authApi.logout();
    fetched.mockRestore();
    expect(await listMeta("code-draft:")).toEqual([]);
    seed("other-" + serial);
    expect(await text(other)).toBe("private draft");
  });

  it("keeps the newest text whichever write finishes last", async () => {
    const base = seed("race-" + serial);
    const scope = persistenceScope();
    const risky = `const k = 'ghp_${"A1b2".repeat(6)}';`;
    const write = (draft: string) =>
      writeCodeDraft(scope, base, [{ ...tabs[0], draft }], "index.html").catch(() => {});
    const shown = async () => (await loadCodeDraft(scope, base))?.tabs[0].draft;
    await Promise.all([write("older"), write(risky)]);
    expect(await shown()).toBe(risky);
    await Promise.all([write(risky), write("fixed")]);
    expect(await shown()).toBe("fixed");
    await Promise.all([write(risky), clearCodeDraft(scope, base)]);
    expect(await shown()).toBeUndefined();
  });
});
