import { useCallback, useEffect, useMemo, useState } from 'react';
import type { VfsFile } from '../../lib/vfs/filesFor';
import { useStore, type Snapshot } from '../../stores/useAppStore';

/** Code typed in the workspace that is not a version yet, and the question before an action would lose it. */
export function useCodeEdits(
  isolationKey: string,
  activeSnap: Snapshot | null,
  html: string | null,
) {
  const vfs = useStore(s => s.vfs);
  const saveEditedCode = useStore(s => s.saveEditedCode);
  const setSaveOpenEditor = useStore(s => s.setSaveOpenEditor);

  const activeFiles = useMemo<VfsFile[]>(() => {
    if (activeSnap && vfs[activeSnap.id]?.length) return vfs[activeSnap.id];
    if (html) return [{ name: 'index.html', content: html }];
    return [];
  }, [activeSnap, vfs, html]);

  const [activeFileName, setActiveFileName] = useState<string>('index.html');
  const [codeDrafts, setCodeDrafts] = useState<Record<string, string>>({});
  const [editNote, setEditNote] = useState('');
  const [pendingAction, setPendingAction] = useState<{ label: string; run: () => void } | null>(null);

  useEffect(() => {
    if (activeFiles.length === 0) return;
    if (!activeFiles.some(f => f.name === activeFileName)) {
      setActiveFileName(activeFiles[0].name);
    }
  }, [activeFiles, activeFileName]);

  useEffect(() => {
    setCodeDrafts({});
    setEditNote('');
    setPendingAction(null);
  }, [isolationKey, activeSnap?.id]);

  const hasUnsavedCode = useMemo(() => {
    return Object.entries(codeDrafts).some(([name, content]) => {
      const orig = activeFiles.find(f => f.name === name)?.content;
      return orig !== undefined && orig !== content;
    });
  }, [codeDrafts, activeFiles]);

  const activeFileContent = useMemo(() => {
    if (activeFileName in codeDrafts) return codeDrafts[activeFileName];
    return activeFiles.find(f => f.name === activeFileName)?.content ?? html ?? '';
  }, [activeFileName, codeDrafts, activeFiles, html]);

  const editActiveFile = (val: string) => {
    setCodeDrafts(prev => {
      const orig = activeFiles.find(f => f.name === activeFileName)?.content;
      if (orig === val) {
        const next = { ...prev };
        delete next[activeFileName];
        return next;
      }
      return { ...prev, [activeFileName]: val };
    });
  };

  const commitCodeEdits = useCallback((): boolean => {
    if (!hasUnsavedCode) return true;
    const nextFiles: VfsFile[] = activeFiles.map(f => ({
      ...f,
      content: f.name in codeDrafts ? codeDrafts[f.name] : f.content,
    }));
    const indexFile = nextFiles.find(f => f.name === 'index.html');
    const nextHtml = indexFile ? indexFile.content : (html ?? '');
    const note = editNote.trim() || `Ručná úprava (${Object.keys(codeDrafts).join(', ')})`;
    const created = saveEditedCode(nextHtml, note, nextFiles);
    if (created) {
      setCodeDrafts({});
      setEditNote('');
      setPendingAction(null);
    }
    return Boolean(created);
  }, [hasUnsavedCode, activeFiles, codeDrafts, html, editNote, saveEditedCode]);

  useEffect(() => {
    if (!hasUnsavedCode) return;
    setSaveOpenEditor(commitCodeEdits);
    return () => setSaveOpenEditor(null);
  }, [hasUnsavedCode, commitCodeEdits, setSaveOpenEditor]);

  const discardCodeEdits = useCallback(() => {
    // Otherwise the action that follows would still save the discarded text.
    setSaveOpenEditor(null);
    setCodeDrafts({});
    setEditNote('');
    setPendingAction(null);
  }, [setSaveOpenEditor]);

  const guardUnsaved = useCallback(
    (label: string, run: () => void) => {
      if (hasUnsavedCode) {
        setPendingAction({ label, run });
        return;
      }
      run();
    },
    [hasUnsavedCode],
  );

  useEffect(() => {
    if (!hasUnsavedCode) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedCode]);

  return {
    activeFiles,
    activeFileName,
    setActiveFileName,
    activeFileContent,
    editActiveFile,
    codeDrafts,
    editNote,
    setEditNote,
    hasUnsavedCode,
    commitCodeEdits,
    discardCodeEdits,
    pendingAction,
    setPendingAction,
    guardUnsaved,
  };
}

export type CodeEdits = ReturnType<typeof useCodeEdits>;
