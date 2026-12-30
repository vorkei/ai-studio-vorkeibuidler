import { useEffect, useState } from 'react';
import { Bookmark, Check, History, Pencil, Trash2, X } from 'lucide-react';
import { Button, EmptyState, IconButton, Input, Segmented } from '../../components/ui';
import { useStore } from '../../stores/useAppStore';

interface HistoryPanelProps {
  onShow: (id: string) => void;
  onRestore: (id: string) => void;
  onClose?: () => void;
}

/** All versions of the project, the newest first. */
export function HistoryPanel({ onShow, onRestore, onClose }: HistoryPanelProps) {
  const projectId = useStore(s => s.projectId);
  const snapshots = useStore(s => s.snapshots);
  const liveId = useStore(s => s.liveId);
  const viewingId = useStore(s => s.viewing?.id);
  const loadingId = useStore(s => s.loadingSnapshotBodyId);
  const hasMore = useStore(s => s.hasMoreSnapshots);
  const loadingOlder = useStore(s => s.loadingOlderSnapshots);
  const [filter, setFilter] = useState<'all' | 'pinned'>('all');
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    setRenaming(null);
    setConfirmDeleteId(null);
  }, [projectId]);

  const { loadOlderSnapshots, renameSnapshotPrompt, deleteSnapshot, pinSnapshot } = useStore.getState();
  const pinned = snapshots.filter(item => item.pinned);
  const shown = [...(filter === 'pinned' ? pinned : snapshots)].reverse();

  return (
    <div className="h-full flex flex-col bg-outer">
      <div className="h-14 pl-4 pr-2 flex items-center justify-between shrink-0">
        <h2 className="text-ui font-semibold">História verzií</h2>
        {onClose && (
          <IconButton label="Zavrieť históriu verzií" onClick={onClose}>
            <X aria-hidden="true" />
          </IconButton>
        )}
      </div>
      <div className="px-3 pb-3 shrink-0 border-b border-line">
        <Segmented
          kind="radio"
          label="Ktoré verzie ukázať"
          className="w-full"
          options={[
            { id: 'all', label: `Všetky (${snapshots.length})` },
            { id: 'pinned', label: `Pripnuté (${pinned.length})` },
          ]}
          value={filter}
          onChange={setFilter}
        />
      </div>

      <div className="flex-1 overflow-y-auto vk-scroll-clean p-3">
        {shown.length === 0 ? (
          <EmptyState
            icon={<History aria-hidden="true" />}
            title={filter === 'pinned' ? 'Žiadne pripnuté verzie' : 'Zatiaľ žiadne verzie'}
          >
            {filter === 'pinned' ? 'Pripni verziu, ku ktorej sa chceš vrátiť.' : 'Každá úprava aplikácie sa uloží sem.'}
          </EmptyState>
        ) : (
          <ol className="space-y-2">
            {shown.map(snap => {
              const isLive = snap.id === liveId;
              const isOnScreen = viewingId ? snap.id === viewingId : isLive;
              return (
                <li
                  key={snap.id}
                  aria-current={isOnScreen ? 'true' : undefined}
                  className={`rounded-md border p-3 space-y-2 ${isOnScreen ? 'border-accent bg-surface' : 'border-line bg-surface'}`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-ui font-semibold">
                      Verzia {snap.v}
                      {isLive && <span className="font-normal text-accent"> · aktívna</span>}
                    </h3>
                    <span className="text-caption text-muted tabular-nums">{snap.time}</span>
                  </div>

                  {renaming?.id === snap.id ? (
                    <form
                      onSubmit={e => {
                        e.preventDefault();
                        renameSnapshotPrompt(snap.id, renaming.text);
                        setRenaming(null);
                      }}
                      className="flex items-center gap-1"
                    >
                      <Input
                        autoFocus
                        value={renaming.text}
                        onChange={e => setRenaming({ id: snap.id, text: e.target.value })}
                        aria-label="Nový popis verzie"
                      />
                      <IconButton label="Uložiť popis" type="submit" variant="primary">
                        <Check aria-hidden="true" />
                      </IconButton>
                      <IconButton label="Zrušiť premenovanie" onClick={() => setRenaming(null)}>
                        <X aria-hidden="true" />
                      </IconButton>
                    </form>
                  ) : (
                    <p className="text-ui text-muted line-clamp-2 break-words">{snap.prompt}</p>
                  )}

                  {confirmDeleteId === snap.id ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex-1 text-ui">Naozaj odstrániť?</span>
                      <Button size="tight" onClick={() => setConfirmDeleteId(null)}>
                        Nechať
                      </Button>
                      <Button
                        size="tight"
                        variant="danger"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          void deleteSnapshot(snap.id);
                        }}
                      >
                        Odstrániť
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1 -ml-3 -mb-1">
                      <Button size="tight" variant="ghost" disabled={loadingId === snap.id} onClick={() => onShow(snap.id)}>
                        {loadingId === snap.id ? 'Načítavam…' : 'Zobraziť'}
                      </Button>
                      {!isLive && (
                        <Button
                          size="tight"
                          variant="ghost"
                          disabled={loadingId === snap.id}
                          onClick={() => onRestore(snap.id)}
                        >
                          Obnoviť
                        </Button>
                      )}
                      <span className="ml-auto -mr-2 flex">
                        <IconButton
                          label={`Premenovať verziu ${snap.v}`}
                          onClick={() => setRenaming({ id: snap.id, text: snap.prompt })}
                        >
                          <Pencil aria-hidden="true" />
                        </IconButton>
                        {!isLive && (
                          <IconButton label={`Odstrániť verziu ${snap.v}`} onClick={() => setConfirmDeleteId(snap.id)}>
                            <Trash2 aria-hidden="true" />
                          </IconButton>
                        )}
                        <IconButton
                          label={`${snap.pinned ? 'Odopnúť' : 'Pripnúť'} verziu ${snap.v}`}
                          aria-pressed={Boolean(snap.pinned)}
                          onClick={() => pinSnapshot(snap.id)}
                        >
                          <Bookmark className={snap.pinned ? 'text-accent fill-current' : ''} aria-hidden="true" />
                        </IconButton>
                      </span>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        {hasMore && (
          <Button className="w-full mt-3" busy={loadingOlder} disabled={loadingOlder} onClick={() => void loadOlderSnapshots()}>
            {loadingOlder ? 'Načítavam…' : 'Načítať staršie verzie'}
          </Button>
        )}
      </div>
    </div>
  );
}
