/**
 * VORKEI Visual Click-to-Edit Inspector Bridge
 * Umožňuje vybrať prvok priamo v náhľade alebo dvojklikom upraviť text
 * a poslať štruktúrované zadanie do ChatComposer bez mutácie store.
 */

export const INSPECTOR_MESSAGE_TYPE = 'VORKEI_INSPECT_ELEMENT' as const;
export const INSPECTOR_SET_MODE_TYPE = 'VORKEI_SET_EDIT_MODE' as const;
export const INSPECTOR_CLEAR_TYPE = 'VORKEI_CLEAR_INSPECTION' as const;
export const INSPECTOR_TEXT_EDIT_TYPE = 'VORKEI_INLINE_TEXT_EDIT' as const;
export const INSPECTOR_EXIT_MODE_TYPE = 'VORKEI_EXIT_EDIT_MODE' as const;

export interface InspectedElementPayload {
  kind: 'select';
  tag: string;
  text: string;
  selector: string;
}

export interface InlineTextEditPayload {
  kind: 'text-edit';
  tag: string;
  selector: string;
  from: string;
  to: string;
}

export interface ExitEditModePayload {
  kind: 'exit';
}

export type InspectorMessagePayload =
  | InspectedElementPayload
  | InlineTextEditPayload
  | ExitEditModePayload;

function cleanShort(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

/** Validates incoming inspector messages against source window, token, and shape. */
export function parseInspectorMessage(
  event: MessageEvent,
  expectedSource: MessageEventSource | null,
  expectedToken: string,
): InspectorMessagePayload | null {
  if (!expectedSource || event.source !== expectedSource) return null;
  const data = event.data;
  if (!data || typeof data !== 'object') return null;
  const rec = data as Record<string, unknown>;
  if (rec.vorkeiToken !== expectedToken) return null;

  if (rec.type === INSPECTOR_EXIT_MODE_TYPE) {
    return { kind: 'exit' };
  }

  if (rec.type === INSPECTOR_MESSAGE_TYPE) {
    const tag = cleanShort(rec.tag, 32).toLowerCase();
    const selector = cleanShort(rec.selector, 220);
    if (!tag || !selector) return null;
    return {
      kind: 'select',
      tag,
      selector,
      text: cleanShort(rec.text, 120),
    };
  }

  if (rec.type === INSPECTOR_TEXT_EDIT_TYPE) {
    const tag = cleanShort(rec.tag, 32).toLowerCase();
    const selector = cleanShort(rec.selector, 220);
    const from = cleanShort(rec.from, 200);
    const to = cleanShort(rec.to, 200);
    if (!tag || !selector || from === to) return null;
    return { kind: 'text-edit', tag, selector, from, to };
  }

  return null;
}

export function formatInspectorPrompt(payload: InspectedElementPayload | InlineTextEditPayload): string {
  if (payload.kind === 'text-edit') {
    return `Zmeň text prvku <${payload.tag}> (${payload.selector}) z ${JSON.stringify(payload.from)} na ${JSON.stringify(payload.to)}.`;
  }
  const snippet = payload.text ? ` s textom ${JSON.stringify(payload.text)}` : '';
  return `Uprav prvok <${payload.tag}> (${payload.selector})${snippet}: `;
}

export function getInspectorBridgeScript(token: string, initialEditMode = false): string {
  const safeToken = JSON.stringify(token);
  return `<script id="__vorkei_inspector_bridge">
(function() {
  if (window.__vorkei_inspector_installed) return;
  window.__vorkei_inspector_installed = true;

  var TOKEN = ${safeToken};
  var active = ${initialEditMode ? 'true' : 'false'};
  var selectedEl = null;
  var hoveredEl = null;
  var editingEl = null;
  var rafId = 0;

  var overlay = document.createElement('div');
  overlay.id = '__vorkei_inspector_overlay';
  overlay.style.cssText = 'position:fixed;display:none;pointer-events:none;z-index:2147483647;border:2px solid #30d158;background:rgba(48,209,88,0.14);border-radius:6px;box-sizing:border-box;';

  var badge = document.createElement('span');
  badge.id = '__vorkei_inspector_badge';
  badge.style.cssText = 'position:absolute;bottom:100%;left:0;margin-bottom:4px;background:#070708;color:#30d158;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;border:1px solid #30d158;white-space:nowrap;pointer-events:none;line-height:16px;';

  overlay.appendChild(badge);

  function ensureAttached() {
    if (document.body && !document.body.contains(overlay)) {
      document.body.appendChild(overlay);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureAttached, { once: true });
  } else {
    ensureAttached();
  }

  function escapeIdent(raw) {
    if (window.CSS && typeof window.CSS.escape === 'function') {
      return window.CSS.escape(raw);
    }
    return String(raw).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&');
  }

  function getCssSelector(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) return '#' + escapeIdent(el.id);
    var path = [];
    var curr = el;
    while (curr && curr.nodeType === 1 && curr !== document.documentElement && curr !== document.body) {
      var sel = curr.tagName.toLowerCase();
      if (curr.id) {
        sel += '#' + escapeIdent(curr.id);
        path.unshift(sel);
        break;
      }
      if (typeof curr.className === 'string' && curr.className.trim()) {
        var parts = curr.className.trim().split(/\\s+/).filter(Boolean);
        if (parts.length) {
          sel += '.' + parts.slice(0, 2).map(escapeIdent).join('.');
        }
      }
      var count = 1;
      var sib = curr.previousElementSibling;
      while (sib) {
        if (sib.tagName === curr.tagName) count++;
        sib = sib.previousElementSibling;
      }
      if (count > 1) sel += ':nth-of-type(' + count + ')';
      path.unshift(sel);
      curr = curr.parentElement;
    }
    return path.join(' > ') || el.tagName.toLowerCase();
  }

  function updateOverlay(el) {
    if (!active || !el || !document.body.contains(el)) {
      overlay.style.display = 'none';
      return;
    }
    ensureAttached();
    var rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      overlay.style.display = 'none';
      return;
    }
    overlay.style.top = Math.max(0, rect.top) + 'px';
    overlay.style.left = Math.max(0, rect.left) + 'px';
    overlay.style.width = Math.max(16, rect.width) + 'px';
    overlay.style.height = Math.max(16, rect.height) + 'px';
    overlay.style.display = 'block';

    var tag = el.tagName.toLowerCase();
    var cls = '';
    if (typeof el.className === 'string' && el.className.trim()) {
      var parts = el.className.trim().split(/\\s+/).filter(Boolean);
      if (parts.length) cls = '.' + parts[0].slice(0, 24);
    }
    badge.textContent = '<' + tag + cls + '>';
    if (rect.top < 26) {
      badge.style.bottom = 'auto';
      badge.style.top = '100%';
      badge.style.marginTop = '4px';
      badge.style.marginBottom = '0';
    } else {
      badge.style.bottom = '100%';
      badge.style.top = 'auto';
      badge.style.marginTop = '0';
      badge.style.marginBottom = '4px';
    }
  }

  function scheduleSync() {
    if (!active || rafId) return;
    rafId = window.requestAnimationFrame(function() {
      rafId = 0;
      updateOverlay(selectedEl || hoveredEl);
    });
  }

  function setMode(enabled) {
    active = !!enabled;
    if (!active) {
      selectedEl = null;
      hoveredEl = null;
      overlay.style.display = 'none';
      try { if (document.body) document.body.style.cursor = ''; } catch (e) {}
    } else {
      try { if (document.body) document.body.style.cursor = 'crosshair'; } catch (e) {}
    }
  }

  function post(payload) {
    try {
      payload.vorkeiToken = TOKEN;
      window.parent.postMessage(payload, '*');
    } catch (err) {}
  }

  function onMouseMove(e) {
    if (!active || editingEl) return;
    var target = e.target;
    if (!target || target === overlay || target === badge || target === document.documentElement || target === document.body) {
      if (!selectedEl) overlay.style.display = 'none';
      return;
    }
    hoveredEl = target;
    scheduleSync();
  }

  function onClick(e) {
    if (!active || editingEl) return;
    e.preventDefault();
    e.stopPropagation();
    var target = e.target;
    if (!target || target === overlay || target === badge || target === document.documentElement || target === document.body) return;

    selectedEl = target;
    updateOverlay(selectedEl);

    post({
      type: '${INSPECTOR_MESSAGE_TYPE}',
      tag: target.tagName.toLowerCase(),
      text: (target.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 120),
      selector: getCssSelector(target)
    });
  }

  function onDblClick(e) {
    if (!active) return;
    var target = e.target;
    if (!target || target === overlay || target === badge || target === document.documentElement || target === document.body) return;
    if (target.children && target.children.length > 0) return;
    e.preventDefault();
    e.stopPropagation();

    editingEl = target;
    var original = target.innerText || '';
    target.setAttribute('contenteditable', 'true');
    target.focus();

    function cleanup() {
      editingEl = null;
      target.removeAttribute('contenteditable');
      target.removeEventListener('blur', commit);
      target.removeEventListener('keydown', onKeyDown);
    }

    function commit() {
      var next = target.innerText || '';
      cleanup();
      if (next !== original) {
        post({
          type: '${INSPECTOR_TEXT_EDIT_TYPE}',
          from: original.slice(0, 200),
          to: next.slice(0, 200),
          selector: getCssSelector(target),
          tag: target.tagName.toLowerCase()
        });
      }
      scheduleSync();
    }

    function onKeyDown(ke) {
      if (ke.key === 'Enter' && !ke.shiftKey) {
        ke.preventDefault();
        target.blur();
      } else if (ke.key === 'Escape') {
        ke.preventDefault();
        ke.stopPropagation();
        target.innerText = original;
        cleanup();
        scheduleSync();
      }
    }

    target.addEventListener('blur', commit);
    target.addEventListener('keydown', onKeyDown);
  }

  function onGlobalKeyDown(e) {
    if (!active || editingEl) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      setMode(false);
      post({ type: '${INSPECTOR_EXIT_MODE_TYPE}' });
    }
  }

  window.addEventListener('mousemove', onMouseMove, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('dblclick', onDblClick, true);
  window.addEventListener('scroll', scheduleSync, true);
  window.addEventListener('resize', scheduleSync);
  window.addEventListener('keydown', onGlobalKeyDown, true);

  window.addEventListener('message', function(ev) {
    if (ev.source !== window.parent) return;
    if (!ev.data || ev.data.vorkeiToken !== TOKEN) return;
    if (ev.data.type === '${INSPECTOR_SET_MODE_TYPE}') {
      setMode(!!ev.data.enabled);
    } else if (ev.data.type === '${INSPECTOR_CLEAR_TYPE}') {
      selectedEl = null;
      hoveredEl = null;
      overlay.style.display = 'none';
    }
  });

  if (active) setMode(true);
})();
</script>`;
}

export function injectInspectorBridge(
  html: string,
  token: string,
  initialEditMode = false,
): string {
  if (!html) return html;
  if (html.includes('id="__vorkei_inspector_bridge"')) return html;
  const script = getInspectorBridgeScript(token, initialEditMode);
  if (html.includes('</body>')) return html.replace('</body>', script + '</body>');
  return html + script;
}
