import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Answer } from './answers.ts';
import { CASES } from './cases.ts';

/*
 * A page for judging the look without knowing which version is which:
 *   npx tsx scripts/eval/compare.ts <before> <after>
 * It uses saved answers from eval-results, so it costs nothing.
 */

const readAnswers = (dir: string) => {
  const folder = path.join(dir, 'answers');
  return new Map(
    fs
      .readdirSync(folder)
      .filter(file => file.endsWith('.json'))
      .map(file => [file.slice(0, -5), JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8')) as Answer]),
  );
};

/** Runs in the page, so it may use only its argument. */
function judge(pairs: Array<{ task: string; left: string; right: string; leftIs: string; rightIs: string }>) {
  const byId = (id: string) => document.getElementById(id)!;
  const votes: string[] = [];
  const show = () => {
    const pair = pairs[votes.length];
    byId('work').hidden = !pair;
    byId('result').hidden = Boolean(pair);
    if (!pair) {
      const count = (name: string) => votes.filter(vote => vote === name).length;
      const names = [...new Set(pairs.flatMap(item => [item.leftIs, item.rightIs]))].sort();
      byId('result').textContent =
        names.map(name => `${name}: lepšia ${count(name)}×`).join(', ') + `, rovnaké: ${count('')}×`;
      return;
    }
    byId('step').textContent = `${votes.length + 1} z ${pairs.length}`;
    byId('task').textContent = pair.task;
    (byId('left') as HTMLIFrameElement).srcdoc = pair.left;
    (byId('right') as HTMLIFrameElement).srcdoc = pair.right;
  };
  const vote = (id: string, choose: (pair: (typeof pairs)[number]) => string) =>
    byId(id).addEventListener('click', () => {
      votes.push(choose(pairs[votes.length]));
      show();
    });
  vote('a', pair => pair.leftIs);
  vote('same', () => '');
  vote('b', pair => pair.rightIs);
  show();
}

export function writeComparison(beforeDir: string, afterDir: string, target: string): number {
  const [before, after] = [beforeDir, afterDir].map(readAnswers);
  const names = [beforeDir, afterDir].map(dir => path.basename(dir));
  const pairs = [...before].flatMap(([key, { html }]) => {
    const other = after.get(key)?.html;
    if (!html || !other) return [];
    const task = CASES.find(item => key.startsWith(`${item.id}-`))?.title ?? key;
    return crypto.randomInt(2) === 0
      ? [{ task, left: html, right: other, leftIs: names[0], rightIs: names[1] }]
      : [{ task, left: other, right: html, leftIs: names[1], rightIs: names[0] }];
  });
  for (let i = pairs.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
  }
  const data = JSON.stringify(pairs).replaceAll('<', '\\u003c');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(
    target,
    `<!doctype html><html lang="sk"><head><meta charset="utf-8"><title>Slepé porovnanie</title><style>
body{font:16px system-ui;margin:16px;background:#111;color:#eee}#frames{display:grid;grid-template-columns:1fr 1fr;gap:12px}
iframe{width:100%;height:72vh;border:0;border-radius:12px;background:#fff}button{min-height:44px;padding:0 20px;margin:12px 8px 0 0;font:inherit}
[hidden]{display:none!important}</style></head><body><div id="work"><p><span id="step"></span> · <strong id="task"></strong></p>
<div id="frames"><iframe id="left" title="A" sandbox="allow-scripts allow-forms"></iframe><iframe id="right" title="B" sandbox="allow-scripts allow-forms"></iframe></div>
<button id="a">Lepšia je A (vľavo)</button><button id="same">Rovnaké</button><button id="b">Lepšia je B (vpravo)</button></div>
<h1 id="result" hidden></h1><script>/* tsx adds this helper */ var __name = f => f;(${judge.toString()})(${data});</script></body></html>`,
  );
  return pairs.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [before, after] = process.argv.slice(2);
  if (![before, after].every(name => /^[\w-]+$/.test(name ?? ''))) {
    console.error('Použitie: npx tsx scripts/eval/compare.ts <pred> <po>');
    process.exit(1);
  }
  const target = path.resolve('eval-results', `porovnanie-${before}-${after}.html`);
  const count = writeComparison(path.resolve('eval-results', before), path.resolve('eval-results', after), target);
  console.log(`${count} dvojíc. Otvor v prehliadači: ${path.relative('.', target)}`);
}
