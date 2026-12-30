import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type ChangeEvent,
  type RefObject,
} from 'react';
import {
  ArrowUp,
  Check,
  ChevronDown,
  ClipboardList,
  Code2,
  FileText,
  Keyboard,
  Paperclip,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useStore } from '../../stores/useAppStore';
import { MobileBottomSheet } from '../../components/MobileBottomSheet';
import {
  createFileAttachment,
  createTextAttachment,
  formatBytes,
  formatPromptWithAttachments,
  revokeAttachmentUrl,
  shouldConvertTextToFile,
  type ComposerAttachment,
} from './attachments';
import { PromptLengthHint } from './PromptLengthHint';
import { useComposerHeight, useKeyboardState } from './ChatProvider';
import { useComposerSwipeGestures } from './useComposerSwipeGestures';
import { MAX_PROMPT_LENGTH, type SubmitIntent } from '../../../shared/contracts';
import {
  validateAttachment,
  validateOutgoingMessage,
} from '../../services/contracts/validatedClient';

export interface ComposerPrefill {
  id: number;
  text: string;
}

export interface ChatComposerProps {
  /** Returns false when the message was not accepted; its text then stays here. */
  onSend: (text: string, attachments?: ComposerAttachment[]) => boolean | void;
  disabled?: boolean;
  generating?: boolean;
  onStop?: () => void;
  placeholder?: string;
  prefill?: ComposerPrefill | null;
  onPrefillConsumed?: () => void;
  projectId?: string;
}

const MAX_LINES = 6;
const LINE_HEIGHT_PX = 20;
const TEXTAREA_VERTICAL_PADDING_PX = 16;
const MAX_TEXTAREA_HEIGHT_PX = MAX_LINES * LINE_HEIGHT_PX + TEXTAREA_VERTICAL_PADDING_PX;

const RESPONSE_MODES = [
  { id: 'balanced', label: 'Vyvážený', desc: 'Čistý kód a stručné vysvetlenie' },
  { id: 'fast', label: 'Rýchly', desc: 'Priama úprava bez zbytočných detailov' },
  { id: 'deep', label: 'Detailný', desc: 'Dôkladná kontrola okrajových stavov' },
] as const;

const SUBMIT_INTENTS: ReadonlyArray<{
  id: SubmitIntent;
  label: string;
  shortLabel: string;
  desc: string;
  icon: typeof ClipboardList;
}> = [
  {
    id: 'plan',
    label: 'Plánovať',
    shortLabel: 'Plán',
    desc: 'Navrhne kroky bez zmeny kódu',
    icon: ClipboardList,
  },
  {
    id: 'code',
    label: 'Generovať kód',
    shortLabel: 'Kód',
    desc: 'Vždy vytvorí alebo upraví kód',
    icon: Code2,
  },
  {
    id: 'auto',
    label: 'Automaticky',
    shortLabel: 'Auto',
    desc: 'Sám rozhodne medzi plánom a kódom',
    icon: Sparkles,
  },
];

const LONG_PRESS_MS = 420;
const HOLD_MOVE_CANCEL_PX = 10;

const QUICK_COMMANDS = [
  'Zlepši responzivitu a dotykové plochy pre mobil',
  'Zjednoť farebný kontrast a typografiu',
  'Pridaj prázdny stav a prehľadné chybové hlásenie',
  'Skontroluj prístupnosť a ovládanie klávesnicou',
] as const;

export const ChatComposer = memo(function ChatComposer({
  onSend,
  disabled = false,
  generating = false,
  onStop,
  placeholder = 'Napíš, čo mám zmeniť…',
  prefill = null,
  onPrefillConsumed,
  projectId = 'workspace-default',
}: ChatComposerProps) {
  const { composerRef } = useComposerHeight();
  const { keyboardHeight } = useKeyboardState();
  const responseMode = useStore(s => s.generationMode);
  const setResponseMode = useStore(s => s.setGenerationMode);
  const submitIntent = useStore(s => s.submitIntent);
  const setSubmitIntent = useStore(s => s.setSubmitIntent);

  const [value, setValue] = useState('');
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [modePopoverOpen, setModePopoverOpen] = useState(false);
  const [intentMenuOpen, setIntentMenuOpen] = useState(false);
  const [isHoldingSend, setIsHoldingSend] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sendBtnRef = useRef<HTMLButtonElement>(null);
  const intentOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastPrefillIdRef = useRef<number | null>(null);
  const textFileCounterRef = useRef(0);
  const activeAttachmentsRef = useRef<ComposerAttachment[]>([]);
  const noticeTimerRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const holdStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const longPressTriggeredRef = useRef(false);

  const focusInput = useCallback(() => {
    textareaRef.current?.focus({ preventScroll: true });
  }, []);

  const dismissKeyboard = useCallback(() => {
    textareaRef.current?.blur();
  }, []);

  const { dragOffsetY, isDragging, handleTouchProps } = useComposerSwipeGestures({
    onSwipeUp: focusInput,
    onSwipeDown: dismissKeyboard,
    thresholdPx: 32,
  });

  useEffect(() => {
    activeAttachmentsRef.current = attachments;
  }, [attachments]);

  const cancelHold = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdStartPosRef.current = null;
    setIsHoldingSend(false);
  }, []);

  const openIntentMenu = useCallback(() => {
    cancelHold();
    setModePopoverOpen(false);
    setIntentMenuOpen(true);
    try {
      navigator.vibrate?.(12);
    } catch {
      /* vibration unavailable */
    }
    requestAnimationFrame(() => {
      const idx = Math.max(
        0,
        SUBMIT_INTENTS.findIndex(item => item.id === submitIntent),
      );
      intentOptionRefs.current[idx]?.focus({ preventScroll: true });
    });
  }, [cancelHold, submitIntent]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest?.('[data-composer-mode]')) {
        setModePopoverOpen(false);
      }
      if (!target?.closest?.('[data-send-intent]')) {
        setIntentMenuOpen(false);
      }
    };
    const onDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (intentMenuOpen || modePopoverOpen)) {
        e.stopPropagation();
        setIntentMenuOpen(false);
        setModePopoverOpen(false);
        textareaRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onDocKeyDown);
    return () => {
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onDocKeyDown);
    };
  }, [intentMenuOpen, modePopoverOpen]);

  useEffect(() => {
    return () => {
      cancelHold();
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
      for (const att of activeAttachmentsRef.current) {
        revokeAttachmentUrl(att);
      }
    };
  }, [cancelHold]);

  const flashNotice = useCallback((message: string) => {
    setPasteNotice(message);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setPasteNotice(null);
    }, 4500);
  }, []);

  useEffect(() => {
    if (!prefill || prefill.id === lastPrefillIdRef.current) return;
    lastPrefillIdRef.current = prefill.id;
    setValue(prefill.text);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      const end = el.value.length;
      el.setSelectionRange(end, end);
    });
    onPrefillConsumed?.();
  }, [prefill, onPrefillConsumed]);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(MAX_TEXTAREA_HEIGHT_PX, Math.max(24, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [value]);

  const removeAttachment = useCallback((id: string) => {
    setAttachments(prev => {
      const target = prev.find(item => item.id === id);
      if (target) revokeAttachmentUrl(target);
      return prev.filter(item => item.id !== id);
    });
  }, []);

  const addFiles = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    const created: ComposerAttachment[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const fallbackName = file.type.startsWith('image/')
        ? `obrazok-${Date.now()}-${i + 1}.png`
        : `subor-${i + 1}`;
      const candidate = await createFileAttachment(file, fallbackName);
      const checked = validateAttachment({
        id: candidate.id,
        kind: candidate.kind === 'image' ? 'image' : 'text',
        name: candidate.name,
        mimeType: candidate.mimeType,
        sizeBytes: candidate.sizeBytes,
        previewUrl: candidate.objectUrl,
        textContent: candidate.textContent,
      });
      if (!checked.ok) {
        revokeAttachmentUrl(candidate);
        setValidationError(checked.message);
        continue;
      }
      setValidationError(null);
      created.push(candidate);
    }
    if (created.length > 0) {
      setAttachments(prev => [...prev, ...created]);
    }
  }, []);

  const handleFileChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const selected = e.target.files ? Array.from(e.target.files) : [];
      e.target.value = '';
      void addFiles(selected);
      setSheetOpen(false);
    },
    [addFiles],
  );

  const attachText = useCallback(
    (text: string): boolean => {
      textFileCounterRef.current += 1;
      const att = createTextAttachment(text, textFileCounterRef.current);
      const checked = validateAttachment({
        id: att.id,
        kind: 'text',
        name: att.name,
        mimeType: att.mimeType,
        sizeBytes: att.sizeBytes,
        textContent: att.textContent,
      });
      if (!checked.ok) {
        setValidationError(checked.message);
        return false;
      }
      setValidationError(null);
      setAttachments(prev => [...prev, att]);
      flashNotice(`Dlhý text bol vložený ako ${att.name}.`);
      return true;
    },
    [flashNotice],
  );

  const handlePaste = useCallback(
    (e: ClipboardEvent<HTMLTextAreaElement>) => {
      const clipboard = e.clipboardData;
      if (!clipboard) return;

      const imageFiles: File[] = [];
      for (const item of Array.from(clipboard.items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) imageFiles.push(file);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        void addFiles(imageFiles);
        flashNotice(
          imageFiles.length === 1
            ? 'Obrázok pridaný ako príloha.'
            : `${imageFiles.length} obrázky pridané ako prílohy.`,
        );
        return;
      }

      const plainText = clipboard.getData('text/plain');
      if (plainText && shouldConvertTextToFile(plainText)) {
        e.preventDefault();
        attachText(plainText);
      }
    },
    [addFiles, attachText, flashNotice],
  );

  const canSubmit = !disabled && value.trim().length <= MAX_PROMPT_LENGTH && (value.trim().length > 0 || attachments.length > 0);
  const activeModeLabel =
    RESPONSE_MODES.find(m => m.id === responseMode)?.label ?? 'Vyvážený';
  const activeIntentMeta =
    SUBMIT_INTENTS.find(item => item.id === submitIntent) ?? SUBMIT_INTENTS[0];
  const ActiveIntentIcon = submitIntent === 'code' ? ArrowUp : activeIntentMeta.icon;

  const selectIntent = useCallback(
    (nextIntent: SubmitIntent) => {
      setSubmitIntent(nextIntent);
      setIntentMenuOpen(false);
      requestAnimationFrame(() => {
        textareaRef.current?.focus({ preventScroll: true });
      });
    },
    [setSubmitIntent],
  );

  const submit = useCallback(() => {
    if (!canSubmit) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setValidationError('Bez pripojenia sa správa neodoslala — text aj prílohy zostali zachované.');
      return;
    }
    const outgoingAttachments = attachments;
    const combinedPrompt = formatPromptWithAttachments(value, outgoingAttachments);

    const checked = validateOutgoingMessage({
      id: `msg-${Date.now()}`,
      projectId,
      role: 'user',
      content: combinedPrompt,
      createdAt: new Date().toISOString(),
      attachments: outgoingAttachments.map(att => ({
        id: att.id,
        kind: att.kind === 'image' ? 'image' : 'text',
        name: att.name,
        mimeType: att.mimeType,
        sizeBytes: att.sizeBytes,
        previewUrl: att.objectUrl,
        textContent: att.textContent,
      })),
    });
    if (!checked.ok) {
      setValidationError(checked.message);
      return;
    }

    setValidationError(null);
    if (onSend(combinedPrompt, outgoingAttachments) === false) return;
    setValue('');
    setAttachments([]);
    setPasteNotice(null);
    for (const att of outgoingAttachments) {
      revokeAttachmentUrl(att);
    }
  }, [canSubmit, attachments, value, projectId, onSend]);

  const clearDraft = useCallback(() => {
    for (const att of activeAttachmentsRef.current) {
      revokeAttachmentUrl(att);
    }
    setValue('');
    setAttachments([]);
    setPasteNotice(null);
    setSheetOpen(false);
  }, []);

  return (
    <>
      <div
        ref={composerRef as RefObject<HTMLDivElement | null>}
        className="vk-dock-scrim pointer-events-none absolute inset-x-0 bottom-0 z-20 px-3 pt-4"
        style={{
          paddingBottom: `max(0.75rem, env(safe-area-inset-bottom)${keyboardHeight > 0 ? ', 0.5rem' : ''})`,
        }}
      >
        {/* Floating active indicator pill shown ONLY during real SSE generation */}
        {generating && (
          <div className="mb-2 flex items-center justify-between px-0.5 pointer-events-auto vk-fade-slide-in">
            <div className="inline-flex items-center gap-2 rounded-[999px] border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-[12px] font-medium text-[var(--text)] shadow-lg">
              <span className="vk-status-dot animate-pulse" aria-hidden="true" />
              <span>Agent pracuje</span>
            </div>
          </div>
        )}

        <div
          className="pointer-events-auto rounded-[22px] border border-[var(--border)] bg-[var(--surface)] shadow-[0_10px_30px_rgba(0,0,0,0.55)] focus-within:border-[var(--border-strong)] px-3 pt-1 pb-2.5 transition-colors"
          style={{
            transform: dragOffsetY !== 0 ? `translateY(${dragOffsetY}px)` : undefined,
            transition: isDragging ? 'none' : 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1)',
          }}
        >
          {/* Subtle swipe handle */}
          <div
            {...handleTouchProps}
            aria-hidden="true"
            title="Potiahni nahor pre písanie, nadol pre skrytie klávesnice"
            className="h-3.5 flex items-center justify-center touch-none cursor-grab active:cursor-grabbing select-none"
          >
            <span className="w-8 h-1 rounded-[999px] bg-white/[0.15]" />
          </div>

          {validationError && (
            <div
              role="alert"
              className="pb-1.5 flex items-center justify-between gap-2 text-[11.5px] text-[var(--danger)]"
            >
              <span className="truncate">{validationError}</span>
              <button
                type="button"
                onClick={() => setValidationError(null)}
                aria-label="Zavrieť chybu"
                className="p-1 -m-1 shrink-0"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {pasteNotice && !validationError && (
            <div className="pb-1.5 flex items-center justify-between gap-2 text-[11.5px] text-[var(--accent)]">
              <span className="truncate">{pasteNotice}</span>
              <button
                type="button"
                onClick={() => setPasteNotice(null)}
                aria-label="Zavrieť oznam"
                className="text-[var(--muted)] hover:text-[var(--text)] p-1 -m-1 shrink-0"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {attachments.length > 0 && (
            <div className="v0-clean-textarea pb-2 flex items-center gap-2 overflow-x-auto">
              {attachments.map(att => (
                <div
                  key={att.id}
                  title={att.previewText || att.name}
                  className="flex items-center gap-2 pl-2 pr-1 py-1 rounded-[12px] border border-[var(--border)] bg-[var(--bg-terminal)] shrink-0 max-w-[230px]"
                >
                  {att.kind === 'image' && att.objectUrl ? (
                    <img
                      src={att.objectUrl}
                      alt={att.name}
                      className="w-8 h-8 rounded-[8px] object-cover border border-[var(--border)] shrink-0"
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-[8px] bg-[var(--surface-elevated)] flex items-center justify-center shrink-0 text-[var(--accent)]">
                      {att.kind === 'text' ? (
                        <FileText className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Paperclip className="w-4 h-4" aria-hidden="true" />
                      )}
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="text-[11.5px] font-medium text-[var(--text)] truncate">
                      {att.name}
                    </div>
                    <div className="text-[10.5px] font-mono text-[var(--muted)] tabular-nums whitespace-nowrap">
                      {formatBytes(att.sizeBytes)}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => removeAttachment(att.id)}
                    aria-label={`Odstrániť prílohu ${att.name}`}
                    className="w-7 h-7 rounded-[999px] flex items-center justify-center text-[var(--muted)] hover:text-[var(--text)] hover:bg-white/[0.08] shrink-0"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Row 1: Clean text input */}
          <textarea
            ref={textareaRef}
            id="promptInput"
            rows={1}
            value={value}
            onChange={e => {
              setValue(e.target.value);
              if (validationError && e.target.value.length <= MAX_PROMPT_LENGTH) {
                setValidationError(null);
              }
            }}
            onPaste={handlePaste}
            onKeyDown={e => {
              if (e.altKey && e.key === 'ArrowUp' && !generating && !disabled) {
                e.preventDefault();
                openIntentMenu();
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={placeholder}
            className="v0-clean-textarea w-full resize-none min-h-[26px] max-h-[136px] py-1 px-0.5 bg-transparent text-[14.5px] leading-[20px] text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none overflow-y-auto"
          />

          <PromptLengthHint
            value={value}
            onChange={setValue}
            onAttach={() => {
              if (attachText(value.trim())) setValue('');
            }}
          />

          {/* Row 2: Circular + attach, model pill, adaptive circular Stop / Send */}
          <div className="mt-2 flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,.txt,.md,.json,.log,.csv,.ts,.tsx,.js,.jsx,.css,.html,.xml,.yml,.yaml,.sql"
              onChange={handleFileChange}
              className="hidden"
              tabIndex={-1}
            />
            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              disabled={disabled}
              aria-label="Prílohy a rýchle akcie"
              title="Prílohy a rýchle akcie"
              className="w-8 h-8 rounded-[999px] border border-[var(--border)] bg-[var(--surface-elevated)] hover:border-[var(--border-strong)] disabled:opacity-40 text-[var(--text)] flex items-center justify-center shrink-0 transition-colors"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
            </button>

            <div className="relative" data-composer-mode>
              <button
                type="button"
                onClick={() => setModePopoverOpen(v => !v)}
                aria-expanded={modePopoverOpen}
                className="h-8 px-3 rounded-[999px] border border-[var(--border)] bg-[var(--surface-elevated)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--text)] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span>{activeModeLabel}</span>
                <ChevronDown className="w-3 h-3 text-[var(--muted)]" aria-hidden="true" />
              </button>

              {modePopoverOpen && (
                <div
                  role="menu"
                  className="vk-glass vk-fade-slide-in absolute bottom-10 left-0 w-[220px] rounded-[16px] p-1.5 shadow-[0_18px_44px_rgba(0,0,0,0.68)] z-40 flex flex-col gap-0.5"
                >
                  {RESPONSE_MODES.map(mode => {
                    const selected = responseMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        onClick={() => {
                          setResponseMode(mode.id);
                          setModePopoverOpen(false);
                        }}
                        className={`w-full px-3 py-2 rounded-[10px] text-left transition-colors ${
                          selected
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'text-[var(--text)] hover:bg-white/[0.08]'
                        }`}
                      >
                        <div className="text-[12.5px] font-semibold">{mode.label}</div>
                        <div className="text-[11px] text-[var(--muted)]">{mode.desc}</div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {generating && onStop ? (
              <button
                type="button"
                onClick={onStop}
                aria-label="Zastaviť generovanie"
                title="Zastaviť generovanie"
                className="ml-auto w-8 h-8 rounded-[999px] border border-[var(--danger)]/45 bg-[var(--danger-soft)] hover:bg-[var(--danger)]/25 text-[var(--danger)] flex items-center justify-center transition-colors shrink-0"
              >
                <Square className="w-3 h-3 fill-current" aria-hidden="true" />
              </button>
            ) : (
              <div className="relative ml-auto flex items-center gap-1 shrink-0" data-send-intent>
                <button
                  type="button"
                  onClick={() => (intentMenuOpen ? setIntentMenuOpen(false) : openIntentMenu())}
                  disabled={disabled}
                  aria-haspopup="menu"
                  aria-expanded={intentMenuOpen}
                  aria-label={`Režim odoslania: ${activeIntentMeta.label}. Klikni alebo podrž tlačidlo odoslať pre zmenu`}
                  title={`Režim odoslania: ${activeIntentMeta.label} (podrž tlačidlo odoslať alebo Alt+↑)`}
                  className={`h-7 px-2 rounded-[999px] border text-[11px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap disabled:opacity-40 ${
                    submitIntent === 'plan'
                      ? 'border-[var(--amber)]/35 bg-[var(--amber-soft)] text-[var(--amber)]'
                      : submitIntent === 'auto'
                        ? 'border-[var(--accent)]/35 bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <span>{activeIntentMeta.shortLabel}</span>
                </button>

                <button
                  ref={sendBtnRef}
                  type="button"
                  aria-disabled={!canSubmit}
                  aria-haspopup="menu"
                  aria-expanded={intentMenuOpen}
                  aria-label={`Odoslať (${activeIntentMeta.label}). Podržaním zmeníš režim`}
                  title={`${activeIntentMeta.label} — podržaním, pravým kliknutím alebo Alt+↑ zmeníš režim`}
                  onPointerDown={e => {
                    if (disabled || generating || e.button !== 0) return;
                    longPressTriggeredRef.current = false;
                    holdStartPosRef.current = { x: e.clientX, y: e.clientY };
                    setIsHoldingSend(true);
                    holdTimerRef.current = window.setTimeout(() => {
                      holdTimerRef.current = null;
                      longPressTriggeredRef.current = true;
                      openIntentMenu();
                    }, LONG_PRESS_MS);
                  }}
                  onPointerMove={e => {
                    if (!holdStartPosRef.current) return;
                    const dx = e.clientX - holdStartPosRef.current.x;
                    const dy = e.clientY - holdStartPosRef.current.y;
                    if (Math.hypot(dx, dy) > HOLD_MOVE_CANCEL_PX) {
                      cancelHold();
                    }
                  }}
                  onPointerUp={cancelHold}
                  onPointerCancel={cancelHold}
                  onPointerLeave={cancelHold}
                  onContextMenu={e => {
                    if (disabled || generating) return;
                    e.preventDefault();
                    longPressTriggeredRef.current = true;
                    openIntentMenu();
                  }}
                  onKeyDown={e => {
                    if (e.altKey && e.key === 'ArrowUp' && !disabled && !generating) {
                      e.preventDefault();
                      openIntentMenu();
                    }
                  }}
                  onClick={() => {
                    if (longPressTriggeredRef.current) {
                      longPressTriggeredRef.current = false;
                      return;
                    }
                    if (intentMenuOpen) {
                      setIntentMenuOpen(false);
                      return;
                    }
                    submit();
                  }}
                  className="relative w-11 h-11 sm:w-9 sm:h-9 -my-1.5 sm:-my-0.5 -mr-1.5 sm:-mr-0.5 rounded-[999px] flex items-center justify-center touch-none select-none shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
                >
                  {isHoldingSend && (
                    <svg
                      className="pointer-events-none absolute inset-0 w-full h-full -rotate-90"
                      viewBox="0 0 40 40"
                      aria-hidden="true"
                    >
                      <circle
                        cx="20"
                        cy="20"
                        r="18"
                        fill="none"
                        stroke="var(--border-strong)"
                        strokeWidth="2"
                      />
                      <circle
                        cx="20"
                        cy="20"
                        r="18"
                        fill="none"
                        stroke={
                          submitIntent === 'plan'
                            ? 'var(--amber)'
                            : submitIntent === 'auto'
                              ? 'var(--accent)'
                              : 'var(--text)'
                        }
                        strokeWidth="2.25"
                        strokeLinecap="round"
                        className="vk-hold-ring"
                      />
                    </svg>
                  )}
                  <span
                    className={`w-8 h-8 rounded-[999px] flex items-center justify-center transition-all duration-150 ${
                      isHoldingSend ? 'scale-[0.92]' : 'active:scale-[0.94]'
                    } ${
                      submitIntent === 'plan'
                        ? canSubmit
                          ? 'bg-[var(--amber)] text-[var(--bg-canvas)] shadow-lg'
                          : 'bg-[var(--surface-elevated)] text-[var(--amber)] border border-[var(--amber)]/45'
                        : submitIntent === 'auto'
                          ? canSubmit
                            ? 'bg-[var(--accent)] text-[var(--accent-ink)] shadow-lg'
                            : 'bg-[var(--surface-elevated)] text-[var(--accent)] border border-[var(--accent)]/45'
                          : canSubmit
                            ? 'bg-[var(--text)] text-[var(--bg-canvas)] shadow-lg'
                            : 'bg-[var(--surface-elevated)] text-[var(--dim)] border border-[var(--border)]'
                    }`}
                  >
                    <ActiveIntentIcon className="w-4 h-4 stroke-[2.25]" aria-hidden="true" />
                  </span>
                </button>

                {intentMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Režim odoslania požiadavky"
                    onKeyDown={e => {
                      const focusedIdx = intentOptionRefs.current.findIndex(
                        el => el === document.activeElement,
                      );
                      const count = SUBMIT_INTENTS.length;
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        const next = (focusedIdx + 1) % count;
                        intentOptionRefs.current[next]?.focus({ preventScroll: true });
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        const prev = (focusedIdx - 1 + count) % count;
                        intentOptionRefs.current[prev]?.focus({ preventScroll: true });
                      } else if (e.key === 'Home') {
                        e.preventDefault();
                        intentOptionRefs.current[0]?.focus({ preventScroll: true });
                      } else if (e.key === 'End') {
                        e.preventDefault();
                        intentOptionRefs.current[count - 1]?.focus({ preventScroll: true });
                      }
                    }}
                    className="vk-glass vk-pop-origin-br absolute bottom-11 right-0 w-[252px] max-w-[calc(100vw-2rem)] rounded-[16px] p-1.5 shadow-[0_18px_44px_rgba(0,0,0,0.72)] z-50 flex flex-col gap-0.5"
                  >
                    <div className="px-2.5 pt-1.5 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                      Režim odoslania
                    </div>
                    {SUBMIT_INTENTS.map((item, idx) => {
                      const ItemIcon = item.icon;
                      const selected = submitIntent === item.id;
                      return (
                        <button
                          key={item.id}
                          ref={el => {
                            intentOptionRefs.current[idx] = el;
                          }}
                          type="button"
                          role="menuitemradio"
                          aria-checked={selected}
                          onClick={() => selectIntent(item.id)}
                          className={`w-full min-h-[44px] px-2.5 py-2 rounded-[10px] text-left flex items-center gap-2.5 transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-strong)] ${
                            selected
                              ? item.id === 'plan'
                                ? 'bg-[var(--amber-soft)] text-[var(--amber)]'
                                : item.id === 'auto'
                                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                                  : 'bg-white/[0.1] text-[var(--text)]'
                              : 'text-[var(--text)] hover:bg-white/[0.08]'
                          }`}
                        >
                          <ItemIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <div className="min-w-0 flex-1">
                            <div className="text-[12.5px] font-semibold leading-tight">{item.label}</div>
                            <div className="text-[11px] text-[var(--muted)] leading-snug">{item.desc}</div>
                          </div>
                          {selected && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* MobileBottomSheet for attachments, quick commands & draft actions */}
      <MobileBottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Prílohy a rýchle akcie"
      >
        <section className="space-y-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
            Prílohy
          </h3>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full min-h-[48px] px-3.5 rounded-[14px] border border-[var(--border)] bg-[var(--bg-terminal)] hover:bg-white/[0.06] text-[13.5px] font-medium text-[var(--text)] flex items-center gap-3 text-left"
          >
            <Upload className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
            <span>Nahrať súbor alebo obrázok</span>
          </button>
          {attachments.length > 0 && (
            <div className="space-y-1.5 pt-1">
              {attachments.map(att => (
                <div
                  key={att.id}
                  className="min-h-[44px] pl-3 pr-1 rounded-[12px] border border-[var(--border)] bg-[var(--bg-terminal)] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-[12.5px] text-[var(--text)] truncate">{att.name}</div>
                    <div className="text-[11px] font-mono text-[var(--muted)]">
                      {formatBytes(att.sizeBytes)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeAttachment(att.id)}
                    aria-label={`Odstrániť ${att.name}`}
                    className="min-w-[44px] min-h-[44px] rounded-[10px] flex items-center justify-center text-[var(--muted)] hover:text-[var(--danger)]"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)] flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            Režim odpovede
          </h3>
          <div className="grid grid-cols-1 gap-1.5">
            {RESPONSE_MODES.map(mode => {
              const selected = responseMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setResponseMode(mode.id)}
                  className={`w-full min-h-[48px] px-3.5 py-2 rounded-[14px] border text-left transition-colors ${
                    selected
                      ? 'border-[var(--accent)]/45 bg-[var(--accent-soft)] text-[var(--text)]'
                      : 'border-[var(--border)] bg-[var(--bg-terminal)] text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <div className="text-[13px] font-semibold text-[var(--text)]">{mode.label}</div>
                  <div className="text-[11.5px] text-[var(--muted)]">{mode.desc}</div>
                </button>
              );
            })}
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)] flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5" aria-hidden="true" />
            Rýchle príkazy
          </h3>
          <div className="space-y-1.5">
            {QUICK_COMMANDS.map(cmd => (
              <button
                key={cmd}
                type="button"
                onClick={() => {
                  setValue(prev => (prev.trim() ? `${prev.trim()}\n${cmd}` : cmd));
                  setSheetOpen(false);
                  requestAnimationFrame(focusInput);
                }}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-[12px] border border-[var(--border)] bg-[var(--bg-terminal)] hover:bg-white/[0.06] text-[13px] text-[var(--text)] text-left"
              >
                {cmd}
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-2 pt-2 border-t border-[var(--border)]">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                dismissKeyboard();
                setSheetOpen(false);
              }}
              className="min-h-[44px] px-3 rounded-[12px] border border-[var(--border)] bg-[var(--bg-terminal)] text-[12.5px] font-medium text-[var(--text)] flex items-center justify-center gap-1.5"
            >
              <Keyboard className="w-4 h-4" aria-hidden="true" />
              Skryť klávesnicu
            </button>
            <button
              type="button"
              onClick={clearDraft}
              disabled={!value && attachments.length === 0}
              className="min-h-[44px] px-3 rounded-[12px] border border-[var(--border)] bg-[var(--bg-terminal)] hover:border-[var(--danger)]/40 hover:bg-[var(--danger-soft)] disabled:opacity-40 text-[12.5px] font-medium text-[var(--text)] flex items-center justify-center gap-1.5"
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
              Vyčistiť
            </button>
          </div>
        </section>
      </MobileBottomSheet>
    </>
  );
});
