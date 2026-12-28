import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  Clock,
  CloudOff,
  FolderOpen,
  History,
  Loader2,
  LogOut,
  Menu,
  RotateCcw,
  ShieldCheck,
  Trash2,
  User,
} from 'lucide-react';
import {
  signOutAccount,
  type ActiveAccountInfo,
  type QuotaInfo,
} from '../services/auth';
import { useOnline } from '../services/useOnline';
import { formatClockTime, formatRelativeTime } from '../lib/utils';
import { getRecoveryOverwriteInfo, isRedundantRecovery, useStore } from '../stores/useAppStore';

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

  const labels: Record<typeof st.saveStatus, string> = {
    dirty: 'Neuložené zmeny',
    saving: 'Ukladám…',
    local: st.promptDraft.trim() && !st.snapshots.length
      ? 'Koncept uložený v tomto účte'
      : 'Uložené v tomto zariadení',
    server: 'Uložené v cloude',
    error: 'Chyba uloženia',
    conflict: 'Novšia verzia v inej karte',
  };

  const retry = st.saveStatus === 'error';
  const conflict = st.saveStatus === 'conflict';

  // Prompt 1 guard: never show duplicate recovery banner for the exact pure Home prompt already in #homeInput.
  const redundantRecovery = isRedundantRecovery(st.recovery, st.promptDraft, st.projectTitle);
  const visibleRecovery = redundantRecovery ? null : st.recovery;
  const expanded = !!visibleRecovery || conflict || retry || !online;

  const timestamp = st.lastSavedAt ?? st.lastDraftSavedAt;

  const recoverySummary = visibleRecovery
    ? [
        visibleRecovery.changes?.snapshots?.length
          ? `${visibleRecovery.changes.snapshots.length} snímka`
          : null,
        visibleRecovery.changes?.messages?.length
          ? `${visibleRecovery.changes.messages.length} správy`
          : null,
        visibleRecovery.promptDraft.trim() ? 'rozpísaný prompt' : null,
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

  return (
    <div className="sticky top-0 z-30 bg-[#171717]/95 backdrop-blur-sm border-b border-white/[0.08]">
      <header className="h-14 px-4 lg:px-6 flex items-center justify-between gap-6">
        {/* Zone 1: Brand / mobile drawer trigger */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            id="mobileDrawerBtn"
            onClick={() => st.setMobileSidebarOpen(!st.mobileSidebarOpen)}
            aria-label="Otvoriť navigáciu"
            className="lg:hidden p-2 -ml-2 rounded-lg text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.06] shrink-0"
          >
            <Menu className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={st.goHome}
            className="text-[16px] font-bold tracking-tight text-[#FAFAFA] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4ADE80] rounded"
          >
            VORKEI<span className="text-[#4ADE80]">.</span>
          </button>

          <span className="hidden sm:inline text-[#3F3F46]" aria-hidden="true">
            /
          </span>

          <div className="hidden sm:flex items-center gap-1.5 min-w-0">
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
                className="h-7 px-2 rounded bg-[#232326] border border-[#4ADE80]/50 text-[13px] font-medium text-[#FAFAFA] focus:outline-none w-[190px]"
              />
            ) : (
              <button
                type="button"
                id="sessionTitle"
                onClick={() => st.setTitleEditing(true)}
                title="Klikni pre premenovanie projektu"
                className="text-[13px] font-medium text-[#D4D4D8] hover:text-[#FAFAFA] truncate max-w-[200px] whitespace-nowrap rounded px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4ADE80]"
              >
                {st.projectTitle}
              </button>
            )}
          </div>
        </div>

        {/* Zone 2: Clean single-line navigation / status */}
        <nav className="hidden md:flex items-center gap-5 text-[13px] text-[#A1A1AA]" aria-label="Pracovné pohľady">
          <button
            type="button"
            onClick={st.goHome}
            className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#FAFAFA] ${
              st.mode === 'home' ? 'text-[#FAFAFA] font-medium' : ''
            }`}
          >
            Domov
          </button>
          <button
            type="button"
            onClick={() => st.setMode('work')}
            className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#FAFAFA] ${
              st.mode === 'work' ? 'text-[#FAFAFA] font-medium' : ''
            }`}
          >
            Pracovisko
          </button>
          <button
            type="button"
            onClick={st.goV0Pack}
            className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#FAFAFA] ${
              st.mode === 'v0pack' ? 'text-[#4ADE80] font-medium' : ''
            }`}
          >
            v0 Balík
          </button>
          {onOpenProjects && (
            <button
              type="button"
              onClick={onOpenProjects}
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#FAFAFA] flex items-center gap-1.5"
            >
              <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
              Projekty
            </button>
          )}
          {quota && (
            <span className="text-[12px] text-[#71717A] whitespace-nowrap shrink-0 font-mono tabular-nums">
              {quota.remaining} / {quota.limit} kreditov
            </span>
          )}
        </nav>

        {/* Zone 3: Autosave inline status + account switcher */}
        <div className="flex items-center gap-3 shrink-0">
          <div
            id="saveStatus"
            role="status"
            aria-live="polite"
            className={`hidden sm:flex items-center gap-1.5 text-[12px] whitespace-nowrap shrink-0 ${
              !online || retry || conflict
                ? 'text-[#F59E0B]'
                : st.saveStatus === 'dirty'
                  ? 'text-[#F59E0B]'
                  : 'text-[#A1A1AA]'
            }`}
          >
            {!online ? (
              <CloudOff className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
            ) : st.saveStatus === 'saving' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#4ADE80]" aria-hidden="true" />
            ) : retry || conflict ? (
              <AlertCircle className="w-3.5 h-3.5 text-[#EF4444]" aria-hidden="true" />
            ) : st.saveStatus === 'dirty' ? (
              <Clock className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
            ) : (
              <Check className="w-3.5 h-3.5 text-[#4ADE80]" aria-hidden="true" />
            )}
            <span>{!online ? 'Offline' : labels[st.saveStatus]}</span>
            {timestamp && online && st.saveStatus !== 'saving' && (
              <>
                <span className="text-[#52525B]" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono tabular-nums text-[#71717A]">{formatClockTime(timestamp)}</span>
              </>
            )}
          </div>

          <div className="pop-wrap relative">
            <button
              type="button"
              id="settingsBtn"
              aria-expanded={st.settingsOpen}
              aria-controls="settingsPop"
              onClick={() => st.setSettingsOpen(!st.settingsOpen)}
              className="h-9 px-3 rounded-lg border border-white/[0.1] bg-[#1F1F22] hover:bg-[#27272B] text-[13px] font-medium text-[#FAFAFA] flex items-center gap-2 transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4ADE80]"
            >
              <span>{accountLabel ?? 'Účet'}</span>
              <ChevronDown className="w-3.5 h-3.5 text-[#A1A1AA]" aria-hidden="true" />
            </button>

            {st.settingsOpen && (
              <div
                id="settingsPop"
                className="absolute right-0 mt-2 w-[264px] rounded-[12px] border border-white/[0.1] bg-[#1F1F22] shadow-2xl p-2 z-50 space-y-1"
              >
                <div className="px-2.5 py-2 border-b border-white/[0.07] space-y-0.5">
                  <div className="text-[13px] font-medium text-[#FAFAFA] truncate">
                    {accountInfo?.displayName ?? accountLabel ?? 'Účet'}
                  </div>
                  {accountInfo?.email && (
                    <div className="text-[11px] text-[#71717A] truncate">{accountInfo.email}</div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    st.setSettingsOpen(false);
                    void signOutAccount();
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-white/[0.05] text-[#D4D4D8] hover:text-[#FAFAFA] flex items-center gap-2 text-[13px] font-medium transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5 text-[#A1A1AA]" aria-hidden="true" />
                  <span>Odhlásiť sa</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Expandable improved autosave & recovery strip — only shown when actionable */}
      {expanded && (
        <div
          className="px-4 lg:px-6 pb-3 pt-1 transition-opacity duration-200"
          role="region"
          aria-label="Stav uloženia a obnovy konceptu"
        >
          {!online && (
            <div className="mb-2 flex items-center justify-between gap-4 rounded-[10px] border border-[#D97706]/35 bg-[#D97706]/10 px-4 py-2.5 text-[13px] text-[#FDE68A]">
              <div className="flex items-center gap-2.5 min-w-0">
                <CloudOff className="w-4 h-4 shrink-0 text-[#F59E0B]" aria-hidden="true" />
                <span className="truncate">
                  Bez pripojenia · Generovanie je pozastavené, koncept sa naďalej ukladá lokálne do tohto účtu.
                </span>
              </div>
            </div>
          )}

          {retry && (
            <div className="mb-2 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#DC2626]/40 bg-[#DC2626]/10 px-4 py-2.5 text-[13px] text-[#FECACA]">
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 text-[#EF4444]" aria-hidden="true" />
                <span>Zmeny sa nepodarilo uložiť do lokálneho úložiska. Koncept zostáva v pamäti.</span>
              </div>
              <button
                type="button"
                onClick={() => void st.persistNow()}
                className="h-8 px-3.5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-[12px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Skúsiť znova
              </button>
            </div>
          )}

          {conflict && (
            <div className="mb-2 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#D97706]/40 bg-[#D97706]/10 px-4 py-2.5 text-[13px] text-[#FDE68A]">
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 text-[#F59E0B]" aria-hidden="true" />
                <span>V inej karte prehliadača bola uložená novšia verzia tohto projektu.</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const dialog = confirmReload.current;
                    if (dialog?.showModal) dialog.showModal();
                    else dialog?.setAttribute('open', '');
                  }}
                  className="h-8 px-3 rounded-lg border border-white/[0.15] bg-[#1F1F22] hover:bg-[#27272B] text-[#FAFAFA] text-[12px] font-medium whitespace-nowrap"
                >
                  Načítať novšiu
                </button>
                <button
                  type="button"
                  onClick={() => void st.saveLocalCopy()}
                  className="h-8 px-3 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-[#052E16] text-[12px] font-semibold whitespace-nowrap"
                >
                  Uložiť moju ako kópiu
                </button>
              </div>
              <dialog
                ref={confirmReload}
                className="m-auto rounded-[12px] border border-white/[0.12] bg-[#1F1F22] text-[#FAFAFA] p-6 max-w-[420px] w-[92vw] backdrop:bg-black/70"
                aria-labelledby="reload-title"
              >
                <h2 id="reload-title" className="text-[17px] font-semibold mb-2">
                  Načítať novšiu verziu?
                </h2>
                <p className="text-[13px] text-[#A1A1AA] leading-relaxed mb-5">
                  Lokálne neuložené zmeny v aktuálnej verzii sa zahodia. Môžeš ich najskôr uložiť ako samostatnú kópiu.
                </p>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => confirmReload.current?.close()}
                    className="h-9 px-3.5 rounded-lg border border-white/[0.1] text-[13px] text-[#D4D4D8] hover:bg-white/[0.05]"
                  >
                    Zrušiť
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      confirmReload.current?.close();
                      void st.saveLocalCopy();
                    }}
                    className="h-9 px-3.5 rounded-lg border border-[#16A34A]/40 text-[13px] text-[#4ADE80] hover:bg-[#16A34A]/10"
                  >
                    Uložiť kópiu
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      confirmReload.current?.close();
                      void st.restoreFromDb(st.projectId);
                    }}
                    className="h-9 px-3.5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-[13px] font-semibold text-white"
                  >
                    Načítať a zahodiť
                  </button>
                </div>
              </dialog>
            </div>
          )}

          {visibleRecovery && (
            <div className="rounded-[10px] border border-[#16A34A]/30 bg-[#1F1F22] overflow-hidden">
              {/* Account ownership header strip */}
              <div className="px-4 py-2 border-b border-white/[0.06] bg-[#1A1A1D] flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px]">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#4ADE80] shrink-0" aria-hidden="true" />
                  <span className="font-medium text-[#D4D4D8] whitespace-nowrap">
                    Overené pre aktuálny účet
                  </span>
                  <span className="text-[#52525B]" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[#FAFAFA] font-medium truncate max-w-[300px]">
                    <User className="w-3 h-3 text-[#A1A1AA] shrink-0" aria-hidden="true" />
                    <span className="truncate">{ownerDisplay}</span>
                  </span>
                </div>
                {accountInfo?.scopeName && (
                  <span className="font-mono text-[11px] text-[#71717A] whitespace-nowrap shrink-0">
                    {accountInfo.scopeName}
                  </span>
                )}
              </div>

              {/* Recovery content + actions */}
              <div className="px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <History className="w-4 h-4 text-[#4ADE80] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
                      <span className="font-semibold text-[#FAFAFA]">
                        Našla sa rozpracovaná verzia
                      </span>
                      <span className="text-[#52525B]" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-[#D4D4D8] truncate max-w-[260px]">
                        {visibleRecovery.projectTitle}
                      </span>
                      {visibleRecovery.savedAt && (
                        <>
                          <span className="text-[#52525B]" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono tabular-nums text-[12px] text-[#A1A1AA]">
                            {formatRelativeTime(visibleRecovery.savedAt)}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="text-[12px] text-[#A1A1AA] truncate">
                      {recoverySummary}
                      {recoverySnippet ? ` — „${recoverySnippet}“` : ''}
                    </div>
                    {overwriteInfo.wouldOverwrite && (
                      <div className="flex items-center gap-1.5 text-[12px] text-[#FDE68A] pt-0.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" aria-hidden="true" />
                        <span>
                          Obnovenie by prepísalo aktuálny{' '}
                          {overwriteInfo.hasPromptConflict && overwriteInfo.hasProjectConflict
                            ? 'projekt aj text v poli'
                            : overwriteInfo.hasProjectConflict
                              ? `projekt „${overwriteInfo.currentProjectTitle}“`
                              : 'text v poli nápadu'}
                          . Pred prepisom sa vyžiada potvrdenie.
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0 self-end md:self-center">
                  {confirmDiscardOpen ? (
                    <>
                      <span className="text-[12px] text-[#FCA5A5] whitespace-nowrap mr-1">
                        Naozaj zahodiť verziu?
                      </span>
                      <button
                        type="button"
                        onClick={() => setConfirmDiscardOpen(false)}
                        className="h-8 px-3 rounded-lg border border-white/[0.12] hover:bg-white/[0.06] text-[12px] font-medium text-[#D4D4D8] whitespace-nowrap"
                      >
                        Zrušiť
                      </button>
                      <button
                        type="button"
                        onClick={handleDiscardClick}
                        className="h-8 px-3 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-[12px] font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Potvrdiť zahodenie
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={handleDiscardClick}
                        className="h-8 px-3 rounded-lg border border-white/[0.1] bg-transparent hover:bg-white/[0.06] text-[12px] font-medium text-[#D4D4D8] flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4ADE80]"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Zahodiť koncept
                      </button>
                      <button
                        type="button"
                        onClick={handleRecoverClick}
                        className={`h-8 px-3.5 rounded-lg text-[12px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4ADE80] ${
                          overwriteInfo.wouldOverwrite
                            ? 'bg-[#D97706] hover:bg-[#B45309] text-[#171717]'
                            : 'bg-[#16A34A] hover:bg-[#15803D] text-[#052E16]'
                        }`}
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        {overwriteInfo.wouldOverwrite ? 'Skontrolovať a obnoviť' : 'Obnoviť'}
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Overwrite Protection Dialog */}
              <dialog
                ref={confirmOverwrite}
                className="m-auto rounded-[12px] border border-white/[0.12] bg-[#1F1F22] text-[#FAFAFA] p-6 max-w-[500px] w-[92vw] backdrop:bg-black/75"
                aria-labelledby="overwrite-title"
              >
                <div className="flex items-start gap-3 mb-4">
                  <AlertTriangle className="w-5 h-5 text-[#F59E0B] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1">
                    <h2 id="overwrite-title" className="text-[17px] font-semibold leading-snug">
                      Potvrdiť obnovu a ochrániť aktuálne dáta
                    </h2>
                    <p className="text-[12px] text-[#A1A1AA]">
                      Aktuálny účet: <span className="text-[#FAFAFA] font-medium">{ownerDisplay}</span>
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5 mb-5 text-[12px]">
                  <div className="rounded-[8px] border border-white/[0.08] bg-[#171717] p-3 space-y-1">
                    <div className="font-medium text-[#FDE68A]">Aktuálny stav (bude nahradený)</div>
                    <div className="text-[#D4D4D8] truncate">
                      {overwriteInfo.currentProjectTitle}
                      {overwriteInfo.currentSnapshotsCount > 0
                        ? ` · ${overwriteInfo.currentSnapshotsCount} uložených verzií`
                        : ''}
                    </div>
                    {overwriteInfo.hasPromptConflict && (
                      <div className="text-[#A1A1AA] truncate">
                        „{overwriteInfo.currentPromptPreview}“
                      </div>
                    )}
                  </div>

                  <div className="rounded-[8px] border border-[#16A34A]/30 bg-[#16A34A]/10 p-3 space-y-1">
                    <div className="font-medium text-[#4ADE80]">Verzia na obnovenie</div>
                    <div className="text-[#FAFAFA] truncate">
                      {visibleRecovery.projectTitle}
                      {visibleRecovery.savedAt
                        ? ` · ${formatClockTime(visibleRecovery.savedAt)}`
                        : ''}
                    </div>
                    {recoverySnippet && (
                      <div className="text-[#D4D4D8] truncate">„{recoverySnippet}“</div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    autoFocus
                    onClick={() => confirmOverwrite.current?.close()}
                    className="h-9 px-3.5 rounded-lg border border-white/[0.12] text-[13px] text-[#D4D4D8] hover:bg-white/[0.05] whitespace-nowrap"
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
                      className="h-9 px-3.5 rounded-lg border border-[#16A34A]/40 text-[13px] text-[#4ADE80] hover:bg-[#16A34A]/10 whitespace-nowrap"
                    >
                      Zálohovať aktuálny a obnoviť
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      confirmOverwrite.current?.close();
                      st.recoverDraft({ force: true });
                    }}
                    className="h-9 px-3.5 rounded-lg bg-[#D97706] hover:bg-[#B45309] text-[13px] font-semibold text-[#171717] whitespace-nowrap"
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
