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
import { ArrowUp, ChevronDown, ClipboardList, Code2, FileText, Paperclip, Plus, Sparkles, Square, Trash2, Upload, X } from 'lucide-react';
import { useHoldUpdate } from '../../services/appUpdate';
import { useStore } from '../../stores/useAppStore';
import { Button, Dialog, IconButton, Menu, Notice } from '../../components/ui';
import {
  attachmentProblem,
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
import { validateOutgoingMessage } from '../../services/contracts/validatedClient';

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
  // Files are read asynchronously, so the limits are checked against the newest list.
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  // The text and the files are only here until they are sent.
  useHoldUpdate(value.trim().length > 0 || attachments.length > 0);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [intentMenuOpen, setIntentMenuOpen] = useState(false);
  const [isHoldingSend, setIsHoldingSend] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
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
    setIntentMenuOpen(true);
    try {
      navigator.vibrate?.(12);
    } catch {
      /* vibration unavailable */
    }
  }, [cancelHold]);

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

  /** Adds what fits; the first thing that does not is named. Returns how many were added. */
  const addAttachments = useCallback((candidates: ComposerAttachment[]): number => {
    let next = attachmentsRef.current;
    let problem: string | null = null;
    for (const candidate of candidates) {
      const found = attachmentProblem([...next, candidate]);
      if (found) {
        problem ??= found;
        revokeAttachmentUrl(candidate);
      } else {
        next = [...next, candidate];
      }
    }
    const added = next.length - attachmentsRef.current.length;
    attachmentsRef.current = next;
    setAttachments(next);
    setValidationError(problem);
    return added;
  }, []);

  const addFiles = useCallback(
    async (files: File[]) => {
      const candidates = await Promise.all(
        files.map((file, i) =>
          createFileAttachment(
            file,
            file.type.startsWith('image/') ? `obrazok-${Date.now()}-${i + 1}.png` : `subor-${i + 1}`,
          ),
        ),
      );
      return candidates.length > 0 ? addAttachments(candidates) : 0;
    },
    [addAttachments],
  );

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
      if (addAttachments([att]) === 0) return false;
      flashNotice(`Dlhý text bol vložený ako ${att.name}.`);
      return true;
    },
    [addAttachments, flashNotice],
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
        void addFiles(imageFiles).then(added => {
          if (added > 0) flashNotice(added === 1 ? 'Obrázok pridaný ako príloha.' : `Pridané obrázky: ${added}.`);
        });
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
  const SendIcon = submitIntent === 'plan' ? ClipboardList : ArrowUp;

  const selectIntent = useCallback(
    (nextIntent: SubmitIntent) => {
      setSubmitIntent(nextIntent);
      requestAnimationFrame(() => {
        textareaRef.current?.focus({ preventScroll: true });
      });
    },
    [setSubmitIntent],
  );

  const submit = useCallback(() => {
    if (!canSubmit) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setValidationError('Bez pripojenia sa správa neodoslala, text aj prílohy zostali zachované.');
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
        <div
          className="pointer-events-auto rounded-xl border border-line-strong bg-surface focus-within:border-dim px-3 pt-1 pb-3"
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
            className="h-4 flex items-center justify-center touch-none cursor-grab active:cursor-grabbing select-none"
          >
            <span className="w-8 h-1 rounded-pill bg-line-strong" />
          </div>

          {validationError ? (
            <Notice
              tone="error"
              role="alert"
              className="mb-2"
              onClose={() => setValidationError(null)}
              closeLabel="Zavrieť chybu"
            >
              {validationError}
            </Notice>
          ) : (
            pasteNotice && (
              <p role="status" className="pb-2 px-1 text-ui text-muted">
                {pasteNotice}
              </p>
            )
          )}

          {attachments.length > 0 && (
            <ul aria-label="Prílohy" className="pb-2 flex items-center gap-2 overflow-x-auto vk-scroll-clean">
              {attachments.map(att => (
                <li
                  key={att.id}
                  title={att.previewText || att.name}
                  className="flex items-center gap-2 pl-2 rounded-md border border-line bg-code shrink-0 max-w-60"
                >
                  {att.kind === 'image' && att.objectUrl ? (
                    <img src={att.objectUrl} alt="" className="w-8 h-8 rounded-sm object-cover shrink-0" />
                  ) : att.kind === 'text' ? (
                    <FileText className="w-4 h-4 text-muted shrink-0" aria-hidden="true" />
                  ) : (
                    <Paperclip className="w-4 h-4 text-muted shrink-0" aria-hidden="true" />
                  )}
                  <span className="min-w-0 text-caption">
                    <span className="block font-medium truncate">{att.name}</span>
                    <span className="block text-muted tabular-nums">{formatBytes(att.sizeBytes)}</span>
                  </span>
                  <IconButton label={`Odstrániť prílohu ${att.name}`} onClick={() => removeAttachment(att.id)}>
                    <X aria-hidden="true" />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}

          <textarea
            ref={textareaRef}
            id="promptInput"
            aria-label="Správa pre AI"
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
            className="block w-full resize-none max-h-36 py-2 px-1 bg-transparent text-ui text-ink focus-visible:outline-none overflow-y-auto vk-scroll-clean"
          />

          <PromptLengthHint
            value={value}
            onChange={setValue}
            onAttach={() => {
              if (attachText(value.trim())) setValue('');
            }}
          />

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
            <IconButton
              label="Prílohy a rýchle akcie"
              className="-ml-1"
              onClick={() => setSheetOpen(true)}
              disabled={disabled}
            >
              <Plus aria-hidden="true" />
            </IconButton>

            <Menu
              label="Dôkladnosť AI"
              side="top"
              align="start"
              items={RESPONSE_MODES.map(mode => ({
                id: mode.id,
                label: mode.label,
                hint: mode.desc,
                checked: responseMode === mode.id,
                onSelect: () => setResponseMode(mode.id),
              }))}
              trigger={props => (
                <Button variant="ghost" size="tight" {...props}>
                  {activeModeLabel}
                  <ChevronDown className="w-4 h-4" aria-hidden="true" />
                </Button>
              )}
            />

            {generating && onStop ? (
              <Button
                variant="danger"
                className="ml-auto"
                aria-label="Zastaviť generovanie"
                icon={<Square className="w-3 h-3 fill-current" aria-hidden="true" />}
                onClick={onStop}
              >
                Zastaviť
              </Button>
            ) : (
              <div className="relative ml-auto flex items-center gap-1 shrink-0" data-send-intent>
                <Menu
                  label="Režim odoslania požiadavky"
                  side="top"
                  open={intentMenuOpen}
                  onOpenChange={setIntentMenuOpen}
                  items={SUBMIT_INTENTS.map(({ id, label, desc, icon: Icon }) => ({
                    id,
                    label,
                    hint: desc,
                    icon: <Icon aria-hidden="true" />,
                    checked: submitIntent === id,
                    onSelect: () => selectIntent(id),
                  }))}
                  trigger={props => (
                    <Button
                      variant="ghost"
                      size="tight"
                      disabled={disabled}
                      aria-label={`Režim odoslania: ${activeIntentMeta.label}`}
                      title={`Režim odoslania: ${activeIntentMeta.label} (Alt+↑)`}
                      {...props}
                    >
                      {activeIntentMeta.shortLabel}
                    </Button>
                  )}
                />

                <button
                  type="button"
                  aria-disabled={!canSubmit}
                  aria-label={`Odoslať (${activeIntentMeta.label})`}
                  title={`${activeIntentMeta.label}. Podržaním, pravým kliknutím alebo Alt+↑ zmeníš režim.`}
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
                    submit();
                  }}
                  className={`relative w-9 h-9 rounded-pill flex items-center justify-center touch-none select-none shrink-0 transition-[transform,opacity] ${
                    isHoldingSend ? 'scale-[0.94]' : ''
                  } ${canSubmit ? 'bg-accent text-accent-ink' : 'bg-raised text-dim'}`}
                >
                  {isHoldingSend && (
                    <span
                      className="vk-hold-ring pointer-events-none absolute -inset-1 rounded-pill border-2 border-ink"
                      aria-hidden="true"
                    />
                  )}
                  <SendIcon className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <Dialog
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Prílohy a rýchle akcie"
        width="sm"
        footer={
          <Button
            variant="ghost"
            icon={<Trash2 className="w-4 h-4" aria-hidden="true" />}
            onClick={clearDraft}
            disabled={!value && attachments.length === 0}
          >
            Vyčistiť rozpísanú správu
          </Button>
        }
      >
        <div className="space-y-6">
          <Button
            className="w-full"
            icon={<Upload className="w-4 h-4" aria-hidden="true" />}
            onClick={() => fileInputRef.current?.click()}
          >
            Nahrať súbor alebo obrázok
          </Button>
          <section className="space-y-2">
            <h3 className="text-ui font-semibold">Rýchle príkazy</h3>
            <ul className="rounded-md border border-line divide-y divide-line overflow-hidden">
              {QUICK_COMMANDS.map(cmd => (
                <li key={cmd}>
                  <button
                    type="button"
                    onClick={() => {
                      setValue(prev => (prev.trim() ? `${prev.trim()}\n${cmd}` : cmd));
                      setSheetOpen(false);
                      requestAnimationFrame(focusInput);
                    }}
                    className="w-full min-h-11 px-4 py-2 text-ui text-left hover:bg-hover"
                  >
                    {cmd}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </Dialog>
    </>
  );
});
