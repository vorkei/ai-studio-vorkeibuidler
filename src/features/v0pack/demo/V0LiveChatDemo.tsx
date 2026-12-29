import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import {
  AlertCircle,
  ArrowDown,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Keyboard,
  MessageSquare,
  Paperclip,
  Send,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import { MobileBottomSheet } from '../../../components/MobileBottomSheet';
import { uid } from '../../../lib/utils';
import { validateAndAuthorizeDraft, validateOutgoingMessage } from '../../../services/contracts/validatedClient';
import { persistenceScope } from '../../../services/persistence/db';
import {
  globalStreamAnimationPool,
  type AnimationPoolStats,
} from '../../chat/animationPool';
import {
  createTextAttachment,
  formatBytes,
  revokeAttachmentUrl,
  shouldConvertTextToFile,
  type ComposerAttachment,
} from '../../chat/attachments';
import {
  ChatProvider,
  useComposerHeight,
  useKeyboardState,
  useMessageList,
  useNewMessageAnimation,
} from '../../chat/ChatProvider';
import { useDisableFade } from '../../chat/DisableFadeProvider';

interface DemoMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachments?: ComposerAttachment[];
  streaming?: boolean;
}

const EXISTING_HISTORY: DemoMessage[] = [
  {
    id: 'hist-1',
    role: 'user',
    text: 'Ako zabezpečíme, aby sa Home koncept nikdy neprelial medzi dvoma účtami v rovnakom prehliadači?',
  },
  {
    id: 'hist-2',
    role: 'assistant',
    text: 'Každý účet má vlastný kľúčový priestor v úložisku a pri odhlásení alebo vypršaní relácie zostane rozsah zamknutý bez čítania aj zápisu. Starý spoločný kľúč zo sessionStorage sa pri štarte bezpečne vymaže.',
  },
  {
    id: 'hist-3',
    role: 'user',
    text: 'Prečo sme pri otvorení existujúceho chatu nevideli opakovanú animáciu?',
  },
  {
    id: 'hist-4',
    role: 'assistant',
    text: 'Tieto správy sú už označené ako videné v zdieľanom DisableFade registri, takže sa animačný pool preskočí a vykreslia sa okamžite. Úvodný scroll na koniec prebehne bez inverted listu.',
  },
];

const QUICK_PROMPTS = [
  'Navrhni plynulý mobilný composer s podporou príloh a bezpečnej zóny',
  'Vysvetli výpočet blank size pri postupnom streamovaní dlhej odpovede',
  'Skontroluj runtime validáciu zdieľaného Zod API kontraktu',
];

const SAMPLE_PASTE_BRIEF = [
  'Zadanie pre produktový tím VORKEI: pripraviť responzívny prehľad projektov s čistou tmavou témou, podporou mobilnej PWA, plávajúcim spodným composerom a bezpečnou izoláciou údajov medzi účtami.',
  'Všetky odoslané správy a prílohy prechádzajú cez jednotný runtime-validovaný Zod kontrakt s čitateľnými slovenskými hláškami.',
].join(' ');

const STREAM_PREVIEW_RESPONSE = [
  'Používam zdieľané produkčné jadro VORKEI bez paralelných kópií.',
  'Prvá používateľská správa sa usadí na hornom okraji pomocou dynamického blankSize priestoru, takže sa odpoveď pod ňou vypĺňa smerom nadol bez skákania obrazu.',
  'Slová prichádzajú cez spoločný animačný pool s limitom štyroch súbežných animácií a rozostupom 32 milisekúnd. Pri dlhšej fronte nad desať položiek sa dávka adaptívne zväčší.',
  'Ak odscrolluješ nahor, zoznam sa prestane posúvať a nad plávajúcim composerom sa zobrazí tlačidlo Skočiť na koniec.',
  'Po prepnutí a návrate späť ostávajú videné správy uložené v DisableFade registri bez opätovného blikania.',
].join(' ');

function StaggeredWord({
  id,
  text,
  active,
}: {
  id: string;
  text: string;
  active: boolean;
}) {
  const [phase, setPhase] = useState<'queued' | 'animating' | 'done'>(active ? 'queued' : 'done');
  const [durationMs, setDurationMs] = useState(360);

  useEffect(() => {
    if (!active) return;
    return globalStreamAnimationPool.enqueue({
      id,
      onStart: duration => {
        setDurationMs(duration);
        setPhase('animating');
      },
      onComplete: () => {
        setPhase('done');
      },
    });
  }, [active, id]);

  if (phase === 'done') return <>{text} </>;
  return (
    <span
      style={{
        opacity: phase === 'animating' ? 1 : 0,
        transition: `opacity ${durationMs}ms cubic-bezier(0.16, 1, 0.3, 1)`,
      }}
    >
      {text}{' '}
    </span>
  );
}

function StreamedText({
  messageId,
  text,
  streaming,
}: {
  messageId: string;
  text: string;
  streaming?: boolean;
}) {
  const { hasSeenMessage, markMessageSeen } = useNewMessageAnimation();
  const { hasSeen, markSeen } = useDisableFade();
  const [alreadySeen] = useState(() => hasSeenMessage(messageId) || hasSeen(messageId));
  const shouldFade = !!streaming && !alreadySeen;

  useEffect(() => {
    if (!streaming) {
      markMessageSeen(messageId);
      markSeen(messageId);
    }
  }, [streaming, markMessageSeen, markSeen, messageId]);

  if (!shouldFade) return <>{text}</>;
  const words = text.split(' ').filter(Boolean);
  return (
    <>
      {words.map((word, index) => (
        <StaggeredWord
          key={`${messageId}-${index}`}
          id={`${messageId}-w-${index}`}
          text={word}
          active
        />
      ))}
    </>
  );
}

function toContractAttachments(attachments: readonly ComposerAttachment[]) {
  return attachments
    .filter((att): att is ComposerAttachment & { kind: 'image' | 'text' } => att.kind !== 'file')
    .map(att => ({
      id: att.id,
      kind: att.kind,
      name: att.name,
      mimeType: att.mimeType,
      sizeBytes: Math.max(0, Math.round(att.sizeBytes)),
      previewUrl: att.objectUrl,
      textContent: att.textContent,
    }));
}

function ChatSurface({
  chatKey,
  ownerScope,
  initialMessages,
  activeChat,
  onSwitchChat,
}: {
  chatKey: string;
  ownerScope: string;
  initialMessages: DemoMessage[];
  activeChat: 'new' | 'existing';
  onSwitchChat: (target: 'new' | 'existing') => void;
}) {
  const { composerRef, composerHeight } = useComposerHeight();
  const {
    listRef,
    blankSize,
    setBlankSize,
    distanceFromEnd,
    isNearBottomRef,
    handleScroll,
    scrollToEnd,
  } = useMessageList();
  const {
    isMessageSendAnimating,
    setIsMessageSendAnimating,
    didUserMessageAnimate,
    setDidUserMessageAnimate,
    seenMessageIds,
  } = useNewMessageAnimation();
  const { keyboardHeight, simulatedKeyboard, setSimulatedKeyboard } = useKeyboardState();

  const [messages, setMessages] = useState<DemoMessage[]>(initialMessages);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [validatorOpen, setValidatorOpen] = useState(false);
  const [poolStats, setPoolStats] = useState<AnimationPoolStats>(() =>
    globalStreamAnimationPool.getStats(),
  );
  const [initialSettled, setInitialSettled] = useState(activeChat === 'new');

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastUserRef = useRef<HTMLDivElement>(null);
  const lastAssistantRef = useRef<HTMLDivElement>(null);
  const streamTimerRef = useRef<number | null>(null);
  const startTimerRef = useRef<number | null>(null);
  const attachmentsRef = useRef<ComposerAttachment[]>([]);
  const swipeStartRef = useRef<number | null>(null);
  const pasteCounterRef = useRef(0);

  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  // Sample shared animation pool stats only while actively streaming.
  useEffect(() => {
    if (!streaming) {
      setPoolStats(globalStreamAnimationPool.getStats());
      return;
    }
    const timer = window.setInterval(() => {
      setPoolStats(globalStreamAnimationPool.getStats());
    }, 80);
    return () => window.clearInterval(timer);
  }, [streaming]);

  // Auto-follow bottom only when composer grows while user is already at the end.
  const prevComposerHeightRef = useRef(composerHeight);
  useEffect(() => {
    if (composerHeight > prevComposerHeightRef.current && isNearBottomRef.current) {
      requestAnimationFrame(() => scrollToEnd(false));
    }
    prevComposerHeightRef.current = composerHeight;
  }, [composerHeight, isNearBottomRef, scrollToEnd]);

  // Auto-grow textarea cleanly up to 6 lines without scrollbars or bounce.
  useLayoutEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(132, Math.max(40, ta.scrollHeight))}px`;
  }, [input]);

  // Recompute dynamic blankSize whenever heights or keyboard change.
  const recomputeBlankSize = useCallback(() => {
    const container = listRef.current;
    if (!container || messages.length === 0) {
      setBlankSize(0);
      return;
    }
    const containerH = container.clientHeight;
    const lastUserH = lastUserRef.current?.offsetHeight ?? 0;
    const lastAssistantH = lastAssistantRef.current?.offsetHeight ?? 0;
    const hasUser = messages.some(m => m.role === 'user');
    if (!hasUser) {
      setBlankSize(0);
      return;
    }
    const nextBlank = Math.max(
      0,
      containerH - lastUserH - lastAssistantH - composerHeight - keyboardHeight - 40,
    );
    setBlankSize(nextBlank);
  }, [listRef, messages, composerHeight, keyboardHeight, setBlankSize]);

  useEffect(() => {
    recomputeBlankSize();
  }, [recomputeBlankSize]);

  // Multi-step initial scrollToEnd for existing chat (no inverted list jitter).
  useEffect(() => {
    if (activeChat !== 'existing' || initialSettled) return;
    let settleTimer: number | undefined;
    scrollToEnd(false);
    const raf1 = requestAnimationFrame(() => {
      scrollToEnd(false);
      settleTimer = window.setTimeout(() => {
        scrollToEnd(false);
        setInitialSettled(true);
      }, 16);
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (settleTimer !== undefined) window.clearTimeout(settleTimer);
    };
  }, [activeChat, initialSettled, scrollToEnd]);

  // Cleanup timers and revoke object URLs on unmount.
  useEffect(() => {
    return () => {
      if (startTimerRef.current !== null) window.clearTimeout(startTimerRef.current);
      if (streamTimerRef.current !== null) window.clearInterval(streamTimerRef.current);
      attachmentsRef.current.forEach(revokeAttachmentUrl);
    };
  }, []);

  const addTextAttachment = (text: string) => {
    pasteCounterRef.current += 1;
    const att = createTextAttachment(text, pasteCounterRef.current);
    setAttachments(prev => [...prev, att]);
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData.items);
    const imageItem = items.find(item => item.type.startsWith('image/'));
    if (imageItem) {
      const file = imageItem.getAsFile();
      if (file) {
        e.preventDefault();
        const objectUrl = URL.createObjectURL(file);
        setAttachments(prev => [
          ...prev,
          {
            id: 'att_' + uid(),
            kind: 'image',
            name: file.name || `obrazok-${Date.now()}.png`,
            mimeType: file.type,
            sizeBytes: file.size,
            objectUrl,
          },
        ]);
        return;
      }
    }

    const pastedText = e.clipboardData.getData('text/plain');
    if (shouldConvertTextToFile(pastedText)) {
      e.preventDefault();
      addTextAttachment(pastedText);
    }
  };

  const removeAttachment = (id: string) => {
    setAttachments(prev => {
      const target = prev.find(item => item.id === id);
      if (target) revokeAttachmentUrl(target);
      return prev.filter(item => item.id !== id);
    });
  };

  const previewContent = input.trim() || (attachments.length > 0 ? 'Príloha na spracovanie.' : '');
  const validation = validateOutgoingMessage({
    id: 'msg_preview',
    projectId: chatKey,
    role: 'user',
    content: previewContent || 'Ukážková správa na overenie schémy',
    createdAt: new Date().toISOString(),
    attachments: toContractAttachments(attachments),
  });

  const scopeCheck = validateAndAuthorizeDraft(
    {
      ownerScope,
      projectId: chatKey,
      projectTitle: 'Náhľad chatu v0',
      promptDraft: input,
      savedAt: new Date().toISOString(),
      schemaVersion: 1,
    },
    ownerScope,
  );

  const sendMessage = (overrideText?: string) => {
    const content = (overrideText ?? input).trim();
    if (!content && attachments.length === 0) return;
    if (streaming) return;

    const outgoingId = 'msg_' + uid();
    const checked = validateOutgoingMessage({
      id: outgoingId,
      projectId: chatKey,
      role: 'user',
      content: content || 'Odoslaná príloha na spracovanie.',
      createdAt: new Date().toISOString(),
      attachments: toContractAttachments(attachments),
    });

    if (!checked.ok) {
      setValidatorOpen(true);
      return;
    }

    const isFirst = messages.length === 0;
    if (isFirst) {
      setIsMessageSendAnimating(true);
      setDidUserMessageAnimate(false);
    }

    const userMsg: DemoMessage = {
      id: outgoingId,
      role: 'user',
      text: checked.data.content,
      attachments: [...attachments],
    };
    const assistantId = 'asst_' + uid();
    const assistantMsg: DemoMessage = {
      id: assistantId,
      role: 'assistant',
      text: '',
      streaming: true,
    };

    setInput('');
    setAttachments([]);
    setSheetOpen(false);
    setMessages(prev => [...prev, userMsg, assistantMsg]);
    setStreaming(true);

    requestAnimationFrame(() => {
      recomputeBlankSize();
      scrollToEnd(true);
    });

    const startDelay = isFirst ? 360 : 80;
    const words = STREAM_PREVIEW_RESPONSE.split(' ');
    let cursor = 0;

    startTimerRef.current = window.setTimeout(() => {
      startTimerRef.current = null;
      if (isFirst) {
        setDidUserMessageAnimate(true);
        setIsMessageSendAnimating(false);
      }
      streamTimerRef.current = window.setInterval(() => {
        cursor += 3;
        const partial = words.slice(0, cursor).join(' ');
        const finished = cursor >= words.length;
        setMessages(prev =>
          prev.map(msg =>
            msg.id === assistantId ? { ...msg, text: partial, streaming: !finished } : msg,
          ),
        );
        if (finished) {
          if (streamTimerRef.current !== null) {
            window.clearInterval(streamTimerRef.current);
            streamTimerRef.current = null;
          }
          setStreaming(false);
        }
      }, 95);
    }, startDelay);
  };

  // Swipe-up-to-focus / swipe-down-to-blur gesture on composer drag bar.
  const onHandlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    swipeStartRef.current = e.clientY;
  };
  const onHandlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (swipeStartRef.current === null) return;
    const deltaY = e.clientY - swipeStartRef.current;
    swipeStartRef.current = null;
    if (deltaY < -28) {
      textareaRef.current?.focus();
    } else if (deltaY > 28) {
      textareaRef.current?.blur();
      if (simulatedKeyboard > 0) setSimulatedKeyboard(0);
    }
  };

  const lastUserIdx = [...messages].map(m => m.role).lastIndexOf('user');
  const lastAssistantIdx = [...messages].map(m => m.role).lastIndexOf('assistant');

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-4 items-stretch h-[calc(100dvh-230px)] min-h-[540px]">
      {/* Left interactive chat viewport */}
      <div className="relative rounded-[20px] vk-card overflow-hidden flex flex-col bg-[var(--bg-canvas)]">
        {/* Compact toolbar */}
        <div className="h-12 px-3.5 border-b border-[var(--border)] bg-[var(--surface)] flex items-center justify-between gap-3 shrink-0 z-10">
          <div className="flex items-center gap-1 p-1 rounded-[999px] bg-[var(--bg-outer)] border border-[var(--border)]">
            <button
              type="button"
              onClick={() => onSwitchChat('new')}
              className={`h-7 px-3 rounded-[999px] text-[12px] font-medium whitespace-nowrap transition-colors ${
                activeChat === 'new'
                  ? 'bg-[var(--surface-elevated)] text-[var(--text)]'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              Nový chat
            </button>
            <button
              type="button"
              onClick={() => onSwitchChat('existing')}
              className={`h-7 px-3 rounded-[999px] text-[12px] font-medium whitespace-nowrap transition-colors ${
                activeChat === 'existing'
                  ? 'bg-[var(--surface-elevated)] text-[var(--text)]'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              Existujúci chat
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setValidatorOpen(prev => !prev)}
              className={`h-8 px-3 rounded-[999px] border text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                validatorOpen
                  ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border)] text-[var(--text)]/85 hover:bg-white/[0.06]'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Kontrakt</span>
            </button>
            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              className="h-8 px-3 rounded-[999px] border border-[var(--border)] text-[12px] font-medium text-[var(--text)]/85 hover:bg-white/[0.06] flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Rýchle akcie</span>
            </button>
          </div>
        </div>

        {/* Scrollable message list with dynamic blankSize padding */}
        <div
          ref={listRef}
          onScroll={handleScroll}
          className="flex-1 overflow-y-auto vk-scroll-clean px-4 sm:px-6 pt-5 transition-opacity duration-200"
          style={{
            paddingBottom: `${blankSize + composerHeight + keyboardHeight + 24}px`,
            opacity: initialSettled ? 1 : 0,
          }}
        >
          {messages.length === 0 ? (
            <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center max-w-[460px] mx-auto space-y-4">
              <div className="w-11 h-11 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] flex items-center justify-center text-[var(--accent)]">
                <MessageSquare className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-[16px] font-semibold text-[var(--text)]">
                  Vyskúšaj zdieľaný chat engine
                </h3>
                <p className="text-[13px] text-[var(--muted)] leading-relaxed">
                  Tento náhľad používa rovnaký animačný pool, kontrakty, bottom sheet aj Paste-to-File mechanizmus ako hlavné pracovisko.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => sendMessage(QUICK_PROMPTS[0])}
                  className="h-9 px-3.5 rounded-[999px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] text-[12px] text-[var(--text)] transition-colors"
                >
                  Spustiť ukážku streamu
                </button>
                <button
                  type="button"
                  onClick={() => addTextAttachment(SAMPLE_PASTE_BRIEF)}
                  className="h-9 px-3.5 rounded-[999px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] text-[12px] text-[var(--text)] transition-colors"
                >
                  Vyskúšať Paste-to-File (.txt)
                </button>
              </div>
            </div>
          ) : (
            <div className="max-w-[680px] mx-auto space-y-5">
              {messages.map((msg, idx) => {
                const isFirstUser = idx === 0 && msg.role === 'user' && isMessageSendAnimating;
                const isFirstAssistantWaiting =
                  idx === 1 &&
                  msg.role === 'assistant' &&
                  activeChat === 'new' &&
                  !didUserMessageAnimate &&
                  messages.length === 2 &&
                  streaming;
                const refTarget =
                  idx === lastUserIdx
                    ? lastUserRef
                    : idx === lastAssistantIdx
                      ? lastAssistantRef
                      : undefined;

                return (
                  <div
                    key={msg.id}
                    ref={refTarget}
                    className={isFirstUser ? 'v0-first-user-in' : ''}
                    style={{
                      opacity: isFirstAssistantWaiting ? 0 : 1,
                      transition: 'opacity 320ms ease',
                    }}
                  >
                    {msg.role === 'user' ? (
                      <div className="flex justify-end">
                        <div className="max-w-[85%] rounded-[18px] bg-[var(--surface-elevated)] border border-[var(--border)] px-4 py-3 text-[14px] leading-relaxed text-[var(--text)] space-y-2">
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pb-1">
                              {msg.attachments.map(att => (
                                <span
                                  key={att.id}
                                  className="inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--bg-canvas)] border border-[var(--border)] px-2 py-1 text-[11px] font-mono text-[var(--text)]/90"
                                >
                                  {att.kind === 'image' ? (
                                    <ImageIcon className="w-3 h-3 text-[var(--accent)]" aria-hidden="true" />
                                  ) : (
                                    <FileText className="w-3 h-3 text-[var(--accent)]" aria-hidden="true" />
                                  )}
                                  {att.name}
                                </span>
                              ))}
                            </div>
                          )}
                          <div>{msg.text}</div>
                        </div>
                      </div>
                    ) : (
                      <div className="text-[14px] leading-[1.7] text-[var(--text)]/90 space-y-1">
                        <div className="text-[12px] font-medium text-[var(--muted)] mb-1">
                          VORKEI
                          {msg.streaming ? ' · streamujem…' : ''}
                        </div>
                        <p className="whitespace-pre-wrap">
                          <StreamedText
                            messageId={msg.id}
                            text={msg.text || 'Pripravujem odpoveď…'}
                            streaming={msg.streaming}
                          />
                        </p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Floating jump-to-bottom button when scrolled up */}
        {messages.length > 0 && distanceFromEnd > 80 && (
          <button
            type="button"
            onClick={() => scrollToEnd(true)}
            style={{ bottom: `${composerHeight + keyboardHeight + 18}px` }}
            className="absolute left-1/2 -translate-x-1/2 z-20 h-9 px-3.5 rounded-[999px] vk-glass text-[12px] font-medium text-[var(--text)] flex items-center gap-1.5 hover:brightness-110 transition whitespace-nowrap"
          >
            <ArrowDown className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
            Skočiť na koniec
          </button>
        )}

        {/* Floating Liquid Glass composer */}
        <div
          ref={composerRef as RefObject<HTMLDivElement | null>}
          style={{ bottom: `${keyboardHeight}px` }}
          className="absolute left-0 right-0 z-20 p-3 sm:p-4 vk-dock-scrim transition-[bottom] duration-200"
        >
          <div className="max-w-[680px] mx-auto rounded-[22px] vk-glass overflow-hidden">
            {/* Swipe-up-to-focus / swipe-down-to-blur drag handle */}
            <div
              onPointerDown={onHandlePointerDown}
              onPointerUp={onHandlePointerUp}
              title="Potiahni nahor pre fokus, nadol pre skrytie vstupu"
              className="h-5 flex items-center justify-center cursor-ns-resize touch-none hover:bg-white/[0.03]"
            >
              <span className="w-9 h-1 rounded-full bg-white/[0.18]" aria-hidden="true" />
            </div>

            {attachments.length > 0 && (
              <div className="px-3.5 pb-2 flex flex-wrap gap-2">
                {attachments.map(att => (
                  <div
                    key={att.id}
                    className="flex items-center gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--bg-canvas)]/90 pl-2 pr-1.5 py-1 text-[12px]"
                  >
                    {att.kind === 'image' && att.objectUrl ? (
                      <img
                        src={att.objectUrl}
                        alt={att.name}
                        className="w-6 h-6 rounded object-cover"
                      />
                    ) : (
                      <FileText className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" aria-hidden="true" />
                    )}
                    <span className="font-mono text-[var(--text)]/90 max-w-[160px] truncate">{att.name}</span>
                    <span className="font-mono text-[11px] text-[var(--muted)]">{formatBytes(att.sizeBytes)}</span>
                    <button
                      type="button"
                      onClick={() => removeAttachment(att.id)}
                      aria-label={`Odstrániť prílohu ${att.name}`}
                      className="p-1 rounded-[999px] hover:bg-white/[0.1] text-[var(--muted)] hover:text-[var(--text)]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="px-3.5 pb-3 flex items-end gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.txt,.md,.json,.ts,.tsx"
                className="hidden"
                onChange={e => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const isImg = file.type.startsWith('image/');
                  const objectUrl = isImg ? URL.createObjectURL(file) : undefined;
                  setAttachments(prev => [
                    ...prev,
                    {
                      id: 'att_' + uid(),
                      kind: isImg ? 'image' : 'text',
                      name: file.name,
                      mimeType: file.type || 'text/plain',
                      sizeBytes: file.size,
                      objectUrl,
                    },
                  ]);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Pridať prílohu"
                className="vk-circle-btn shrink-0"
              >
                <Paperclip className="w-4 h-4" />
              </button>

              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={e => setInput(e.target.value)}
                onPaste={handlePaste}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    sendMessage();
                  }
                }}
                placeholder="Napíš správu alebo vlož dlhý text / obrázok (Ctrl+V)…"
                className="v0-clean-textarea flex-1 resize-none bg-transparent py-2 text-[14px] text-[var(--text)] placeholder:text-[var(--dim)] focus:outline-none leading-relaxed"
              />

              <button
                type="button"
                disabled={streaming || (!input.trim() && attachments.length === 0)}
                onClick={() => sendMessage()}
                aria-label="Odoslať správu"
                className="h-10 w-10 rounded-[999px] bg-[var(--text)] hover:opacity-90 disabled:bg-[var(--surface-elevated)] disabled:text-[var(--dim)] text-[var(--bg-canvas)] font-semibold flex items-center justify-center shrink-0 transition"
              >
                <Send className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* Optional keyboard viewport offset preview */}
        {keyboardHeight > 0 && (
          <div
            style={{ height: `${keyboardHeight}px` }}
            className="absolute bottom-0 left-0 right-0 z-10 border-t border-[var(--border)] bg-[var(--bg-outer)] flex flex-col items-center justify-center text-[12px] text-[var(--muted)] gap-2"
          >
            <Keyboard className="w-5 h-5 text-[var(--muted)]" aria-hidden="true" />
            <span className="font-mono tabular-nums">Výška virtuálnej klávesnice · {keyboardHeight}px</span>
            <button
              type="button"
              onClick={() => setSimulatedKeyboard(0)}
              className="h-7 px-3 rounded-[999px] border border-[var(--border-strong)] text-[var(--text)] hover:bg-white/[0.06]"
            >
              Skryť klávesnicu
            </button>
          </div>
        )}

        {/* Contract validator overlay backed by shared Zod contracts */}
        {validatorOpen && (
          <div className="absolute top-14 right-3 z-30 w-[340px] max-w-[calc(100%-24px)] rounded-[18px] vk-glass p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold text-[var(--text)]">Validátor API kontraktu</span>
              <button
                type="button"
                onClick={() => setValidatorOpen(false)}
                aria-label="Zavrieť validátor"
                className="p-1.5 rounded-[999px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-white/[0.08]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div
              className={`rounded-[12px] border p-3 text-[12px] space-y-1.5 ${
                validation.ok && scopeCheck.ok
                  ? 'border-[var(--accent)]/35 bg-[var(--accent-soft)] text-[var(--text)]'
                  : 'border-[var(--danger)]/40 bg-[var(--danger-soft)] text-[var(--text)]'
              }`}
            >
              <div className="flex items-center gap-1.5 font-semibold">
                {validation.ok && scopeCheck.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-[var(--danger)]" aria-hidden="true" />
                )}
                <span>
                  {validation.ok && scopeCheck.ok
                    ? 'Zdieľaný Zod kontrakt je platný'
                    : 'Zachytená chyba kontraktu'}
                </span>
              </div>
              {validation.ok && scopeCheck.ok ? (
                <div className="font-mono text-[11px] text-[var(--accent)]">
                  ownerScope: {ownerScope} · prílohy: {attachments.length}
                </div>
              ) : (
                <div className="space-y-1">
                  {!scopeCheck.ok && <div>{scopeCheck.message}</div>}
                  {!validation.ok && <div>{validation.message}</div>}
                  {!validation.ok && validation.fieldErrors && (
                    <ul className="space-y-1 list-disc pl-4">
                      {Object.entries(validation.fieldErrors).map(([field, message]) => (
                        <li key={field}>
                          <code className="font-mono text-[11px]">{field}</code>: {message}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Right inspector panel showing live production module values */}
      <aside className="rounded-[20px] vk-card p-4 flex flex-col gap-5 overflow-y-auto vk-scroll-clean">
        <div className="space-y-3">
          <h3 className="text-[13px] font-semibold text-[var(--text)]">Živé hodnoty jadra</h3>
          <div className="divide-y divide-[var(--border)] text-[12px]">
            <div className="py-2 flex items-center justify-between">
              <span className="text-[var(--muted)]">blankSize</span>
              <span className="font-mono tabular-nums text-[var(--text)]">{blankSize}px</span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-[var(--muted)]">composerHeight</span>
              <span className="font-mono tabular-nums text-[var(--text)]">{composerHeight}px</span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-[var(--muted)]">keyboardHeight</span>
              <span className="font-mono tabular-nums text-[var(--text)]">{keyboardHeight}px</span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-[var(--muted)]">distanceFromEnd</span>
              <span className="font-mono tabular-nums text-[var(--text)]">{distanceFromEnd}px</span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-[var(--muted)]">Animačný pool</span>
              <span className="font-mono tabular-nums text-[var(--accent)]">
                {poolStats.active} / {poolStats.maxConcurrent}
              </span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-[var(--muted)]">Fronta slov</span>
              <span className="font-mono tabular-nums text-[var(--text)]">{poolStats.queued}</span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-[var(--muted)]">Videné správy</span>
              <span className="font-mono tabular-nums text-[var(--text)]">{seenMessageIds.size}</span>
            </div>
          </div>
        </div>

        <div className="space-y-2.5 pt-2 border-t border-[var(--border)]">
          <h3 className="text-[13px] font-semibold text-[var(--text)]">Náhľad výšky klávesnice</h3>
          <div className="grid grid-cols-3 gap-1.5">
            {[0, 200, 280].map(val => (
              <button
                key={val}
                type="button"
                onClick={() => setSimulatedKeyboard(val)}
                className={`h-8 rounded-[999px] border font-mono text-[12px] transition-colors ${
                  simulatedKeyboard === val
                    ? 'border-[var(--accent)]/50 bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--bg-outer)] text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                {val === 0 ? '0px' : `${val}px`}
              </button>
            ))}
          </div>
          <p className="text-[12px] text-[var(--muted)] leading-relaxed">
            Zvyšuje <code className="font-mono text-[var(--text)]">keyboardHeight</code>, skracuje <code className="font-mono text-[var(--text)]">blankSize</code> a posúva plávajúci composer nad klávesnicu.
          </p>
        </div>

        <div className="space-y-2 pt-2 border-t border-[var(--border)]">
          <h3 className="text-[13px] font-semibold text-[var(--text)]">Rýchle ukážky</h3>
          <button
            type="button"
            onClick={() => addTextAttachment(SAMPLE_PASTE_BRIEF)}
            className="w-full h-9 px-3 rounded-[999px] border border-[var(--border)] bg-[var(--bg-outer)] hover:bg-[var(--surface-elevated)] text-[12px] font-medium text-[var(--text)] flex items-center justify-center gap-2 transition-colors"
          >
            <FileText className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
            Vložiť ukážkový Paste (.txt)
          </button>
          <button
            type="button"
            onClick={() => sendMessage(QUICK_PROMPTS[1])}
            disabled={streaming}
            className="w-full h-9 px-3 rounded-[999px] bg-[var(--accent)] hover:brightness-110 disabled:bg-[var(--surface-elevated)] disabled:text-[var(--dim)] text-[var(--accent-ink)] text-[12px] font-semibold transition"
          >
            Odoslať ukážkovú správu
          </button>
        </div>
      </aside>

      {/* Shared production mobile bottom sheet */}
      <MobileBottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Rýchle scenáre a gestá"
      >
        <div className="space-y-2">
          {QUICK_PROMPTS.map(prompt => (
            <button
              key={prompt}
              type="button"
              onClick={() => sendMessage(prompt)}
              className="w-full min-h-[44px] text-left px-3.5 py-2.5 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] text-[13px] text-[var(--text)] transition-colors"
            >
              {prompt}
            </button>
          ))}
        </div>
      </MobileBottomSheet>
    </div>
  );
}

export function V0LiveChatDemo() {
  const [activeChat, setActiveChat] = useState<'new' | 'existing'>('new');
  const ownerScope = persistenceScope().databaseName ?? '';
  const isolationScope = ownerScope || 'locked';

  return (
    <ChatProvider
      accountScope={isolationScope}
      projectId={`v0pack:${activeChat}`}
      initialSeenMessageIds={activeChat === 'existing' ? EXISTING_HISTORY.map(item => item.id) : []}
    >
      <ChatSurface
        chatKey={`${isolationScope}:v0pack:${activeChat}`}
        ownerScope={ownerScope}
        activeChat={activeChat}
        initialMessages={activeChat === 'existing' ? EXISTING_HISTORY : []}
        onSwitchChat={setActiveChat}
      />
    </ChatProvider>
  );
}
