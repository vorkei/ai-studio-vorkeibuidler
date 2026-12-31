/**
 * Kontrola náhľadu: otvorí dokument v skrytom izolovanom iframe a naprieč
 * viacerými šírkami zmeria, či zobrazuje obsah, či nepreteká do strany a či
 * nie sú nadpisy alebo ovládacie prvky zakryté či odrezané.
 * Beží lokálne bez servera a bez AI.
 */

import { insertFirst, isExtensionFault, PREVIEW_SANDBOX } from './previewDocument';
import { injectPreviewStorage } from './previewStorage';

export const PREVIEW_CHECK_WIDTHS = [360, 375, 390, 400, 412, 430, 480, 768, 1280] as const;

const KINDS = ['empty', 'overflow', 'covered', 'unreachable', 'crash'] as const;
const COVERS = ['header', 'nav', 'footer', 'button', 'dialog', 'other'] as const;
type Kind = (typeof KINDS)[number];
type Cover = (typeof COVERS)[number];

export interface ProbeFinding {
  kind: Kind;
  label: string;
  by?: Cover;
}

export interface PreviewIssue extends Omit<ProbeFinding, 'kind'> {
  /** `frozen` never comes from the app itself: it is what VORKEI says when the app stops answering. */
  kind: Kind | 'frozen';
  widths: number[];
}

export interface PreviewCheckResult {
  status: 'ok' | 'issues' | 'not-tested';
  reason?: 'network' | 'timeout' | 'cancelled' | 'invalid-report';
  issues: PreviewIssue[];
}

export interface PreviewCheckOptions {
  widths?: readonly number[];
  signal?: AbortSignal;
  timeoutMs?: number;
  settleMs?: number;
}

const MAX_FINDINGS = 50;
const MAX_LABEL = 60;
const MAX_CRASH_LABEL = 200;
const HEIGHT = 844;

function probe(token: string, fromExtension: typeof isExtensionFault) {
  const root = document.documentElement;
  const all = <T extends Element = HTMLElement>(selector: string) =>
    Array.from(document.querySelectorAll<T>(selector));
  let networkFailed = false;
  const ignore = () => {
    /* keep focus inside the main workspace */
  };
  HTMLElement.prototype.focus = ignore;
  SVGElement.prototype.focus = ignore;
  window.focus = ignore;

  const modal = document.createElement('style');
  modal.textContent =
    ':where(dialog[data-check-modal]){position:fixed;inset-block:0;z-index:2147483647;max-width:calc(100% - 2em);max-height:calc(100% - 2em)}';
  document.head.prepend(modal);
  HTMLDialogElement.prototype.show = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('data-check-modal', '');
    this.setAttribute('open', '');
  };

  const crashes = new Set<string>();
  const remember = (message: unknown) => {
    const text = String(message || 'neznáma chyba').slice(0, 300);
    // The browser reports this one when the frame changes its width; the app did nothing wrong.
    if (crashes.size < 5 && !text.startsWith('ResizeObserver loop')) crashes.add(text);
  };
  addEventListener(
    'error',
    event => {
      if (event.target instanceof HTMLScriptElement) networkFailed = true;
      else if (event instanceof ErrorEvent && !fromExtension(event.error, event.filename)) remember(event.message);
    },
    true,
  );
  addEventListener('unhandledrejection', event => {
    if (!fromExtension(event.reason)) remember(event.reason?.message ?? event.reason);
  });

  const visible = (element: Element) => {
    const box = element.getBoundingClientRect();
    if (box.width < 4 || box.height < 4) return false;
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) < 0.05) {
        return false;
      }
      const own = node.getBoundingClientRect();
      if (own.width <= 1 && own.height <= 1 && style.overflow !== 'visible') return false;
    }
    return true;
  };

  const textNodes = (element: Element) => {
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (node.data.trim() && !node.parentElement?.closest('script,style,noscript,template')) {
        nodes.push(node);
      }
    }
    return nodes;
  };

  const hasContent = () =>
    !!document.body &&
    (all('img,svg,canvas,video,input,button').some(visible) ||
      textNodes(document.body).some(node => visible(node.parentElement!)));

  const labelOf = (element: HTMLElement) =>
    (
      element.innerText ||
      element.getAttribute('aria-label') ||
      element.getAttribute('placeholder') ||
      element.getAttribute('title') ||
      ''
    ).slice(0, 200);

  const coverOf = (element: Element) =>
    element.closest('dialog,[role=dialog],[role=alertdialog]')
      ? 'dialog'
      : element.closest('nav')
        ? 'nav'
        : element.closest('header')
          ? 'header'
          : element.closest('footer')
            ? 'footer'
            : element.closest('button')
              ? 'button'
              : 'other';

  const pointsOf = (element: Element, heading: boolean) => {
    if (!heading) {
      const box =
        Array.from(element.getClientRects()).sort((a, b) => b.width * b.height - a.width * a.height)[0] ??
        element.getBoundingClientRect();
      return [
        [0.5, 0.5],
        [0.2, 0.5],
        [0.8, 0.5],
        [0.5, 0.2],
        [0.5, 0.8],
      ].map(([x, y]) => [box.left + box.width * x, box.top + box.height * y]);
    }
    return textNodes(element)
      .flatMap(node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return Array.from(range.getClientRects(), rect => {
          let { left, right, top, bottom } = rect;
          for (let parent = node.parentElement; parent && element.contains(parent); parent = parent.parentElement) {
            if (getComputedStyle(parent).overflow === 'visible') continue;
            const box = parent.getBoundingClientRect();
            left = Math.max(left, box.left);
            right = Math.min(right, box.right);
            top = Math.max(top, box.top);
            bottom = Math.min(bottom, box.bottom);
          }
          return { left, top, width: right - left, height: bottom - top };
        });
      })
      .filter(r => r.width > 3 && r.height > 3)
      .slice(0, 6)
      .flatMap(r => [0.1, 0.5, 0.9].flatMap(x => [0.25, 0.75].map(y => [r.left + r.width * x, r.top + r.height * y])));
  };

  const belongs = (element: Element, hit: Element) =>
    element.contains(hit) || hit.closest('label')?.control === element;

  const measure = () => {
    const found: Array<{ kind: string; label: string; by?: string }> = Array.from(crashes, label => ({
      kind: 'crash',
      label,
    }));
    if (!hasContent()) return [...found, { kind: 'empty', label: '' }];
    if (root.scrollWidth > root.clientWidth + 1) found.push({ kind: 'overflow', label: '' });

    const dialog = all('dialog[open],[role=dialog],[role=alertdialog]').filter(visible).at(-1);
    const elements = all(
      'h1,h2,h3,button,a[href],input:not([type=hidden]),select,textarea,[role=tab],[role=button]',
    )
      .filter(
        e =>
          (!dialog || dialog.contains(e)) &&
          !e.closest('[aria-hidden=true],[inert]') &&
          visible(e) &&
          getComputedStyle(e).pointerEvents !== 'none',
      )
      .slice(0, 150);

    for (const element of elements) {
      const heading = /^H[1-3]$/.test(element.tagName);
      element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const points = pointsOf(element, heading);
      const outside = points.filter(([x, y]) => x < 0 || y < 0 || x >= innerWidth || y >= innerHeight);
      const misses: Element[] = [];
      for (const [x, y] of points) {
        const hit = document.elementFromPoint(x, y);
        if (hit && !belongs(element, hit)) misses.push(hit);
      }
      if (outside.length > points.length / 2) {
        if (root.scrollWidth <= root.clientWidth + 1) found.push({ kind: 'unreachable', label: labelOf(element) });
      } else if (misses.length >= (heading ? 1 : 2)) {
        const box = element.getBoundingClientRect();
        const clipped = misses.every(hit => {
          const other = hit.getBoundingClientRect();
          return hit.contains(element.parentElement) || other.right <= box.left || other.left >= box.right;
        });
        found.push(
          clipped
            ? { kind: 'unreachable', label: labelOf(element) }
            : { kind: 'covered', label: labelOf(element), by: coverOf(misses[0]) },
        );
      }
      if (found.length >= 50) break;
    }

    for (const element of all('*')) {
      if (element.scrollLeft || element.scrollTop) {
        element.scrollLeft = 0;
        element.scrollTop = 0;
      }
    }
    scrollTo({ top: 0, left: 0, behavior: 'instant' });
    return found;
  };

  addEventListener('message', event => {
    const data = event.data;
    if (event.source !== parent || data?.previewCheck !== token) return;
    if (data.ask === 'ready') {
      parent.postMessage({ previewCheck: token, id: data.id, ready: hasContent(), networkFailed }, '*');
      return;
    }
    // Wait two animation frames so resized layout finishes settling on slower devices.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        parent.postMessage({ previewCheck: token, id: data.id, findings: measure() }, '*');
      });
    });
  });
}

/** Validates report payload from the untrusted preview document strictly. */
export function parseProbeReport(value: unknown): ProbeFinding[] | null {
  if (!Array.isArray(value) || value.length > MAX_FINDINGS) return null;
  const findings: ProbeFinding[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== 'object' || item === null) return null;
    const { kind, label, by } = item as Record<string, unknown>;
    if (!KINDS.includes(kind as Kind) || typeof label !== 'string') return null;
    const finding: ProbeFinding = {
      kind: kind as Kind,
      label: label
        .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
        .trim()
        .slice(0, kind === 'crash' ? MAX_CRASH_LABEL : MAX_LABEL),
    };
    if (finding.kind === 'covered') {
      finding.by = COVERS.includes(by as Cover) ? (by as Cover) : 'other';
    }
    findings.push(finding);
  }
  return findings;
}

const COVER_TEXT: Record<Cover, string> = {
  header: 'hlavička',
  nav: 'menu',
  footer: 'pätička',
  button: 'tlačidlo',
  dialog: 'okno',
  other: 'iný prvok',
};

/** One concise Slovak sentence describing a detected layout issue. */
export function describeIssue(issue: PreviewIssue): string {
  if (issue.kind === 'empty') return 'Appka sa otvorila, ale nič neukázala.';
  if (issue.kind === 'frozen') return 'Appka po otvorení prestala odpovedať.';
  if (issue.kind === 'crash') return `V kóde appky nastala chyba: ${issue.label}`;
  const phone = issue.widths.some(w => w < 600);
  const tablet = issue.widths.some(w => w >= 600 && w < 1024);
  const desktop = issue.widths.some(w => w >= 1024);
  const places = [phone && 'telefóne', tablet && 'tablete', desktop && 'počítači'].filter(Boolean);
  const where = places.length === 3 ? 'Na každej obrazovke' : 'Na ' + places.join(' a ');
  if (issue.kind === 'overflow') return `${where} je stránka širšia než displej.`;
  if (issue.kind === 'unreachable') {
    return `${where} sa nedá dostať k ${issue.label ? `„${issue.label}“` : 'prvku bez názvu'}.`;
  }
  return `${where} ${COVER_TEXT[issue.by ?? 'other']} zakrýva ${issue.label ? `„${issue.label}“` : 'prvok bez názvu'}.`;
}

/**
 * Generates an AI repair prompt intentionally excluding raw element labels
 * so text inside generated apps cannot inject instructions into the prompt.
 * Only the message of a crash is quoted, because without it nobody can find the fault.
 */
export function repairPrompt(issues: readonly PreviewIssue[]): string {
  const problems = new Map<string, number[]>();
  for (const issue of issues) {
    const text =
      issue.kind === 'empty'
        ? 'appka po otvorení neukáže žiadny obsah'
        : issue.kind === 'frozen'
          ? 'appka po otvorení prestane odpovedať, pravdepodobne pre nekonečný cyklus'
          : issue.kind === 'crash'
            ? `chyba v kóde, hlásenie prehliadača: ${JSON.stringify(issue.label)}`
            : issue.kind === 'overflow'
              ? 'stránka je širšia než displej a posúva sa do strany'
              : issue.kind === 'unreachable'
                ? 'nadpis alebo ovládací prvok je odrezaný a nedá sa k nemu dostať'
                : `${COVER_TEXT[issue.by ?? 'other']} zakrýva nadpis alebo ovládací prvok`;
    problems.set(text, [...(problems.get(text) ?? []), ...(issue.kind === 'crash' ? [] : issue.widths)]);
  }
  const lines = [...problems].map(([text, widths]) => {
    if (widths.length === 0) return `- ${text}`;
    const low = Math.min(...widths);
    const high = Math.max(...widths);
    return `- ${text} (šírka ${low === high ? low : `${low} až ${high}`} px)`;
  });
  return `Oprav tieto chyby, ktoré našla automatická kontrola:\n${lines.join('\n')}\nFunkcie, texty a uložené dáta nemeň.`;
}

function withProbe(html: string, token: string): string {
  const script = `<script>(${probe.toString()})(${JSON.stringify(token)},${isExtensionFault.toString()})</script>`;
  return injectPreviewStorage(insertFirst(html, script));
}

class Stop extends Error {
  constructor(readonly reason: NonNullable<PreviewCheckResult['reason']>) {
    super(reason);
  }
}

/**
 * A busy browser can stop drawing for a while, and then even a good app misses the deadline.
 * Only an app that misses it twice counts as stuck, because the repair that follows costs money.
 */
export async function checkPreview(html: string, options: PreviewCheckOptions = {}): Promise<PreviewCheckResult> {
  const first = await runCheck(html, options);
  return first.reason === 'timeout' ? runCheck(html, options) : first;
}

async function runCheck(html: string, options: PreviewCheckOptions): Promise<PreviewCheckResult> {
  const { widths = PREVIEW_CHECK_WIDTHS, signal, timeoutMs = 15_000, settleMs = 4_000 } = options;
  const token = crypto.randomUUID();
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', PREVIEW_SANDBOX);
  frame.dataset.previewCheck = '';
  frame.tabIndex = -1;
  frame.title = 'Kontrola náhľadu';
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = `position:fixed;top:0;left:0;width:${widths[0]}px;height:${HEIGHT}px;border:0;opacity:0;pointer-events:none;z-index:-1`;

  const focused = document.activeElement as HTMLElement | null;
  const keepFocus = () => {
    if (document.activeElement !== frame) return;
    frame.blur();
    window.focus();
    focused?.focus({ preventScroll: true });
  };

  let stop!: (error: Stop) => void;
  const stopped = new Promise<never>((_, reject) => {
    stop = reject;
  });
  stopped.catch(() => {
    /* handled below */
  });

  const cancel = () => stop(new Stop('cancelled'));
  const timer = setTimeout(() => stop(new Stop('timeout')), timeoutMs);
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  window.addEventListener('blur', keepFocus);

  const pendingTimers = new Set<ReturnType<typeof setTimeout>>();
  const wait = (ms: number) =>
    Promise.race([
      new Promise<void>(resolve => {
        const id = setTimeout(() => {
          pendingTimers.delete(id);
          resolve();
        }, ms);
        pendingTimers.add(id);
      }),
      stopped,
    ]);

  let sequence = 0;
  const ask = (question: 'ready' | 'measure') => {
    const id = ++sequence;
    let listener!: (event: MessageEvent) => void;
    const answer = new Promise<Record<string, unknown>>(resolve => {
      listener = event => {
        if (
          event.source === frame.contentWindow &&
          event.data?.previewCheck === token &&
          event.data.id === id
        ) {
          resolve(event.data as Record<string, unknown>);
        }
      };
      window.addEventListener('message', listener);
      frame.contentWindow?.postMessage({ previewCheck: token, id, ask: question }, '*');
    });
    return Promise.race([answer, stopped]).finally(() => window.removeEventListener('message', listener));
  };

  let onLoad: (() => void) | null = null;
  try {
    const loaded = new Promise<void>(resolve => {
      onLoad = () => resolve();
      frame.addEventListener('load', onLoad, { once: true });
    });
    frame.srcdoc = withProbe(html, token);
    document.body.append(frame);
    await Promise.race([loaded, stopped]);
    keepFocus();

    for (const start = performance.now(); ;) {
      const state = await ask('ready');
      if (state.ready === true) break;
      if (state.networkFailed === true) throw new Stop('network');
      if (performance.now() - start > settleMs) break;
      await wait(100);
    }

    const issues = new Map<string, PreviewIssue>();
    for (const width of widths) {
      frame.style.width = `${width}px`;
      const findings = parseProbeReport((await ask('measure')).findings);
      keepFocus();
      if (!findings) throw new Stop('invalid-report');
      for (const finding of findings) {
        const key = JSON.stringify([finding.kind, finding.label, finding.by]);
        const issue = issues.get(key) ?? { ...finding, widths: [] };
        if (!issue.widths.includes(width)) issue.widths.push(width);
        issues.set(key, issue);
      }
    }
    return { status: issues.size ? 'issues' : 'ok', issues: [...issues.values()] };
  } catch (error) {
    if (error instanceof Stop) return { status: 'not-tested', reason: error.reason, issues: [] };
    throw error;
  } finally {
    clearTimeout(timer);
    for (const id of pendingTimers) clearTimeout(id);
    pendingTimers.clear();
    if (onLoad) frame.removeEventListener('load', onLoad);
    signal?.removeEventListener('abort', cancel);
    keepFocus();
    window.removeEventListener('blur', keepFocus);
    frame.remove();
    if (focused?.isConnected && document.activeElement === document.body) {
      focused.focus({ preventScroll: true });
    }
  }
}
