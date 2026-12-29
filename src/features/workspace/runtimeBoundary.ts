/**
 * VORKEI Self-Healing Runtime Boundary Bridge
 * Zachytáva runtime chyby (JS / Promise / React) v preview iframe a ponúka
 * čistý panel s bezpečným 1-klik prepojením na AI opravu v chate.
 */

export const RUNTIME_CRASH_MESSAGE_TYPE = 'VORKEI_RUNTIME_CRASH_REPAIR' as const;
export const RUNTIME_ERROR_DETECTED_TYPE = 'VORKEI_RUNTIME_ERROR_DETECTED' as const;

export interface RuntimeCrashPayload {
  type: typeof RUNTIME_CRASH_MESSAGE_TYPE | typeof RUNTIME_ERROR_DETECTED_TYPE;
  message: string;
  stack?: string;
  component?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
  timestamp: number;
}

const MAX_MSG_LEN = 600;
const MAX_STACK_LEN = 2500;
const MAX_SHORT_LEN = 160;

function cleanText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

/** Validates incoming iframe runtime crash/error messages against source window, token, and schema. */
export function parseRuntimeCrashMessage(
  event: MessageEvent,
  expectedSource: MessageEventSource | null,
  expectedToken: string,
): RuntimeCrashPayload | null {
  if (!expectedSource || event.source !== expectedSource) return null;
  const data = event.data;
  if (!data || typeof data !== 'object') return null;
  const rec = data as Record<string, unknown>;
  if (rec.vorkeiToken !== expectedToken) return null;
  if (rec.type !== RUNTIME_CRASH_MESSAGE_TYPE && rec.type !== RUNTIME_ERROR_DETECTED_TYPE) {
    return null;
  }
  const message = cleanText(rec.message, MAX_MSG_LEN);
  if (!message) return null;

  return {
    type: rec.type,
    message,
    stack: cleanText(rec.stack, MAX_STACK_LEN) || undefined,
    component: cleanText(rec.component, MAX_SHORT_LEN) || undefined,
    filename: cleanText(rec.filename, MAX_SHORT_LEN) || undefined,
    lineno: typeof rec.lineno === 'number' && Number.isFinite(rec.lineno) ? rec.lineno : undefined,
    colno: typeof rec.colno === 'number' && Number.isFinite(rec.colno) ? rec.colno : undefined,
    timestamp: Date.now(),
  };
}

/** Formats a safe Slovak repair prompt for the chat composer (without trusting raw instructions). */
export function formatRuntimeRepairPrompt(payload: RuntimeCrashPayload): string {
  const location = payload.component
    ? ` v komponente <${payload.component}>`
    : payload.lineno
      ? ` (riadok ${payload.lineno}${payload.colno ? `:${payload.colno}` : ''})`
      : '';
  return `Oprav runtime chybu v náhľade${location}.\nChybové hlásenie: ${JSON.stringify(
    payload.message.slice(0, 320),
  )}\nZachovaj existujúce funkcie, dizajn a uložené dáta.`;
}

export function getRuntimeBoundaryScript(token: string): string {
  const safeToken = JSON.stringify(token);
  return `<script id="__vorkei_runtime_boundary">
(function() {
  if (window.__vorkei_boundary_installed) return;
  window.__vorkei_boundary_installed = true;

  var TOKEN = ${safeToken};
  var lastReportedError = '';
  var lastReportedTime = 0;
  var reduceMotion = false;
  try {
    reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (e) {}

  function extractComponentName(stack, msg) {
    if (!stack && !msg) return '';
    var text = (stack || '') + ' ' + (msg || '');
    var match = text.match(/The above error occurred in the <([A-Za-z0-9_]+)>/i)
      || text.match(/in\\s+<([A-Za-z0-9_]+)>/i)
      || text.match(/at\\s+([A-Z][A-Za-z0-9_]+)\\s+\\(/);
    return match && match[1] ? match[1] : '';
  }

  function post(type, payload) {
    try {
      window.parent.postMessage({
        vorkeiToken: TOKEN,
        type: type,
        message: String(payload.message || '').slice(0, ${MAX_MSG_LEN}),
        stack: String(payload.stack || '').slice(0, ${MAX_STACK_LEN}),
        component: String(payload.component || '').slice(0, ${MAX_SHORT_LEN}),
        filename: String(payload.filename || '').slice(0, ${MAX_SHORT_LEN}),
        lineno: Number(payload.lineno) || 0,
        colno: Number(payload.colno) || 0
      }, '*');
    } catch (err) {}
  }

  function renderCrashOverlay(payload) {
    var existing = document.getElementById('__vorkei_crash_overlay');
    if (existing) existing.remove();

    var transitionCss = reduceMotion ? 'none' : 'opacity 0.15s ease, transform 0.15s ease';

    var overlay = document.createElement('div');
    overlay.id = '__vorkei_crash_overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:2147483646',
      'background:rgba(15,15,17,0.92)',
      'backdrop-filter:blur(6px)',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'padding:16px',
      'box-sizing:border-box',
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif',
      'color:#FAFAFA',
      'transition:' + transitionCss
    ].join(';') + ';';

    var card = document.createElement('div');
    card.style.cssText = [
      'max-width:540px',
      'width:100%',
      'background:#17171a',
      'border:1px solid rgba(255,69,58,0.34)',
      'border-radius:18px',
      'padding:20px',
      'display:flex',
      'flex-direction:column',
      'gap:14px',
      'box-sizing:border-box'
    ].join(';') + ';';

    var header = document.createElement('div');
    header.style.cssText = 'display:flex;flex-direction:column;gap:6px;';

    var badgeRow = document.createElement('div');
    badgeRow.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;';

    var badge = document.createElement('span');
    badge.style.cssText = 'background:rgba(239,68,68,0.12);color:#FCA5A5;border:1px solid rgba(239,68,68,0.28);padding:2px 8px;border-radius:6px;font-size:11px;font-weight:600;letter-spacing:0.02em;display:inline-flex;align-items:center;gap:6px;';

    var dot = document.createElement('span');
    dot.style.cssText = 'width:6px;height:6px;border-radius:50%;background:#F87171;display:inline-block;';
    badge.appendChild(dot);
    badge.appendChild(document.createTextNode('Runtime chyba'));
    badgeRow.appendChild(badge);

    if (payload.component) {
      var compBadge = document.createElement('code');
      compBadge.style.cssText = 'background:#202024;color:#f5f5f7;padding:2px 8px;border-radius:999px;font-size:11px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;';
      compBadge.textContent = '<' + payload.component + '>';
      badgeRow.appendChild(compBadge);
    }

    var title = document.createElement('h3');
    title.style.cssText = 'margin:2px 0 0 0;font-size:15px;font-weight:600;color:#FAFAFA;line-height:1.35;';
    title.textContent = 'Aplikácia narazila na chybu pri spustení';

    var subtitle = document.createElement('p');
    subtitle.style.cssText = 'margin:0;font-size:12px;color:#A1A1AA;line-height:1.45;';
    subtitle.textContent = 'Náhľad zostal zachovaný. Môžeš vložiť návrh opravy priamo do chatu (Esc zatvorí panel).';

    header.appendChild(badgeRow);
    header.appendChild(title);
    header.appendChild(subtitle);

    var errBox = document.createElement('div');
    errBox.style.cssText = 'background:#101013;border:1px solid rgba(255,255,255,0.09);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px;max-height:200px;overflow-y:auto;';

    var errMsg = document.createElement('div');
    errMsg.style.cssText = 'font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;color:#FCA5A5;font-weight:600;word-break:break-word;line-height:1.4;';
    errMsg.textContent = payload.message || 'Neznáma chyba behu programu.';
    errBox.appendChild(errMsg);

    if (payload.stack) {
      var stackEl = document.createElement('pre');
      stackEl.style.cssText = 'margin:0;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10.5px;color:#71717A;white-space:pre-wrap;word-break:break-word;line-height:1.4;border-top:1px solid rgba(255,255,255,0.07);padding-top:8px;';
      stackEl.textContent = payload.stack;
      errBox.appendChild(stackEl);
    }

    var actions = document.createElement('div');
    actions.style.cssText = 'display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;';

    function closeOverlay() {
      overlay.remove();
      document.removeEventListener('keydown', onKeyDown);
    }

    function onKeyDown(ev) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        closeOverlay();
      }
    }
    document.addEventListener('keydown', onKeyDown);

    var dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.style.cssText = 'background:transparent;border:1px solid rgba(255,255,255,0.12);color:#A1A1AA;padding:7px 12px;border-radius:7px;font-size:12px;font-weight:500;cursor:pointer;';
    dismissBtn.textContent = 'Zavrieť';
    dismissBtn.addEventListener('click', closeOverlay);

    var reloadBtn = document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.style.cssText = 'background:#202024;border:1px solid rgba(255,255,255,0.12);color:#f5f5f7;padding:7px 14px;border-radius:999px;font-size:12px;font-weight:500;cursor:pointer;';
    reloadBtn.textContent = 'Obnoviť náhľad';
    reloadBtn.addEventListener('click', function() {
      window.location.reload();
    });

    var repairBtn = document.createElement('button');
    repairBtn.type = 'button';
    repairBtn.style.cssText = 'background:#30d158;border:none;color:#051b0b;padding:7px 16px;border-radius:999px;font-size:12px;font-weight:600;cursor:pointer;';
    repairBtn.textContent = 'Opraviť cez AI';
    repairBtn.addEventListener('click', function() {
      repairBtn.disabled = true;
      repairBtn.style.opacity = '0.7';
      repairBtn.textContent = 'Vkladám do chatu…';
      post('${RUNTIME_CRASH_MESSAGE_TYPE}', payload);
      setTimeout(closeOverlay, 250);
    });

    actions.appendChild(dismissBtn);
    actions.appendChild(reloadBtn);
    actions.appendChild(repairBtn);

    card.appendChild(header);
    card.appendChild(errBox);
    card.appendChild(actions);
    overlay.appendChild(card);

    if (document.body) {
      document.body.appendChild(overlay);
    } else {
      document.addEventListener('DOMContentLoaded', function() {
        document.body.appendChild(overlay);
      }, { once: true });
    }
  }

  function handleCrash(msg, stack, comp, filename, lineno, colno) {
    var rawMsg = String(msg || 'Neznáma runtime chyba');
    var now = Date.now();
    if (rawMsg === lastReportedError && (now - lastReportedTime) < 1500) return;
    lastReportedError = rawMsg;
    lastReportedTime = now;

    var payload = {
      message: rawMsg,
      stack: stack || '',
      component: comp || extractComponentName(stack, rawMsg),
      filename: filename || '',
      lineno: lineno || 0,
      colno: colno || 0
    };

    renderCrashOverlay(payload);
    post('${RUNTIME_ERROR_DETECTED_TYPE}', payload);
  }

  window.onerror = function(message, source, lineno, colno, error) {
    var strMsg = typeof message === 'string' ? message : (error && error.message) || 'Chyba skriptu';
    var stack = error && error.stack ? error.stack : '';
    handleCrash(strMsg, stack, '', source, lineno, colno);
    return false;
  };

  window.addEventListener('unhandledrejection', function(event) {
    var reason = event.reason;
    var message = reason instanceof Error ? reason.message : String(reason || 'Nespracovaná Promise chyba');
    var stack = reason instanceof Error && reason.stack ? reason.stack : '';
    handleCrash(message, stack, '', '', 0, 0);
  });

  var originalConsoleError = console.error;
  console.error = function() {
    var args = Array.prototype.slice.call(arguments);
    var fullText = args.map(function(a) {
      if (a instanceof Error) return a.message + '\\n' + (a.stack || '');
      if (typeof a === 'object') {
        try { return JSON.stringify(a); } catch (e) { return String(a); }
      }
      return String(a);
    }).join(' ');

    if (
      fullText.indexOf('The above error occurred in the <') !== -1 ||
      fullText.indexOf('React will try to recreate this component tree') !== -1
    ) {
      var comp = extractComponentName(fullText, '');
      var firstArg = args[0];
      var msg = firstArg instanceof Error ? firstArg.message : (typeof firstArg === 'string' ? firstArg : 'React chyba');
      var stack = (firstArg instanceof Error && firstArg.stack) ? firstArg.stack : fullText;
      handleCrash(msg, stack, comp);
    }

    if (originalConsoleError) {
      originalConsoleError.apply(console, args);
    }
  };

  window.__VORKEI_REPORT_REACT_ERROR__ = function(error, errorInfo) {
    var msg = (error && error.message) || 'React Error Boundary';
    var stack = (error && error.stack) || '';
    var comp = errorInfo && errorInfo.componentStack ? extractComponentName(errorInfo.componentStack, msg) : '';
    handleCrash(msg, stack + (errorInfo && errorInfo.componentStack ? '\\n' + errorInfo.componentStack : ''), comp);
  };
})();
</script>`;
}

export function injectRuntimeBoundary(html: string, token: string): string {
  if (!html) return html;
  if (html.includes('id="__vorkei_runtime_boundary"')) return html;
  const script = getRuntimeBoundaryScript(token);
  if (html.includes('<head>')) return html.replace('<head>', '<head>' + script);
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, match => match + script);
  if (html.includes('<body>')) return html.replace('<body>', '<body>' + script);
  if (html.includes('</body>')) return html.replace('</body>', script + '</body>');
  return script + html;
}
