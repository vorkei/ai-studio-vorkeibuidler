import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  globalStreamAnimationPool,
  type AnimationPool,
} from './animationPool';
import { useDisableFade } from './DisableFadeProvider';

interface WordSegment {
  key: string;
  text: string;
  animate: boolean;
}

const AnimatedWord = memo(function AnimatedWord({
  id,
  text,
  pool,
  onSettled,
}: {
  id: string;
  text: string;
  pool: AnimationPool;
  onSettled: (id: string) => void;
}) {
  const [phase, setPhase] = useState<'queued' | 'fading' | 'done'>('queued');
  const [durationMs, setDurationMs] = useState(500);

  useEffect(() => {
    const cancel = pool.enqueue({
      id,
      onStart: dur => {
        if (dur <= 0) {
          setPhase('done');
          onSettled(id);
          return;
        }
        setDurationMs(dur);
        setPhase('fading');
      },
      onComplete: () => {
        setPhase('done');
        onSettled(id);
      },
    });
    return () => {
      cancel();
    };
  }, [id, pool, onSettled]);

  // Once evicted/completed, return a plain text node (zero wrapper <span> overhead).
  if (phase === 'done') {
    return <>{text}</>;
  }

  return (
    <span
      style={{
        opacity: phase === 'fading' ? 1 : 0,
        transition: `opacity ${durationMs}ms ease-out`,
      }}
    >
      {text}
    </span>
  );
});

export interface TextFadeInStaggeredProps {
  text: string;
  messageId: string;
  blockKey: string;
  isStreaming: boolean;
  pool?: AnimationPool;
}

/**
 * Splits only newly streamed text into words and animates opacity (0 -> 1)
 * through the external animation pool. After completion each span is evicted
 * and rendered as a plain text node to keep long answers lightweight.
 */
export const TextFadeInStaggeredIfStreaming = memo(function TextFadeInStaggeredIfStreaming({
  text,
  messageId,
  blockKey,
  isStreaming,
  pool = globalStreamAnimationPool,
}: TextFadeInStaggeredProps) {
  const { hasSeen, shouldAnimate, markSeen } = useDisableFade();
  const seenKey = `${messageId}:${blockKey}`;
  const allowFade = !hasSeen(messageId) && shouldAnimate(seenKey, isStreaming);

  // Track already-settled prefix length so previously rendered words never re-split or re-fade.
  const settledTokensRef = useRef<Set<string>>(new Set());
  const wasStreamingRef = useRef<boolean>(allowFade);

  useEffect(() => {
    if (wasStreamingRef.current && !isStreaming) {
      markSeen(seenKey);
    }
    wasStreamingRef.current = isStreaming;
  }, [isStreaming, markSeen, seenKey]);

  const handleSettled = useMemo(
    () => (id: string) => {
      settledTokensRef.current.add(id);
    },
    [],
  );

  // Fast path: non-streaming, already seen, or prefers-reduced-motion.
  if (!allowFade || !text) {
    return <>{text}</>;
  }

  const rawParts = text.split(/(\s+)/);
  const segments: WordSegment[] = [];
  let charOffset = 0;

  for (let i = 0; i < rawParts.length; i++) {
    const part = rawParts[i];
    if (!part) continue;
    const isSpace = /^\s+$/.test(part);
    const id = `${seenKey}:${charOffset}:${part.length}`;
    charOffset += part.length;
    segments.push({
      key: id,
      text: part,
      animate: !isSpace && !settledTokensRef.current.has(id),
    });
  }

  return (
    <>
      {segments.map(seg =>
        seg.animate ? (
          <AnimatedWord key={seg.key} id={seg.key} text={seg.text} pool={pool} onSettled={handleSettled} />
        ) : (
          seg.text
        ),
      )}
    </>
  );
});

export interface BlockFadeInProps {
  messageId: string;
  blockKey: string;
  isStreaming: boolean;
  children: ReactNode;
  className?: string;
}

/**
 * Pure opacity fade-in (0 -> 1) for atomic Markdown blocks such as code blocks
 * or horizontal rules. Never dims already-seen blocks on revisit.
 */
export const BlockFadeIn = memo(function BlockFadeIn({
  messageId,
  blockKey,
  isStreaming,
  children,
  className = '',
}: BlockFadeInProps) {
  const { hasSeen, shouldAnimate, markSeen } = useDisableFade();
  const seenKey = `${messageId}:blk:${blockKey}`;
  const allowFade = !hasSeen(messageId) && shouldAnimate(seenKey, isStreaming);
  const [visible, setVisible] = useState(!allowFade);

  useEffect(() => {
    if (!allowFade) {
      setVisible(true);
      return;
    }
    const rafId = requestAnimationFrame(() => {
      setVisible(true);
    });
    const doneTimer = window.setTimeout(() => {
      markSeen(seenKey);
    }, 320);
    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(doneTimer);
    };
  }, [allowFade, markSeen, seenKey]);

  return (
    <div
      className={className}
      style={
        allowFade
          ? {
              opacity: visible ? 1 : 0,
              transition: 'opacity 300ms ease-out',
            }
          : undefined
      }
    >
      {children}
    </div>
  );
});

/* ==========================================================================
   Safe Lightweight Streaming Markdown Renderer
   Supports paragraphs, lists, links (validated protocols only), inline code,
   bold/italic, and fenced code blocks without breaking syntax or using raw HTML.
   ========================================================================== */

type MarkdownBlock =
  | { type: 'code'; lang: string; content: string; key: string }
  | { type: 'ul'; items: string[]; key: string }
  | { type: 'ol'; items: string[]; key: string }
  | { type: 'p'; text: string; key: string };

function parseMarkdownBlocks(source: string): MarkdownBlock[] {
  const lines = source.split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block (also handles unclosed fence gracefully while streaming).
    const fenceMatch = /^```([a-zA-Z0-9_-]*)\s*$/.exec(line.trimEnd());
    if (fenceMatch) {
      const start = i;
      const lang = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip closing fence if arrived
      blocks.push({
        type: 'code',
        lang,
        content: codeLines.join('\n'),
        key: `code-${start}`,
      });
      continue;
    }

    // Blank line separator.
    if (!line.trim()) {
      i++;
      continue;
    }

    // Unordered list block.
    if (/^[-*]\s+/.test(line)) {
      const start = i;
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^[-*]\s+/, ''));
        i++;
      }
      blocks.push({ type: 'ul', items, key: `ul-${start}` });
      continue;
    }

    // Ordered list block.
    if (/^\d+\.\s+/.test(line)) {
      const start = i;
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\d+\.\s+/, ''));
        i++;
      }
      blocks.push({ type: 'ol', items, key: `ol-${start}` });
      continue;
    }

    // Paragraph block.
    const start = i;
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].startsWith('```') &&
      !/^[-*]\s+/.test(lines[i]) &&
      !/^\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({ type: 'p', text: paraLines.join('\n'), key: `p-${start}` });
  }

  return blocks;
}

function isSafeHref(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

function renderInlineMarkdown(
  text: string,
  messageId: string,
  blockKey: string,
  isStreaming: boolean,
  pool?: AnimationPool,
): ReactNode[] {
  // Match inline code, links, bold, or plain text spans.
  const tokenRegex = /(`[^`]+`|\[[^\]]+\]\([^)\s]+\)|\*\*[^*]+\*\*)/g;
  const parts = text.split(tokenRegex);
  return parts.map((part, idx) => {
    if (!part) return null;
    const key = `${blockKey}-in-${idx}`;

    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code
          key={key}
          className="px-1.5 py-0.5 rounded-[6px] bg-[var(--surface-elevated)] border border-[var(--border)] text-[var(--accent)] font-mono text-[12px]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    const linkMatch = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (linkMatch) {
      const [, label, href] = linkMatch;
      if (isSafeHref(href)) {
        return (
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--accent)] underline decoration-[var(--accent)]/40 hover:decoration-[var(--accent)]"
          >
            {label}
          </a>
        );
      }
      return <span key={key}>{label}</span>;
    }

    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      return (
        <strong key={key} className="font-semibold text-[var(--text)]">
          <TextFadeInStaggeredIfStreaming
            text={part.slice(2, -2)}
            messageId={messageId}
            blockKey={key}
            isStreaming={isStreaming}
            pool={pool}
          />
        </strong>
      );
    }

    return (
      <TextFadeInStaggeredIfStreaming
        key={key}
        text={part}
        messageId={messageId}
        blockKey={key}
        isStreaming={isStreaming}
        pool={pool}
      />
    );
  });
}

export interface StreamingMarkdownProps {
  text: string;
  messageId: string;
  isStreaming: boolean;
  pool?: AnimationPool;
}

export const StreamingMarkdown = memo(function StreamingMarkdown({
  text,
  messageId,
  isStreaming,
  pool,
}: StreamingMarkdownProps) {
  const blocks = useMemo(() => parseMarkdownBlocks(text), [text]);

  if (blocks.length === 0) return null;

  return (
    <div className="space-y-2 break-words">
      {blocks.map(block => {
        if (block.type === 'code') {
          return (
            <BlockFadeIn
              key={block.key}
              messageId={messageId}
              blockKey={block.key}
              isStreaming={isStreaming}
              className="vk-terminal overflow-hidden"
            >
              {block.lang && (
                <div className="px-3 py-1.5 border-b border-[var(--border)] text-[10.5px] font-mono text-[var(--muted)] uppercase tracking-wider">
                  {block.lang}
                </div>
              )}
              <pre className="p-3 overflow-x-auto text-[12px] font-mono text-[var(--text)] leading-relaxed">
                <code>{block.content}</code>
              </pre>
            </BlockFadeIn>
          );
        }

        if (block.type === 'ul') {
          return (
            <ul key={block.key} className="list-disc pl-5 space-y-1">
              {block.items.map((item, idx) => (
                <li key={`${block.key}-${idx}`}>
                  {renderInlineMarkdown(item, messageId, `${block.key}-${idx}`, isStreaming, pool)}
                </li>
              ))}
            </ul>
          );
        }

        if (block.type === 'ol') {
          return (
            <ol key={block.key} className="list-decimal pl-5 space-y-1">
              {block.items.map((item, idx) => (
                <li key={`${block.key}-${idx}`}>
                  {renderInlineMarkdown(item, messageId, `${block.key}-${idx}`, isStreaming, pool)}
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={block.key} className="whitespace-pre-wrap">
            {renderInlineMarkdown(block.text, messageId, block.key, isStreaming, pool)}
          </p>
        );
      })}
    </div>
  );
});
