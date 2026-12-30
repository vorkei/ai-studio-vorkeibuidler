import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findLostParts, readStructure } from '../../server/appStructure';
import { healthOf } from '../../src/features/workspace/autoRepair';
import { numbersIn } from '../eval/actions';
import { BudgetSpent, liveSource } from '../eval/answers';
import { CASES } from '../eval/cases';
import { lostParts } from '../eval/measure';
import { REFERENCE_APPS } from '../eval/referenceApps';
import { summarize, type Row } from '../eval/report';
import { readGeneratedHtml } from '../../server/generatedHtml';
import { MAX_PROMPT_LENGTH } from '../../shared/contracts/schemas';
import { createSuite, isDirectRun } from './helpers';

const page = (body: string, script = '') =>
  `<!doctype html><html lang="sk"><body>${body}<script>${script}</script></body></html>`;

export async function runEvalTests() {
  const suite = createSuite('eval');

  suite.test('every task fits the limit and its reference app would pass the server', () => {
    assert.equal(CASES.length, 12);
    for (const item of CASES) {
      for (const prompt of [item.create, item.edit1, item.edit2]) assert.ok(prompt.length <= MAX_PROMPT_LENGTH);
      for (const edited of [false, true]) {
        const check = readGeneratedHtml(`${REFERENCE_APPS[item.id].build(edited)}\nKONIEC`, 'KONIEC');
        assert.ok(check.ok, `${item.id}: ${check.ok ? '' : check.reason}`);
      }
    }
  });

  suite.test('the structure of an app is read from the page and from its scripts', () => {
    const structure = readStructure(
      page(
        '<form id="objednavka"><button data-testid="odoslat">Odoslať</button></form>',
        'const KEY="ulohy";localStorage.setItem(KEY,"1");localStorage.getItem("motiv");' +
          'list.innerHTML=`<button id="zmazat">x</button><b id="${id}"></b>`;el.dataset.testid="riadok";',
      ),
    );
    assert.deepEqual([...structure.names].sort(), ['objednavka', 'odoslat', 'riadok', 'zmazat']);
    assert.deepEqual([...structure.storageKeys].sort(), ['motiv', 'ulohy']);
    assert.equal(structure.forms, 1);
    assert.equal(structure.buttons, 2);
  });

  suite.test('an edit that drops a part of the app is noticed, a harmless one is not', () => {
    const before = page('<form id="a"><button id="b">Uložiť</button></form>', 'localStorage.getItem("data")');
    assert.equal(findLostParts(before, before.replace('Uložiť', 'Uložiť zmeny')), null);
    const lost = findLostParts(before, page('<p>Hotovo, zvyšok ostáva rovnaký.</p>'));
    assert.deepEqual(lost?.names, ['a', 'b']);
    assert.deepEqual(lost?.storageKeys, ['data']);
    assert.equal(lost?.forms, 1);
    assert.equal(lost?.buttons, 1);
    const long = page(`<p>${'Dlhý text. '.repeat(200)}</p>`);
    assert.ok((findLostParts(long, page('<p>Krátky text.</p>'))?.shrunkBy ?? 0) > 0.3);
  });

  suite.test('only the names a task asks for count as lost, not other words of the task', () => {
    const budget = CASES.find(item => item.id === 'domaci-rozpocet');
    assert.ok(budget);
    // The second edit asks to replace the filter of the month, and „mesiac“ is also a word of the task.
    const before = page('<select id="mesiac"></select><b data-testid="zostatok"></b><b data-testid="graf"></b>');
    const replaced = before.replace('<select id="mesiac"></select>', '');
    assert.deepEqual(lostParts(budget, 'edit2', before, replaced), []);
    assert.deepEqual(lostParts(budget, 'edit2', before, replaced.replace('<b data-testid="graf"></b>', '')), ['zmizlo „graf“']);
    const income = CASES[0];
    const fields = page('<input data-testid="odvody"><input data-testid="dan">');
    const without = fields.replace('<input data-testid="odvody">', '');
    assert.deepEqual(lostParts(income, 'edit2', fields, without), []);
    assert.deepEqual(lostParts(income, 'edit1', fields, without), ['zmizlo „odvody“']);
  });

  const fine = async () => healthOf({ status: 'ok', issues: [] });

  suite.test('a live run stops before the call that could exceed the budget', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vorkei-eval-'));
    try {
      const source = liveSource(dir, 'not-a-real-key', 0.01, fine);
      const task = { evalCase: CASES[0], step: 'create' as const, repeat: 0, previous: null, history: [] };
      await assert.rejects(source(task), BudgetSpent);
      assert.deepEqual(fs.readdirSync(path.join(dir, 'answers')), []);
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });

  suite.test('a live run repairs an app the way VORKEI does and counts both calls', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vorkei-eval-'));
    try {
      const systems: string[] = [];
      const source = liveSource(
        dir,
        'not-a-real-key',
        5,
        async html =>
          healthOf({ status: 'issues', issues: html === 'v1' ? [{ kind: 'crash', label: 'x', widths: [360] }] : [] }),
        async ({ first }) => {
          systems.push(String(first.model.request.system_instruction));
          const tokens = { input: 1, cached: 0, output: 2, thought: 3 };
          return { html: `v${systems.length}`, text: '', error: null, ms: 0, usd: 0.1, repairs: 0, lostParts: false, tokens };
        },
      );
      const task = { evalCase: CASES[0], step: 'create' as const, repeat: 0, previous: null, history: [] };
      const answer = await source(task);
      assert.deepEqual([answer.html, answer.repairs, answer.tokens.output], ['v2', 1, 4]);
      assert.ok(Math.abs(answer.usd - 0.2) < 1e-9);
      assert.match(systems[1], /strojovo vymenované/);
      await source(task);
      assert.equal(systems.length, 2, 'a saved answer is not paid for again');
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });

  suite.test('numbers are read the Slovak and the English way', () => {
    assert.deepEqual(numbersIn('1 234,50 € a 6.0 l/100 km'), [1234.5, 6, 100]);
    assert.deepEqual(numbersIn('−12,5 / 1,234.50 / 25\u00a0000'), [-12.5, 1234.5, 25000]);
    assert.deepEqual(numbersIn('zatiaľ žiadny'), []);
  });

  suite.test('the summary counts a task as reliable only when every repetition passed', () => {
    const row = (caseId: string, repeat: number, ok: boolean): Row => ({
      caseId,
      category: 'nástroj',
      repeat,
      step: 'create',
      answer: { error: null, ms: 1_000 * (repeat + 1), usd: 0.1, repairs: 0, lostParts: false, tokens: { input: 0, cached: 0, output: 0, thought: 0 } },
      result: { complete: true, errors: [], layout: [], action: ok ? null : 'nejde', lost: [], axe: [], ok },
    });
    const total = summarize([row('a', 0, true), row('a', 1, true), row('b', 0, true), row('b', 1, false)]);
    assert.equal(total.ok, 3);
    assert.equal(total.allRepeatsOk, 1);
    assert.equal(total.p50, 1);
    assert.equal(total.p95, 2);
    assert.ok(Math.abs((total.usdPerGood ?? 0) - 0.4 / 3) < 1e-9);
  });

  return suite.run();
}

if (isDirectRun(import.meta.url)) {
  void runEvalTests();
}
