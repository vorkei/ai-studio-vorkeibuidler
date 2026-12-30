import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, FolderOpen, LogOut, Menu as MenuIcon, MoreHorizontal, Pencil, RotateCcw, Trash2, UserRound } from 'lucide-react';
import type { ActiveAccountInfo } from '../services/auth';
import { useOnline } from '../services/useOnline';
import { formatClockTime, formatRelativeTime } from '../lib/utils';
import { getRecoveryOverwriteInfo, isRedundantRecovery, useStore } from '../stores/useAppStore';
import { useSignOut } from '../stores/useSignOut';
import { InstallApp } from './InstallApp';
import { Button, Dialog, IconButton, Menu, Notice, Wordmark, type MenuAction } from './ui';

interface TopBarProps {
  onOpenProjects: () => void;
  accountInfo: ActiveAccountInfo;
}

const icon = (Icon: typeof Trash2) => <Icon className="w-4 h-4" aria-hidden="true" />;

export function TopBar({ onOpenProjects, accountInfo }: TopBarProps) {
  const st = useStore();
  const titleRef = useRef<HTMLInputElement>(null);
  const online = useOnline();
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [dialog, setDialog] = useState<'reload' | 'overwrite' | null>(null);
  const closeDialog = () => setDialog(null);

  useEffect(() => {
    if (st.titleEditing) titleRef.current?.select();
  }, [st.titleEditing]);

  const commitTitle = () => {
    st.setTitleEditing(false);
    if (st.saveStatus === 'dirty') void st.persistNow();
  };

  const retry = st.saveStatus === 'error';
  const conflict = st.saveStatus === 'conflict';
  const redundantRecovery = isRedundantRecovery(st.recovery, st.promptDraft, st.projectTitle);
  const visibleRecovery = redundantRecovery ? null : st.recovery;
  const timestamp = st.lastSavedAt ?? st.lastDraftSavedAt;

  // The dot is quiet when all is well; a colour means that something is going on.
  let dot = 'bg-dim';
  let statusText = 'Cloud';
  if (!online) {
    dot = 'bg-amber';
    statusText = 'Offline';
  } else if (st.generating) {
    dot = 'bg-accent animate-breathe';
    statusText = st.streamingPhase === 'code' ? 'Generujem kód…' : 'Generujem…';
  } else if (retry) {
    dot = 'bg-danger';
    statusText = 'Chyba uloženia';
  } else if (conflict) {
    dot = 'bg-amber';
    statusText = 'Novšia verzia';
  } else if (st.saveStatus === 'saving') {
    dot = 'bg-dim animate-breathe';
    statusText = 'Ukladám…';
  } else if (st.saveStatus === 'dirty') {
    dot = 'bg-amber';
    statusText = 'Neuložené';
  } else if (st.saveStatus === 'local') {
    statusText = 'V zariadení';
  } else if (timestamp) {
    statusText = `Cloud · ${formatClockTime(timestamp)}`;
  }

  const recoverySummary = visibleRecovery
    ? [
        visibleRecovery.changes?.snapshots?.length
          ? `${visibleRecovery.changes.snapshots.length} snímka`
          : null,
        visibleRecovery.changes?.messages?.length
          ? `${visibleRecovery.changes.messages.length} správy`
          : null,
        visibleRecovery.promptDraft.trim() ? 'rozpísaný nápad' : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  const recoverySnippet = visibleRecovery?.promptDraft?.trim()
    ? visibleRecovery.promptDraft.trim().slice(0, 110) +
      (visibleRecovery.promptDraft.trim().length > 110 ? '…' : '')
    : '';

  const overwriteInfo = getRecoveryOverwriteInfo({
    recovery: visibleRecovery,
    promptDraft: st.promptDraft,
    projectTitle: st.projectTitle,
    snapshots: st.snapshots,
    messages: st.messages,
    projectId: st.projectId,
  });

  const hasExtendedRecovery =
    !!visibleRecovery &&
    (!!visibleRecovery.changes?.snapshots?.length || !!visibleRecovery.changes?.messages?.length);

  useEffect(() => {
    setConfirmDiscardOpen(false);
  }, [visibleRecovery?.key]);

  const handleRecoverClick = () => {
    const result = st.recoverDraft();
    if (!result.ok && result.reason === 'would_overwrite') setDialog('overwrite');
  };

  const handleDiscardClick = () => {
    if (hasExtendedRecovery && !confirmDiscardOpen) {
      setConfirmDiscardOpen(true);
      return;
    }
    setConfirmDiscardOpen(false);
    st.dismissRecovery();
  };

  const isSubView = st.mode !== 'home';
  const accountItems: MenuAction[] = [
    { id: 'projects', label: 'Všetky projekty', icon: icon(FolderOpen), onSelect: onOpenProjects },
    ...(st.mode === 'work'
      ? [{ id: 'rename', label: 'Premenovať projekt', icon: icon(Pencil), onSelect: () => st.setTitleEditing(true) }]
      : []),
    {
      id: 'navigation',
      label: 'Navigácia',
      icon: icon(MenuIcon),
      compactOnly: true,
      onSelect: () => st.setMobileSidebarOpen(true),
    },
    ...(accountInfo.isPilot
      ? []
      : [{ id: 'account', label: 'Účet a údaje', icon: icon(UserRound), onSelect: () => st.goAccount() }]),
    { id: 'leave', label: 'Odhlásiť sa', icon: icon(LogOut), danger: true, onSelect: () => void useSignOut.getState().start() },
  ];

  return (
    <div className="shrink-0 z-30 bg-canvas pt-[env(safe-area-inset-top)] border-b border-line">
      <header className="h-14 px-3 sm:px-4 flex items-center gap-2">
        <div className="lg:hidden shrink-0">
          {isSubView ? (
            <IconButton id="mobileBackBtn" label="Späť domov" onClick={st.goHome}>
              {icon(ChevronLeft)}
            </IconButton>
          ) : (
            <IconButton id="mobileDrawerBtn" label="Otvoriť navigáciu" onClick={() => st.setMobileSidebarOpen(true)}>
              {icon(MenuIcon)}
            </IconButton>
          )}
        </div>

        <div className="flex-1 min-w-0 flex items-center gap-x-3 max-lg:justify-center">
          {st.mode === 'home' && <Wordmark className="lg:hidden text-body" />}
          {st.mode === 'editor' && <span className="text-body font-semibold truncate">Šablóny</span>}
          {st.mode === 'account' && <span className="text-body font-semibold truncate">Účet</span>}
          {st.mode === 'work' &&
            (st.titleEditing ? (
              <input
                ref={titleRef}
                value={st.projectTitle}
                onChange={e => st.setTitle(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={e => {
                  if (e.key === 'Enter') commitTitle();
                }}
                aria-label="Názov projektu"
                className="min-h-9 w-full max-w-xs px-3 rounded-sm bg-raised border border-line-strong text-body font-semibold text-ink"
              />
            ) : (
              <button
                type="button"
                id="sessionTitle"
                onClick={() => st.setTitleEditing(true)}
                title="Premenovať projekt"
                className="min-h-9 min-w-0 px-2 -mx-2 rounded-sm text-body font-semibold truncate hover:bg-hover"
              >
                {st.projectTitle}
              </button>
            ))}
          <div
            id="saveStatus"
            role="status"
            aria-live="polite"
            className="inline-flex shrink-0 items-center gap-2 text-caption text-muted tabular-nums whitespace-nowrap"
          >
            <span className={`w-2 h-2 rounded-pill ${dot}`} aria-hidden="true" />
            {statusText}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <Menu
            label="Účet a menu"
            open={st.settingsOpen}
            onOpenChange={st.setSettingsOpen}
            items={accountItems}
            header={
              <div className="px-3 py-2 mb-2 border-b border-line">
                <div className="text-ui font-semibold truncate">{accountInfo.displayName}</div>
                {accountInfo.email && <div className="text-caption text-muted truncate">{accountInfo.email}</div>}
              </div>
            }
            trigger={props => (
              <IconButton id="settingsBtn" label="Účet a menu" {...props}>
                {icon(MoreHorizontal)}
              </IconButton>
            )}
          />
        </div>
      </header>

      {(visibleRecovery || conflict || retry || !online) && (
        <div className="px-3 sm:px-4 pb-3 space-y-2" role="region" aria-label="Stav uloženia a obnovy">
          {!online && (
            <Notice tone="offline">Bez pripojenia. AI teraz netvorí, zmeny sa ukladajú lokálne.</Notice>
          )}

          {retry && (
            <Notice
              tone="error"
              actions={
                <Button icon={icon(RotateCcw)} onClick={() => void st.persistNow()}>
                  Skúsiť znova
                </Button>
              }
            >
              Zmeny sa nepodarilo uložiť. Koncept zostáva v pamäti.
            </Notice>
          )}

          {conflict && (
            <Notice
              tone="warn"
              actions={
                <>
                  <Button onClick={() => setDialog('reload')}>Načítať novšiu</Button>
                  <Button variant="primary" onClick={() => void st.saveLocalCopy()}>
                    Uložiť moju kópiu
                  </Button>
                </>
              }
            >
              V inej karte bola uložená novšia verzia tohto projektu.
            </Notice>
          )}

          {visibleRecovery && (
            <Notice
              tone="info"
              actions={
                confirmDiscardOpen ? (
                  <>
                    <Button onClick={() => setConfirmDiscardOpen(false)}>Zrušiť</Button>
                    <Button variant="danger" icon={icon(Trash2)} onClick={handleDiscardClick}>
                      Zahodiť
                    </Button>
                  </>
                ) : (
                  <>
                    <Button variant="ghost" onClick={handleDiscardClick}>
                      Zahodiť
                    </Button>
                    <Button variant="primary" onClick={handleRecoverClick}>
                      Obnoviť
                    </Button>
                  </>
                )
              }
            >
              <strong className="font-semibold">Rozpracovaná verzia</strong>
              <span className="text-muted">
                {' · '}
                {visibleRecovery.projectTitle}
                {visibleRecovery.savedAt ? ` · ${formatRelativeTime(visibleRecovery.savedAt)}` : ''}
              </span>
              <span className="block text-caption text-muted line-clamp-2">
                {recoverySummary}
                {recoverySnippet ? `: „${recoverySnippet}“` : ''}
              </span>
            </Notice>
          )}
        </div>
      )}
      <InstallApp variant="offer" />

      <Dialog
        open={dialog === 'reload' && conflict}
        onClose={closeDialog}
        title="Načítať novšiu verziu?"
        description="Lokálne neuložené zmeny sa zahodia. Môžeš ich najprv uložiť ako samostatnú kópiu."
        width="sm"
        footer={
          <>
            <Button onClick={closeDialog} data-autofocus>
              Zrušiť
            </Button>
            <Button
              onClick={() => {
                closeDialog();
                void st.saveLocalCopy();
              }}
            >
              Uložiť kópiu
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                closeDialog();
                void st.restoreFromDb(st.projectId);
              }}
            >
              Načítať a zahodiť
            </Button>
          </>
        }
      />

      <Dialog
        open={dialog === 'overwrite' && !!visibleRecovery}
        onClose={closeDialog}
        title="Prepísať otvorený projekt?"
        description="Obnovená verzia nahradí to, čo máš teraz otvorené."
        width="sm"
        footer={
          <>
            <Button onClick={closeDialog} data-autofocus>
              Zrušiť
            </Button>
            {overwriteInfo.currentSnapshotsCount > 0 && (
              <Button
                onClick={() => {
                  closeDialog();
                  st.recoverDraft({ force: true, preserveCurrentAsCopy: true });
                }}
              >
                Zálohovať a obnoviť
              </Button>
            )}
            <Button
              variant="danger"
              onClick={() => {
                closeDialog();
                st.recoverDraft({ force: true });
              }}
            >
              Prepísať a obnoviť
            </Button>
          </>
        }
      >
        <dl className="space-y-3 text-ui">
          <div>
            <dt className="text-muted">Teraz otvorené</dt>
            <dd className="font-medium truncate">{overwriteInfo.currentProjectTitle}</dd>
          </div>
          <div>
            <dt className="text-muted">Obnoví sa</dt>
            <dd className="font-medium truncate">{visibleRecovery?.projectTitle}</dd>
          </div>
        </dl>
      </Dialog>
    </div>
  );
}
