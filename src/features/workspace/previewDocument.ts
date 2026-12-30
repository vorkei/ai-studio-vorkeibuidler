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
