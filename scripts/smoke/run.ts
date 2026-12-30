import { browserChecks } from './browser.ts';
import { CHECKS, runCheck, type Result, type State } from './checks.ts';

const USAGE = `Použitie: npm run smoke -- https://adresa-appky [--bez-prehliadaca]

Skontroluje nasadenú appku ako neprihlásený návštevník. Nikoho neprihlási, nič nevytvorí
a AI nespustí, takže nič nestojí.

  --bez-prehliadaca         iba kontroly servera, bez Chromia
  --testovacie-zostavenie   povolí zostavenie s VITE_E2E (iba pre skúšobný kontajner)`;

const MARKS: Record<State, string> = { ok: '✓', fail: '✗', warn: '!', unknown: '?' };

const BY_HAND = `
Zostáva ručne, asi 5 minút. Druhý krok je jedna platená požiadavka na AI:
  1. Prihlás sa cez Google. Uvidíš svoje meno a domovskú obrazovku.
  2. Zvoľ Rýchly, napíš „Zoznam úloh s pridávaním a mazaním“ a odošli. V náhľade pridaj a zmaž úlohu.
  3. Počkaj, kým hore svieti stav uloženia v cloude, a obnov stránku. Projekt aj verzia ostanú.
  4. Otvor appku v inom prehliadači pod tým istým účtom. Projekt tam je.
  5. V Exporte pripoj GitHub (iba na ostrej adrese) a stiahni ZIP.
  6. Odhlás sa. Projekty z obrazovky zmiznú.
  7. V logoch servera nie je záznam ERROR.
Celý postup a čo robiť pri chybe: docs/SMOKE-TEST.md`;

function print({ name, state, detail }: Result): void {
  console.log(`${MARKS[state]} ${name}${detail ? `\n    ${detail}` : ''}`);
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter(arg => arg.startsWith('--')));
  const [address, ...rest] = args.filter(arg => !arg.startsWith('--'));
  const known = ['--bez-prehliadaca', '--testovacie-zostavenie'];
  if (!address || rest.length > 0 || [...flags].some(flag => !known.includes(flag)) || !/^https?:\/\//.test(address) || !URL.canParse(address)) {
    console.error(USAGE);
    return 2;
  }
  const target = { origin: new URL(address).origin, testBuild: flags.has('--testovacie-zostavenie') };
  console.log(`Smoke test ${target.origin}\n`);

  const results: Result[] = [];
  for (const check of CHECKS) {
    const result = await runCheck(check, target);
    results.push(result);
    print(result);
    if (check.id === 'health' && result.state === 'fail') {
      console.log('\nServer nebeží, ostatné kontroly nemajú zmysel.');
      return 1;
    }
  }
  if (!flags.has('--bez-prehliadaca')) {
    for (const result of await browserChecks(target)) {
      results.push(result);
      print(result);
    }
  }

  const count = (state: State) => results.filter(result => result.state === state).length;
  console.log(`\nV poriadku ${count('ok')}, chyby ${count('fail')}, na pozretie ${count('warn')}, neoverené ${count('unknown')}.`);
  if (count('fail') > 0) {
    console.log('Appku takto neprepínaj na ľudí. Najprv oprav riadky s ✗ (docs/SMOKE-TEST.md).');
    return 1;
  }
  console.log(BY_HAND);
  return 0;
}

process.exitCode = await main();
