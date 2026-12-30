import { Button, Input, Segmented } from '../../components/ui';
import type { CodeEdits } from './useCodeEdits';

export function CodePane({ edits }: { edits: CodeEdits }) {
  const {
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
  } = edits;

  return (
    <div className="h-full flex flex-col bg-code">
      <div className="px-3 py-2 border-b border-line flex flex-wrap items-center gap-2 shrink-0">
        {activeFiles.length > 1 ? (
          <Segmented
            kind="toggle"
            label="Súbory"
            className="max-w-full overflow-x-auto vk-scroll-clean"
            options={activeFiles.map(file => ({
              id: file.name,
              label: file.name,
              mark: file.name in codeDrafts && codeDrafts[file.name] !== file.content && (
                <span className="w-2 h-2 shrink-0 rounded-pill bg-amber" title="Neuložené" />
              ),
            }))}
            value={activeFileName}
            onChange={setActiveFileName}
          />
        ) : (
          <span className="px-1 font-mono text-ui text-muted">{activeFileName}</span>
        )}
        {hasUnsavedCode && (
          <div className="flex-1 flex flex-wrap items-center justify-end gap-2">
            <Input
              value={editNote}
              onChange={e => setEditNote(e.target.value)}
              placeholder="Poznámka k verzii…"
              aria-label="Poznámka k novej verzii"
              className="flex-1 basis-40 max-w-xs"
            />
            <Button size="tight" variant="ghost" onClick={discardCodeEdits}>
              Zahodiť
            </Button>
            <Button
              size="tight"
              variant="primary"
              onClick={commitCodeEdits}
              title="Uložiť úpravy ako novú verziu (Ctrl+S)"
            >
              Uložiť verziu
            </Button>
          </div>
        )}
      </div>

      <textarea
        value={activeFileContent}
        onChange={e => editActiveFile(e.target.value)}
        spellCheck={false}
        aria-label={`Editor súboru ${activeFileName}`}
        className="flex-1 w-full min-h-72 p-4 bg-code text-ink font-mono text-ui resize-none focus-visible:-outline-offset-2"
      />
    </div>
  );
}
