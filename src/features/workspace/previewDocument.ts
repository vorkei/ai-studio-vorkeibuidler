/**
 * Forms need their own permission, otherwise the browser does not even tell the app that a form was
 * sent. `allow-same-origin` must never be added: the app would get to the data of VORKEI.
 */
export const PREVIEW_SANDBOX = 'allow-scripts allow-forms';

/**
 * A form that the app does not handle itself would load another page instead of the preview.
 * A form that closes a dialog loads nothing, so it is left alone.
 */
export const keepFormsInPreview = (html: string): string =>
  insertFirst(
    html,
    `<script>addEventListener('submit',e=>{const m=e.submitter?.getAttribute('formmethod')??e.target.getAttribute('method');if(m?.toLowerCase()!=='dialog')e.preventDefault()})</script>`,
  );

/** Adds a script before any code of the app. The stored version and the export are never changed. */
export function insertFirst(html: string, script: string): string {
  const place =
    /<head(?:\s[^>]*)?>/i.exec(html) ?? /<html(?:\s[^>]*)?>/i.exec(html) ?? /<!doctype[^>]*>/i.exec(html);
  const at = place ? place.index + place[0].length : 0;
  return html.slice(0, at) + script + html.slice(at);
}

/** Adds a script at the end of the page; `</body>` can also stand in the code of the app. */
export function insertLast(html: string, script: string): string {
  const at = html.toLowerCase().lastIndexOf('</body>');
  return at < 0 ? html + script : html.slice(0, at) + script + html.slice(at);
}

/**
 * Browser extensions run inside the preview too. Their faults are not the app's: it would look broken,
 * and a repair would cost money. The preview gets this function as text, so it must not use anything outside.
 */
export function isExtensionFault(error: unknown, file?: string): boolean {
  const stack = error instanceof Error ? String(error.stack) : '';
  const thrownAt = stack.split('\n').find(line => /^\s+at |@\S+:\d+/.test(line)) ?? '';
  return /[a-z]-extension:\/\//.test(`${file ?? ''} ${thrownAt}`);
}
