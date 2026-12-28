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
  FileText,
  Keyboard,
  Paperclip,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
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
import { useComposerHeight, useKeyboardState } from './ChatProvider';
import { useComposerSwipeGestures } from './useComposerSwipeGestures';
import { MAX_MESSAGE_CONTENT_LENGTH } from '../../../shared/contracts';
import {
  validateAttachment,
  validateOutgoingMessage,
} from '../../services/contracts/validatedClient';

export interface ComposerPrefill {
  id: number;
  text: string;
}

export interface ChatComposerProps {
  onSend: (text: string, attachments?: ComposerAttachment[]) => void;
  disabled?: boolean;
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

const QUICK_COMMANDS = [
  'Zlepši responzivitu a dotykové plochy pre mobil',
  'Zjednoť farebný kontrast a typografiu',
  'Pridaj prázdny stav a prehľadné chybové hlásenie',
  'Skontroluj prístupnosť a ovládanie klávesnicou',
] as const;

/**
 * Floating "Liquid Glass" composer pinned over the scrollable MessagesList.
 * - Isolated local state so typing never re-renders older messages.
 * - Swipe up on handle -> focus input; swipe down -> blur & dismiss keyboard.
 * - Ergonomic MobileBottomSheet for attachments, model style, quick commands & draft actions.
 * - Automatic Paste-to-File conversion for screenshots & long text blocks (>250 chars / >8 lines).
 */
export const ChatComposer = memo(function ChatComposer({
  onSend,
  disabled = false,
  placeholder = 'Navrhni ďalšiu úpravu alebo vlož súbor…',
  prefill = null,
  onPrefillConsumed,
  projectId = 'workspace-default',
}: ChatComposerProps) {
  const { composerRef } = useComposerHeight();
  const { keyboardHeight } = useKeyboardState();

  const [value, setValue] = useState('');
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [responseMode, setResponseMode] = useState<(typeof RESPONSE_MODES)[number]['id']>('balanced');

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastPrefillIdRef = useRef<number | null>(null);
  const textFileCounterRef = useRef(0);
  const activeAttachmentsRef = useRef<ComposerAttachment[]>([]);
  const noticeTimerRef = useRef<number | null>(null);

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

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
      for (const att of activeAttachmentsRef.current) {
        revokeAttachmentUrl(att);
      }
    };
  }, []);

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
    const nextHeight = Math.min(MAX_TEXTAREA_HEIGHT_PX, Math.max(36, el.scrollHeight));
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
            ? 'Obrázok zo schránky pridaný ako príloha.'
            : `${imageFiles.length} obrázky zo schránky pridané ako prílohy.`,
        );
        return;
      }

      const plainText = clipboard.getData('text/plain');
      if (plainText && shouldConvertTextToFile(plainText)) {
        e.preventDefault();
        textFileCounterRef.current += 1;
        const att = createTextAttachment(plainText, textFileCounterRef.current);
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
          return;
        }
        setValidationError(null);
        setAttachments(prev => [...prev, att]);
        flashNotice(`Dlhý text bol vložený ako ${att.name}.`);
      }
    },
    [addFiles, flashNotice],
  );

  const canSubmit = !disabled && (value.trim().length > 0 || attachments.length > 0);

  const submit = useCallback(() => {
    if (!canSubmit) return;
    const outgoingAttachments = attachments;
    const combinedPrompt = formatPromptWithAttachments(value, outgoingAttachments);

    // Runtime-validate message payload against the shared Zod contract before dispatch.
    const checked = validateOutgoingMessage({
      id: `msg-${Date.now()}`,
      projectId,
      role: 'user',
      content: value.trim() || `Priložené súbory: ${outgoingAttachments.map(a => a.name).join(', ')}`,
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
    setValue('');
    setAttachments([]);
    setPasteNotice(null);
    onSend(combinedPrompt, outgoingAttachments);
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
        className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-3 pt-1"
        style={{
          paddingBottom: `max(0.75rem, env(safe-area-inset-bottom)${keyboardHeight > 0 ? ', 0.5rem' : ''})`,
        }}
      >
        <div
          className="pointer-events-auto rounded-[14px] border border-white/[0.11] bg-[#1B1B1E]/82 backdrop-blur-md shadow-[0_12px_32px_rgba(0,0,0,0.48)] focus-within:border-[#4ADE80]/45"
          style={{
            transform: dragOffsetY !== 0 ? `translateY(${dragOffsetY}px)` : undefined,
            transition: isDragging ? 'none' : 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1)',
          }}
        >
          {/* Subtle swipe handle: swipe up focuses input, swipe down hides keyboard */}
          <div
            {...handleTouchProps}
            aria-hidden="true"
            title="Potiahni nahor pre písanie, nadol pre skrytie klávesnice"
            className="h-4 flex items-center justify-center touch-none cursor-grab active:cursor-grabbing select-none"
          >
            <span className="w-8 h-1 rounded-full bg-white/[0.16]" />
          </div>

          {validationError && (
            <div
              role="alert"
              className="px-3 pb-1 flex items-center justify-between gap-2 text-[11px] text-red-300"
            >
              <span className="truncate">{validationError}</span>
              <button
                type="button"
                onClick={() => setValidationError(null)}
                aria-label="Zavrieť chybu"
                className="text-red-300/75 hover:text-red-100 p-1 -m-1 shrink-0"
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
          )}

          {pasteNotice && !validationError && (
            <div className="px-3 pb-1 flex items-center justify-between gap-2 text-[11px] text-[#4ADE80]">
              <span className="truncate">{pasteNotice}</span>
              <button
                type="button"
                onClick={() => setPasteNotice(null)}
                aria-label="Zavrieť oznam"
                className="text-[#71717A] hover:text-[#FAFAFA] p-1 -m-1 shrink-0"
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
          )}

          {attachments.length > 0 && (
            <div className="v0-clean-textarea px-2.5 pb-1 flex items-center gap-2 overflow-x-auto">
              {attachments.map(att => (
                <div
                  key={att.id}
                  title={att.previewText || att.name}
                  className="group relative flex items-center gap-2 pl-2 pr-0.5 py-0.5 rounded-[10px] border border-white/[0.1] bg-[#141416]/90 shrink-0 max-w-[240px]"
                >
                  {att.kind === 'image' && att.objectUrl ? (
                    <img
                      src={att.objectUrl}
                      alt={att.name}
                      className="w-9 h-9 rounded-md object-cover border border-white/[0.08] shrink-0"
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-md bg-[#27272B] border border-white/[0.08] flex items-center justify-center shrink-0 text-[#4ADE80]">
                      {att.kind === 'text' ? (
                        <FileText className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Paperclip className="w-4 h-4" aria-hidden="true" />
                      )}
                    </div>
                  )}

                  <div className="min-w-0 pr-0.5">
                    <div className="text-[11.5px] font-medium text-[#FAFAFA] truncate">
                      {att.name}
                    </div>
                    <div className="text-[10.5px] font-mono text-[#71717A] tabular-nums whitespace-nowrap">
                      {formatBytes(att.sizeBytes)}
                      {att.lineCount ? ` · ${att.lineCount} r.` : ''}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => removeAttachment(att.id)}
                    aria-label={`Odstrániť prílohu ${att.name}`}
                    className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-lg flex items-center justify-center text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.08] transition-colors shrink-0"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Main compact input row (keeps mobile composer comfortably under 15% viewport height) */}
          <div className="px-1.5 pb-1.5 flex items-end gap-1">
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
              aria-label="Prílohy, režim a rýchle príkazy"
              title="Prílohy, režim a rýchle príkazy"
              className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-[10px] flex items-center justify-center text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.08] disabled:opacity-40 transition-colors shrink-0"
            >
              <Plus className="w-[18px] h-[18px]" aria-hidden="true" />
            </button>

            <textarea
              ref={textareaRef}
              id="promptInput"
              rows={1}
              value={value}
              onChange={e => {
                setValue(e.target.value);
                if (validationError && e.target.value.length <= MAX_MESSAGE_CONTENT_LENGTH) {
                  setValidationError(null);
                }
              }}
              onPaste={handlePaste}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder={placeholder}
              className="v0-clean-textarea flex-1 resize-none min-h-[36px] max-h-[136px] py-2 px-1 bg-transparent text-[13px] leading-[20px] text-[#FAFAFA] placeholder:text-[#71717A] focus:outline-none overflow-y-auto self-center"
            />

            <button
              type="button"
              onClick={submit}
              disabled={!canSubmit}
              aria-label="Odoslať správu"
              className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-[10px] bg-[#16A34A] hover:bg-[#15803D] disabled:bg-[#27272B] disabled:text-[#71717A] text-[#052E16] flex items-center justify-center transition-colors shrink-0"
            >
              <ArrowUp className="w-[18px] h-[18px]" strokeWidth={2.4} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Ergonomic mobile bottom sheet: attachments, response style, quick commands & draft actions */}
      <MobileBottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Prílohy a rýchle akcie"
      >
        <section className="space-y-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#71717A]">
            Prílohy
          </h3>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full min-h-[48px] px-3.5 rounded-xl border border-white/[0.1] bg-[#141416] hover:bg-white/[0.06] text-[13px] font-medium text-[#FAFAFA] flex items-center gap-3 text-left"
          >
            <Upload className="w-4 h-4 text-[#4ADE80] shrink-0" aria-hidden="true" />
            <span>Nahrať súbor alebo obrázok</span>
          </button>
          {attachments.length > 0 && (
            <div className="space-y-1.5 pt-1">
              {attachments.map(att => (
                <div
                  key={att.id}
                  className="min-h-[44px] pl-3 pr-1 rounded-lg border border-white/[0.07] bg-[#141416]/80 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-[12.5px] text-[#FAFAFA] truncate">{att.name}</div>
                    <div className="text-[11px] font-mono text-[#71717A]">
                      {formatBytes(att.sizeBytes)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeAttachment(att.id)}
                    aria-label={`Odstrániť ${att.name}`}
                    className="min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center text-[#A1A1AA] hover:text-red-400"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#71717A] flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            Štýl odpovede
          </h3>
          <div className="grid grid-cols-1 gap-1.5">
            {RESPONSE_MODES.map(mode => {
              const selected = responseMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setResponseMode(mode.id)}
                  className={`w-full min-h-[48px] px-3.5 py-2 rounded-xl border text-left transition-colors ${
                    selected
                      ? 'border-[#4ADE80]/50 bg-[#16A34A]/15 text-[#FAFAFA]'
                      : 'border-white/[0.08] bg-[#141416] text-[#D4D4D8] hover:bg-white/[0.05]'
                  }`}
                >
                  <div className="text-[13px] font-medium">{mode.label}</div>
                  <div className="text-[11.5px] text-[#A1A1AA]">{mode.desc}</div>
                </button>
              );
            })}
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#71717A] flex items-center gap-1.5">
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
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-white/[0.08] bg-[#141416] hover:bg-white/[0.06] text-[12.5px] text-[#E4E4E7] text-left"
              >
                {cmd}
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-2 pt-1 border-t border-white/[0.07]">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                dismissKeyboard();
                setSheetOpen(false);
              }}
              className="min-h-[44px] px-3 rounded-xl border border-white/[0.1] bg-[#141416] hover:bg-white/[0.06] text-[12px] font-medium text-[#D4D4D8] flex items-center justify-center gap-1.5"
            >
              <Keyboard className="w-4 h-4" aria-hidden="true" />
              Skryť klávesnicu
            </button>
            <button
              type="button"
              onClick={clearDraft}
              disabled={!value && attachments.length === 0}
              className="min-h-[44px] px-3 rounded-xl border border-white/[0.1] bg-[#141416] hover:bg-red-500/10 hover:border-red-500/30 disabled:opacity-40 text-[12px] font-medium text-[#D4D4D8] flex items-center justify-center gap-1.5"
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
              Vyčistiť koncept
            </button>
          </div>
        </section>
      </MobileBottomSheet>
    </>
  );
});
