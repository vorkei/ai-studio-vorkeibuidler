export {
  ChatProvider,
  ComposerHeightProvider,
  KeyboardStateProvider,
  MessageListProvider,
  NewMessageAnimationProvider,
  useComposerHeight,
  useKeyboardState,
  useMessageList,
  useNewMessageAnimation,
  type ChatProviderProps,
} from './ChatProvider';

export {
  useFirstMessageAnimation,
  useInitialScrollToEnd,
  useKeyboardAwareMessageList,
  useMessageBlankSize,
  useScrollWhenComposerSizeUpdates,
  type FirstMessageAnimationOptions,
  type KeyboardScrollMode,
  type MessageBlankSizeOptions,
} from './hooks';
export {
  useKeyboardViewport,
  type KeyboardViewportState,
} from './useKeyboardViewport';
export {
  useComposerSwipeGestures,
  type ComposerSwipeGestureOptions,
} from './useComposerSwipeGestures';

export {
  ActivityTimeline,
  buildTimelineSummary,
  formatStepCountSk,
  type ActivityTimelineProps,
} from './ActivityTimeline';
export { MessagesList, type MessagesListProps } from './MessagesList';
export { ChatComposer, type ChatComposerProps, type ComposerPrefill } from './ChatComposer';
export {
  PASTE_TEXT_CHAR_THRESHOLD,
  PASTE_TEXT_LINE_THRESHOLD,
  createFileAttachment,
  createTextAttachment,
  formatBytes,
  formatPromptWithAttachments,
  revokeAttachmentUrl,
  shouldConvertTextToFile,
  type AttachmentKind,
  type ComposerAttachment,
} from './attachments';
export {
  BACKLOG_THRESHOLD,
  BASE_FADE_DURATION_MS,
  DEFAULT_MAX_CONCURRENT,
  MIN_FADE_DURATION_MS,
  NORMAL_BATCH_SIZE,
  STAGGER_INTERVAL_MS,
  createAnimationPool,
  globalStreamAnimationPool,
  type AnimationPool,
  type AnimationPoolItem,
  type AnimationPoolStats,
} from './animationPool';
export {
  DisableFadeProvider,
  clearSeenRegistryForAccount,
  useDisableFade,
  type DisableFadeProviderProps,
} from './DisableFadeProvider';
export {
  BlockFadeIn,
  StreamingMarkdown,
  TextFadeInStaggeredIfStreaming,
  type BlockFadeInProps,
  type StreamingMarkdownProps,
  type TextFadeInStaggeredProps,
} from './StreamFadeText';
