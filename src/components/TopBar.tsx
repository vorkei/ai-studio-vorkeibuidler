import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  CloudOff,
  FolderOpen,
  History,
  LogOut,
  Menu,
  MoreHorizontal,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { ActiveAccountInfo, QuotaInfo } from '../services/auth';
import { useOnline } from '../services/useOnline';
import { formatClockTime, formatRelativeTime } from '../lib/utils';
import { getRecoveryOverwriteInfo, isRedundantRecovery, useStore } from '../stores/useAppStore';
import { useSignOut } from '../stores/useSignOut';
import { PWAInstallButton } from './PWAInstallButton';

interface TopBarProps {
  onOpenProjects?: () => void;
  quota?: QuotaInfo;
  accountLabel?: string;
  accountInfo?: ActiveAccountInfo;
}

export function TopBar({ onOpenProjects, quota, accountLabel, accountInfo }: TopBarProps) {
  const st = useStore();
  const confirmReload = useRef<HTMLDialogElement>(null);
  const confirmOverwrite = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const online = useOnline();
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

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
  const expanded = !!visibleRecovery || conflict || retry || !online;

  const timestamp = st.lastSavedAt ?? st.lastDraftSavedAt;

  // Determine real live status text & dot color matching prototype header grammar.
  let dotClass = 'vk-status-dot';
  let statusText = 'Cloud';
  if (!online) {
    dotClass = 'vk-status-dot vk-status-dot--amber';
    statusText = 'Offline';
  } else if (st.generating) {
    dotClass = 'vk-status-dot animate-pulse';
    statusText = st.streamingPhase === 'code' ? 'Generujem kód…' : 'Generujem…';
  } else if (retry) {
    dotClass = 'vk-status-dot vk-status-dot--danger';
    statusText = 'Chyba uloženia';
  } else if (conflict) {
    dotClass = 'vk-status-dot vk-status-dot--amber';
    statusText = 'Novšia verzia';
  } else if (st.saveStatus === 'saving') {
    dotClass = 'vk-status-dot animate-pulse';
    statusText = 'Ukladám…';
  } else if (st.saveStatus === 'dirty') {
    dotClass = 'vk-status-dot vk-status-dot--amber';
    statusText = 'Neuložené';
  } else if (st.saveStatus === 'local') {
    dotClass = 'vk-status-dot vk-status-dot--muted';
    statusText = 'V zariadení';
  } else if (timestamp) {
    statusText = `Cloud · ${formatClockTime(timestamp)}`;
  }

  const subtitleLabel =
    st.mode === 'work'
      ? `${statusText} • VORKEI`
      : st.mode === 'editor'
        ? `${statusText} • Šablóny`
        : st.mode === 'v0pack'
          ? `${statusText} • v0 Balík`
          : quota
            ? `${statusText} • ${quota.remaining}/${quota.limit} kreditov`
            : statusText;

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

  const ownerDisplay = accountInfo
    ? accountInfo.email
      ? `${accountInfo.displayName} · ${accountInfo.email}`
      : accountInfo.displayName
    : (accountLabel ?? 'Aktuálny účet');

  const handleRecoverClick = () => {
    const result = st.recoverDraft();
    if (!result.ok && result.reason === 'would_overwrite') {
      const dialog = confirmOverwrite.current;
      if (dialog?.showModal) dialog.showModal();
      else dialog?.setAttribute('open', '');
    }
  };

  const handleDiscardClick = () => {
    if (hasExtendedRecovery && !confirmDiscardOpen) {
      setConfirmDiscardOpen(true);
      return;
    }
    setConfirmDiscardOpen(false);
    st.dismissRecovery();
  };

  const isSubView = st.mode === 'work' || st.mode === 'editor' || st.mode === 'v0pack';

  return (
    <div className="shrink-0 z-30 bg-[var(--bg-canvas)]/92 backdrop-blur-md pt-[env(safe-area-inset-top)] border-b border-[var(--border)]">
      <header className="h-[54px] px-3 sm:px-4 flex items-center justify-between gap-2">
        {/* Left circular button: back on sub-views (mobile) or navigation drawer */}
        <div className="flex items-center gap-2 shrink-0">
          {isSubView ? (
            <button
              type="button"
              id="mobileBackBtn"
              onClick={st.goHome}
              aria-label="Späť domov"
              title="Späť domov"
              className="lg:hidden vk-circle-btn"
            >
              <ChevronLeft className="w-[18px] h-[18px]" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              id="mobileDrawerBtn"
              onClick={() => st.setMobileSidebarOpen(!st.mobileSidebarOpen)}
              aria-label="Otvoriť navigáciu"
              className="lg:hidden vk-circle-btn"
            >
              <Menu className="w-[17px] h-[17px]" aria-hidden="true" />
            </button>
          )}
          <div className="hidden lg:flex items-center gap-1.5 w-[38px]" aria-hidden="true">
            <span className="vk-status-dot" />
          </div>
        </div>

        {/* Center title + chevron + real live status dot */}
        <div className="flex-1 min-w-0 flex flex-col items-center text-center px-1">
          {st.titleEditing ? (
            <input
              ref={titleRef}
              value={st.projectTitle}
              onChange={e => st.setTitle(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={e => {
                if (e.key === 'Enter') commitTitle();
              }}
              aria-label="Názov projektu"
              className="h-7 px-3 rounded-[999px] bg-[var(--surface-elevated)] border border-[var(--accent)]/60 text-[13.5px] font-semibold text-[var(--text)] text-center focus:outline-none w-full max-w-[240px]"
            />
          ) : (
            <button
              type="button"
              id="sessionTitle"
              onClick={() => {
                if (st.mode === 'home' && onOpenProjects) onOpenProjects();
                else st.setTitleEditing(true);
              }}
              title={
                st.mode === 'home'
                  ? 'Prepnúť alebo vybrať projekt'
                  : 'Klikni pre premenovanie projektu'
              }
              className="inline-flex items-center gap-1 text-[14.5px] font-semibold text-[var(--text)] hover:opacity-85 transition-opacity max-w-full rounded-[8px] px-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <span className="truncate max-w-[56vw] sm:max-w-[320px]">
                {st.mode === 'home'
                  ? 'VORKEI'
                  : st.mode === 'editor'
                    ? 'Šablóny projektov'
                    : st.mode === 'v0pack'
                      ? 'v0 Balík'
                      : st.projectTitle}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" aria-hidden="true" />
            </button>
          )}
          <div
            id="saveStatus"
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--muted)] whitespace-nowrap max-w-full truncate"
          >
            <span className={dotClass} aria-hidden="true" />
            <span className="truncate tabular-nums">{subtitleLabel}</span>
          </div>
        </div>

        {/* Right circular actions: optional PWA install + account frosted popover */}
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton variant="topbar" />

          <div className="pop-wrap relative">
            <button
              type="button"
              id="settingsBtn"
              aria-expanded={st.settingsOpen}
              aria-controls="settingsPop"
              aria-label="Účet a menu"
              onClick={() => st.setSettingsOpen(!st.settingsOpen)}
              className="vk-circle-btn"
            >
              <MoreHorizontal className="w-[18px] h-[18px]" aria-hidden="true" />
            </button>

            {st.settingsOpen && (
              <div
                id="settingsPop"
                role="menu"
                className="vk-glass vk-fade-slide-in absolute right-0 mt-2 w-[236px] rounded-[16px] p-1.5 shadow-[0_18px_44px_rgba(0,0,0,0.68)] z-50 flex flex-col gap-0.5"
              >
                <div className="px-3 py-2 border-b border-[var(--border)] mb-1">
                  <div className="text-[13px] font-semibold text-[var(--text)] truncate">
                    {accountInfo?.displayName ?? accountLabel ?? 'Účet'}
                  </div>
                  {accountInfo?.email && (
                    <div className="text-[11px] text-[var(--muted)] truncate">{accountInfo.email}</div>
                  )}
                </div>

                {onOpenProjects && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      st.setSettingsOpen(false);
                      onOpenProjects();
                    }}
                    className="w-full px-3 py-2.5 rounded-[10px] hover:bg-white/[0.08] text-[var(--text)] flex items-center gap-2.5 text-[13px] font-medium transition-colors text-left"
                  >
                    <FolderOpen className="w-4 h-4 text-[var(--muted)]" aria-hidden="true" />
                    <span>Všetky projekty</span>
                  </button>
                )}

                {st.mode !== 'home' && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      st.setSettingsOpen(false);
                      st.setTitleEditing(true);
                    }}
                    className="w-full px-3 py-2.5 rounded-[10px] hover:bg-white/[0.08] text-[var(--text)] flex items-center justify-between text-[13px] font-medium transition-colors text-left"
                  >
                    <span>Premenovať projekt</span>
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    st.setSettingsOpen(false);
                    st.setMobileSidebarOpen(true);
                  }}
                  className="lg:hidden w-full px-3 py-2.5 rounded-[10px] hover:bg-white/[0.08] text-[var(--text)] flex items-center justify-between text-[13px] font-medium transition-colors text-left"
                >
                  <span>Navigácia</span>
                  <span className="text-[var(--muted)]">›</span>
                </button>

                <div className="h-px bg-[var(--border)] my-1 mx-1.5" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    st.setSettingsOpen(false);
                    void useSignOut.getState().start();
                  }}
                  className="w-full px-3 py-2.5 rounded-[10px] hover:bg-[var(--danger-soft)] text-[var(--danger)] flex items-center gap-2.5 text-[13px] font-medium transition-colors text-left"
                >
                  <LogOut className="w-4 h-4" aria-hidden="true" />
                  <span>Odhlásiť sa</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Expandable actionable notices (offline / retry / conflict / recovery) */}
      {expanded && (
        <div
          className="px-3 sm:px-4 pb-2.5 pt-1 space-y-2"
          role="region"
          aria-label="Stav uloženia a obnovy"
        >
          {!online && (
            <div className="flex items-center gap-2.5 rounded-[14px] border border-[var(--amber)]/35 bg-[var(--amber-soft)] px-3.5 py-2 text-[12.5px] text-[var(--amber)]">
              <CloudOff className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">
                Bez pripojenia · Generovanie je pozastavené, zmeny sa ukladajú lokálne.
              </span>
            </div>
          )}

          {retry && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3.5 py-2 text-[12.5px] text-[var(--text)]">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 text-[var(--danger)]" aria-hidden="true" />
                <span>Zmeny sa nepodarilo uložiť. Koncept zostáva v pamäti.</span>
              </div>
              <button
                type="button"
                onClick={() => void st.persistNow()}
                className="min-h-[34px] px-3 rounded-[10px] bg-[var(--danger)] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Skúsiť znova
              </button>
            </div>
          )}

          {conflict && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[var(--amber)]/40 bg-[var(--amber-soft)] px-3.5 py-2 text-[12.5px] text-[var(--text)]">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 text-[var(--amber)]" aria-hidden="true" />
                <span>V inej karte bola uložená novšia verzia tohto projektu.</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const dialog = confirmReload.current;
                    if (dialog?.showModal) dialog.showModal();
                    else dialog?.setAttribute('open', '');
                  }}
                  className="min-h-[34px] px-3 rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--text)] text-[12px] font-medium whitespace-nowrap"
                >
                  Načítať novšiu
                </button>
                <button
                  type="button"
                  onClick={() => void st.saveLocalCopy()}
                  className="min-h-[34px] px-3 rounded-[10px] bg-[var(--accent)] text-[var(--accent-ink)] text-[12px] font-semibold whitespace-nowrap"
                >
                  Uložiť moju kópiu
                </button>
              </div>
              <dialog
                ref={confirmReload}
                className="vk-glass m-auto rounded-[18px] text-[var(--text)] p-6 max-w-[420px] w-[92vw] backdrop:bg-black/75 shadow-2xl"
                aria-labelledby="reload-title"
              >
                <h2 id="reload-title" className="text-[17px] font-semibold mb-2">
                  Načítať novšiu verziu?
                </h2>
                <p className="text-[13px] text-[var(--muted)] leading-relaxed mb-5">
                  Lokálne neuložené zmeny sa zahodia. Môžeš ich najskôr uložiť ako samostatnú kópiu.
                </p>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => confirmReload.current?.close()}
                    className="h-9 px-3.5 rounded-[10px] border border-[var(--border-strong)] text-[13px] text-[var(--text)] hover:bg-white/[0.06]"
                  >
                    Zrušiť
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      confirmReload.current?.close();
                      void st.saveLocalCopy();
                    }}
                    className="h-9 px-3.5 rounded-[10px] border border-[var(--accent)]/40 text-[13px] text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                  >
                    Uložiť kópiu
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      confirmReload.current?.close();
                      void st.restoreFromDb(st.projectId);
                    }}
                    className="h-9 px-3.5 rounded-[10px] bg-[var(--danger)] text-[13px] font-semibold text-white"
                  >
                    Načítať a zahodiť
                  </button>
                </div>
              </dialog>
            </div>
          )}

          {visibleRecovery && (
            <div className="rounded-[14px] border border-[var(--accent)]/30 bg-[var(--surface)] px-3.5 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
              <div className="flex items-start gap-2.5 min-w-0">
                <History className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-x-2 text-[12.5px]">
                    <span className="font-semibold text-[var(--text)]">Rozpracovaná verzia</span>
                    <span className="text-[var(--dim)]">·</span>
                    <span className="text-[var(--text)] truncate max-w-[240px]">
                      {visibleRecovery.projectTitle}
                    </span>
                    {visibleRecovery.savedAt && (
                      <span className="font-mono tabular-nums text-[11px] text-[var(--muted)]">
                        {formatRelativeTime(visibleRecovery.savedAt)}
                      </span>
                    )}
                  </div>
                  <div className="text-[12px] text-[var(--muted)] truncate">
                    {recoverySummary}
                    {recoverySnippet ? ` — „${recoverySnippet}“` : ''}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0 self-end md:self-center">
                {confirmDiscardOpen ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfirmDiscardOpen(false)}
                      className="min-h-[34px] px-3 rounded-[10px] border border-[var(--border-strong)] text-[12px] text-[var(--text)]"
                    >
                      Zrušiť
                    </button>
                    <button
                      type="button"
                      onClick={handleDiscardClick}
                      className="min-h-[34px] px-3 rounded-[10px] bg-[var(--danger)] text-[12px] font-semibold text-white inline-flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Zahodiť
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleDiscardClick}
                      className="min-h-[34px] px-3 rounded-[10px] border border-[var(--border)] hover:bg-white/[0.06] text-[12px] text-[var(--muted)] hover:text-[var(--text)] inline-flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Zahodiť
                    </button>
                    <button
                      type="button"
                      onClick={handleRecoverClick}
                      className={`min-h-[34px] px-3.5 rounded-[10px] text-[12px] font-semibold inline-flex items-center gap-1.5 ${
                        overwriteInfo.wouldOverwrite
                          ? 'bg-[var(--amber)] text-[#1a1100]'
                          : 'bg-[var(--accent)] text-[var(--accent-ink)]'
                      }`}
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      Obnoviť
                    </button>
                  </>
                )}
              </div>

              <dialog
                ref={confirmOverwrite}
                className="vk-glass m-auto rounded-[18px] text-[var(--text)] p-6 max-w-[480px] w-[92vw] backdrop:bg-black/75 shadow-2xl"
                aria-labelledby="overwrite-title"
              >
                <div className="flex items-start gap-3 mb-4">
                  <AlertTriangle className="w-5 h-5 text-[var(--amber)] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1">
                    <h2 id="overwrite-title" className="text-[17px] font-semibold leading-snug">
                      Potvrdiť obnovu dát
                    </h2>
                    <p className="text-[12px] text-[var(--muted)]">{ownerDisplay}</p>
                  </div>
                </div>

                <div className="space-y-2.5 mb-5 text-[12px]">
                  <div className="rounded-[12px] border border-[var(--border)] bg-[var(--bg-terminal)] p-3 space-y-1">
                    <div className="font-medium text-[var(--amber)]">Aktuálny stav</div>
                    <div className="text-[var(--text)] truncate">
                      {overwriteInfo.currentProjectTitle}
                    </div>
                  </div>
                  <div className="rounded-[12px] border border-[var(--accent)]/30 bg-[var(--accent-soft)] p-3 space-y-1">
                    <div className="font-medium text-[var(--accent)]">Verzia na obnovenie</div>
                    <div className="text-[var(--text)] truncate">
                      {visibleRecovery.projectTitle}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    autoFocus
                    onClick={() => confirmOverwrite.current?.close()}
                    className="h-9 px-3.5 rounded-[10px] border border-[var(--border-strong)] text-[13px] text-[var(--text)] hover:bg-white/[0.06]"
                  >
                    Zrušiť
                  </button>
                  {overwriteInfo.currentSnapshotsCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        confirmOverwrite.current?.close();
                        st.recoverDraft({ force: true, preserveCurrentAsCopy: true });
                      }}
                      className="h-9 px-3.5 rounded-[10px] border border-[var(--accent)]/40 text-[13px] text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                    >
                      Zálohovať a obnoviť
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      confirmOverwrite.current?.close();
                      st.recoverDraft({ force: true });
                    }}
                    className="h-9 px-3.5 rounded-[10px] bg-[var(--amber)] text-[13px] font-semibold text-[#1a1100]"
                  >
                    Prepísať a obnoviť
                  </button>
                </div>
              </dialog>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
