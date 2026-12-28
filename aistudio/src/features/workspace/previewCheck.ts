/* Kontrola náhľadu: appku otvorí v skrytom izolovanom okne prehliadača používateľa a pri viacerých šírkach zmeria,
   či niečo ukáže, či sa zmestí a či nadpisy a ovládacie prvky nie sú zakryté. Beží bez servera a bez AI.
   Výsledok je pomôcka, nie bezpečnostná kontrola: appka beží v tom istom okne ako sonda a mohla by ho sfalšovať. */

export const PREVIEW_CHECK_WIDTHS = [360, 375, 390, 400, 412, 430, 480, 768, 1280] as const;

const KINDS = ['empty', 'overflow', 'covered', 'unreachable'] as const;
const COVERS = ['header', 'nav', 'footer', 'button', 'dialog', 'other'] as const;
type Kind = (typeof KINDS)[number];
type Cover = (typeof COVERS)[number];
export interface ProbeFinding { kind: Kind; label: string; by?: Cover }
export interface PreviewIssue extends ProbeFinding { widths: number[] }
export interface PreviewCheckResult {
  status: 'ok' | 'issues' | 'not-tested';
  reason?: 'network' | 'timeout' | 'cancelled' | 'invalid-report';
  issues: PreviewIssue[];
}
export interface PreviewCheckOptions {
  widths?: readonly number[];
  signal?: AbortSignal;
  /** Limit celej kontroly. */
  timeoutMs?: number;
  /** Koľko najviac čakať, kým appka niečo ukáže. */
  settleMs?: number;
}

const MAX_FINDINGS = 50;
const MAX_LABEL = 60;
const HEIGHT = 844;

/** Sonda beží vo vnútri appky. Je sebestačná, do dokumentu sa vkladá ako text. */
function probe(token: string) {
  const root = document.documentElement;
  const all = <T extends Element = HTMLElement>(selector: string) => Array.from(document.querySelectorAll<T>(selector));
  let networkFailed = false;
  // Kontrola beží počas písania: skrytá appka si nesmie vziať kurzor. Platí iba v tejto kópii.
  const ignore = () => { /* zámerne nič */ };
  HTMLElement.prototype.focus = ignore;
  SVGElement.prototype.focus = ignore;
  window.focus = ignore;
  // Natívny showModal berie kurzor vždy. Náhrada dialóg otvorí a nechá ho navrchu; :where ustúpi štýlom appky.
  const modal = document.createElement('style');
  modal.textContent = ':where(dialog[data-check-modal]){position:fixed;inset-block:0;z-index:2147483647;max-width:calc(100% - 2em);max-height:calc(100% - 2em)}';
  document.head.prepend(modal);
  HTMLDialogElement.prototype.show = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('data-check-modal', ''); this.setAttribute('open', ''); };
  addEventListener('error', event => { if (event.target instanceof HTMLScriptElement) networkFailed = true; }, true);

  const visible = (element: Element) => {
    const box = element.getBoundingClientRect();
    if (box.width < 4 || box.height < 4) return false;
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) < 0.05) return false;
      const own = node.getBoundingClientRect();
      if (own.width <= 1 && own.height <= 1 && style.overflow !== 'visible') return false; // text iba pre čítačky
    }
    return true;
  };
  const textNodes = (element: Element) => {
    const nodes: Text[] = [], walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (node.data.trim() && !node.parentElement?.closest('script,style,noscript,template')) nodes.push(node);
    }
    return nodes;
  };
  const hasContent = () => !!document.body && (all('img,svg,canvas,video,input,button').some(visible) || textNodes(document.body).some(node => visible(node.parentElement!)));
  const labelOf = (element: HTMLElement) =>
    (element.innerText || element.getAttribute('aria-label') || element.getAttribute('placeholder') || element.getAttribute('title') || '').slice(0, 200);
  const coverOf = (element: Element) =>
    element.closest('dialog,[role=dialog],[role=alertdialog]') ? 'dialog' : element.closest('nav') ? 'nav' : element.closest('header') ? 'header'
      : element.closest('footer') ? 'footer' : element.closest('button') ? 'button' : 'other';
  /** Body, na ktorých má byť prvok vidieť. Nadpis sa meria podľa riadkov textu, jeho prázdne miesto môže patriť inému prvku. */
  const pointsOf = (element: Element, heading: boolean) => {
    if (!heading) {
      // Odkaz zalomený do viacerých riadkov: stred spoločného obdĺžnika môže byť mimo textu, preto najväčší riadok.
      const box = Array.from(element.getClientRects()).sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? element.getBoundingClientRect();
      return [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8]].map(([x, y]) => [box.left + box.width * x, box.top + box.height * y]);
    }
    return textNodes(element).flatMap(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return Array.from(range.getClientRects(), rect => {
        // Skrátený nadpis s tromi bodkami: meria sa iba časť, ktorú má byť vidieť.
        let { left, right, top, bottom } = rect;
        for (let parent = node.parentElement; parent && element.contains(parent); parent = parent.parentElement) {
          if (getComputedStyle(parent).overflow === 'visible') continue;
          const box = parent.getBoundingClientRect();
          left = Math.max(left, box.left); right = Math.min(right, box.right); top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom);
        }
        return { left, top, width: right - left, height: bottom - top };
      });
    }).filter(r => r.width > 3 && r.height > 3).slice(0, 6)
      .flatMap(r => [0.1, 0.5, 0.9].flatMap(x => [0.25, 0.75].map(y => [r.left + r.width * x, r.top + r.height * y])));
  };
  const belongs = (element: Element, hit: Element) => element.contains(hit) || hit.closest('label')?.control === element;

  const measure = () => {
    if (!hasContent()) return [{ kind: 'empty', label: '' }];
    const found: Array<{ kind: string; label: string; by?: string }> = [];
    if (root.scrollWidth > root.clientWidth + 1) found.push({ kind: 'overflow', label: '' });
    // Pri otvorenom dialógu je zvyšok stránky zakrytý oprávnene.
    const dialog = all('dialog[open],[role=dialog],[role=alertdialog]').filter(visible).at(-1);
    const elements = all('h1,h2,h3,button,a[href],input:not([type=hidden]),select,textarea,[role=tab],[role=button]')
      .filter(e => (!dialog || dialog.contains(e)) && !e.closest('[aria-hidden=true],[inert]') && visible(e) && getComputedStyle(e).pointerEvents !== 'none').slice(0, 150);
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
      // Mimo displeja sa prvok hlási iba vtedy, keď ho neposunie ani stránka: tú už hlási overflow.
      if (outside.length > points.length / 2) {
        if (root.scrollWidth <= root.clientWidth + 1) found.push({ kind: 'unreachable', label: labelOf(element) });
      } else if (misses.length >= (heading ? 1 : 2)) {
        const box = element.getBoundingClientRect();
        // Orezaný rodičom, ktorý sa nedá posunúť: na jeho mieste je iba okolie.
        const clipped = misses.every(hit => { const other = hit.getBoundingClientRect(); return hit.contains(element.parentElement) || other.right <= box.left || other.left >= box.right; });
        found.push(clipped ? { kind: 'unreachable', label: labelOf(element) } : { kind: 'covered', label: labelOf(element), by: coverOf(misses[0]) });
      }
      if (found.length >= 50) break;
    }
    for (const element of all('*')) if (element.scrollLeft || element.scrollTop) { element.scrollLeft = 0; element.scrollTop = 0; }
    scrollTo({ top: 0, left: 0, behavior: 'instant' });
    return found;
  };
  addEventListener('message', event => {
    const data = event.data;
    if (event.source !== parent || data?.previewCheck !== token) return;
    const reply = data.ask === 'ready' ? { ready: hasContent(), networkFailed } : { findings: measure() };
    parent.postMessage({ previewCheck: token, id: data.id, ...reply }, '*');
  });
}

/** Správu posiela cudzia appka: prijme sa iba presný tvar, text sa oreže. */
export function parseProbeReport(value: unknown): ProbeFinding[] | null {
  if (!Array.isArray(value) || value.length > MAX_FINDINGS) return null;
  const findings: ProbeFinding[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== 'object' || item === null) return null;
    const { kind, label, by } = item as Record<string, unknown>;
    if (!KINDS.includes(kind as Kind) || typeof label !== 'string') return null;
    const finding: ProbeFinding = { kind: kind as Kind, label: label.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, MAX_LABEL) };
    if (finding.kind === 'covered') finding.by = COVERS.includes(by as Cover) ? by as Cover : 'other';
    findings.push(finding);
  }
  return findings;
}

const COVER_TEXT: Record<Cover, string> = { header: 'hlavička', nav: 'menu', footer: 'pätička', button: 'tlačidlo', dialog: 'okno', other: 'iný prvok' };

/** Jedna veta pre používateľa. */
export function describeIssue(issue: PreviewIssue): string {
  if (issue.kind === 'empty') return 'Appka sa otvorila, ale nič neukázala.';
  const phone = issue.widths.some(w => w < 600), tablet = issue.widths.some(w => w >= 600 && w < 1024), desktop = issue.widths.some(w => w >= 1024);
  const places = [phone && 'telefóne', tablet && 'tablete', desktop && 'počítači'].filter(Boolean);
  const where = places.length === 3 ? 'Na každej obrazovke' : 'Na ' + places.join(' a ');
  if (issue.kind === 'overflow') return `${where} je stránka širšia než displej.`;
  if (issue.kind === 'unreachable') return `${where} sa nedá dostať k ${issue.label ? `„${issue.label}“` : 'prvku bez názvu'}.`;
  return `${where} ${COVER_TEXT[issue.by ?? 'other']} zakrýva ${issue.label ? `„${issue.label}“` : 'prvok bez názvu'}.`;
}

/** Správa pre AI. Názvy prvkov v nej zámerne nie sú: pochádzajú z appky a nesmú AI dávať pokyny. */
export function repairPrompt(issues: readonly PreviewIssue[]): string {
  const problems = new Map<string, number[]>();
  for (const issue of issues) {
    const text = issue.kind === 'empty' ? 'appka po otvorení neukáže žiadny obsah'
      : issue.kind === 'overflow' ? 'stránka je širšia než displej a posúva sa do strany'
        : issue.kind === 'unreachable' ? 'nadpis alebo ovládací prvok je odrezaný a nedá sa k nemu dostať'
          : `${COVER_TEXT[issue.by ?? 'other']} zakrýva nadpis alebo ovládací prvok`;
    problems.set(text, [...problems.get(text) ?? [], ...issue.widths]);
  }
  const lines = [...problems].map(([text, widths]) => {
    const low = Math.min(...widths), high = Math.max(...widths);
    return `- ${text} (šírka ${low === high ? low : `${low} až ${high}`} px)`;
  });
  return `Oprav zobrazenie úvodnej obrazovky:\n${lines.join('\n')}\nFunkcie, texty a uložené dáta nemeň.`;
}

function withProbe(html: string, token: string): string {
  const script = `<script>(${probe.toString()})(${JSON.stringify(token)})</script>`;
  const head = /<head[^>]*>/i.exec(html);
  return head ? html.slice(0, head.index + head[0].length) + script + html.slice(head.index + head[0].length) : script + html;
}

class Stop extends Error { constructor(readonly reason: NonNullable<PreviewCheckResult['reason']>) { super(reason); } }

/** `html` je ten istý dokument, aký dostáva viditeľný náhľad. Skryté okno po sebe nič nenechá. */
export async function checkPreview(html: string, options: PreviewCheckOptions = {}): Promise<PreviewCheckResult> {
  const { widths = PREVIEW_CHECK_WIDTHS, signal, timeoutMs = 15_000, settleMs = 5_000 } = options;
  const token = crypto.randomUUID();
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.dataset.previewCheck = '';
  frame.tabIndex = -1;
  frame.title = 'Kontrola náhľadu';
  frame.setAttribute('aria-hidden', 'true');
  // V ploche obrazovky, inak by prehliadač vykresľovanie v okne spomalil. Neviditeľné a bez dotyku.
  frame.style.cssText = `position:fixed;top:0;left:0;width:${widths[0]}px;height:${HEIGHT}px;border:0;opacity:0;pointer-events:none;z-index:-1`;
  const focused = document.activeElement as HTMLElement | null;
  const keepFocus = () => {
    if (document.activeElement !== frame) return;
    frame.blur();
    window.focus();
    focused?.focus({ preventScroll: true });
  };

  let stop!: (error: Stop) => void;
  const stopped = new Promise<never>((_, reject) => { stop = reject; });
  stopped.catch(() => { /* spracuje sa nižšie */ });
  const cancel = () => stop(new Stop('cancelled'));
  const timer = setTimeout(() => stop(new Stop('timeout')), timeoutMs);
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  window.addEventListener('blur', keepFocus);

  const wait = (ms: number) => Promise.race([new Promise<void>(resolve => { setTimeout(resolve, ms); }), stopped]);
  let sequence = 0;
  const ask = (question: 'ready' | 'measure') => {
    const id = ++sequence;
    let listener!: (event: MessageEvent) => void;
    const answer = new Promise<Record<string, unknown>>(resolve => {
      listener = event => {
        if (event.source === frame.contentWindow && event.data?.previewCheck === token && event.data.id === id) resolve(event.data as Record<string, unknown>);
      };
      window.addEventListener('message', listener);
      frame.contentWindow?.postMessage({ previewCheck: token, id, ask: question }, '*');
    });
    return Promise.race([answer, stopped]).finally(() => window.removeEventListener('message', listener));
  };

  try {
    const loaded = new Promise<void>(resolve => { frame.addEventListener('load', () => resolve(), { once: true }); });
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
      frame.style.width = width + 'px';
      await wait(80);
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
    signal?.removeEventListener('abort', cancel);
    keepFocus();
    window.removeEventListener('blur', keepFocus);
    frame.remove();
    if (focused?.isConnected && document.activeElement === document.body) focused.focus({ preventScroll: true });
  }
}
