import { runUnitTests } from './tests/unit.test';
import { runContractsTests } from './tests/contracts.test';
import { runPwaTests } from './tests/pwa.test';
import { runFirestoreTests } from './tests/firestore.test';
import { runPersistenceTests } from './tests/persistence.test';
import { runApiTests } from './tests/api.test';
import { runServerTests } from './tests/server.test';
import { runSmokeTests } from './tests/smoke.test';
import { runLimitsTests } from './tests/limits.test';
import { runGitHubTests } from './tests/github.test';
import { runAiTests } from './tests/ai.test';
import { runEvalTests } from './tests/eval.test';
import { runSecurityTests } from './tests/security.test';
import { runLoadTests } from './tests/load.test';
import { runUiTests } from './tests/ui.test';
import type { SuiteResult } from './tests/helpers';

async function main() {
  const startedAt = Date.now();
  const runners: Array<() => Promise<SuiteResult>> = [
    runUnitTests,
    runContractsTests,
    runPwaTests,
    runFirestoreTests,
    runPersistenceTests,
    runApiTests,
    runServerTests,
    runSmokeTests,
    runLimitsTests,
    runGitHubTests,
    runAiTests,
    runEvalTests,
    runSecurityTests,
    runLoadTests,
    runUiTests,
  ];

  const results: SuiteResult[] = [];
  for (const runner of runners) {
    results.push(await runner());
  }

  const totalPassed = results.reduce((acc, r) => acc + r.passed, 0);
  const totalFailed = results.reduce((acc, r) => acc + r.failed, 0);
  const totalMs = Date.now() - startedAt;

  console.log('\n=== VORKEI TEST SUMMARY ===');
  console.log('Kategória    | Pass | Fail | Čas');
  console.log('-------------+------+------+--------');
  for (const r of results) {
    const name = r.name.padEnd(12);
    const pass = String(r.passed).padStart(4);
    const fail = String(r.failed).padStart(4);
    const ms = `${r.durationMs}ms`.padStart(6);
    console.log(`${name} | ${pass} | ${fail} | ${ms}`);
  }
  console.log('-------------+------+------+--------');
  console.log(
    `${'SPOLU'.padEnd(12)} | ${String(totalPassed).padStart(4)} | ${String(totalFailed).padStart(4)} | ${`${totalMs}ms`.padStart(6)}`,
  );

  if (totalFailed > 0) {
    console.error(`\nTEST_FAILED (${totalFailed} failed, ${totalPassed} passed)`);
    process.exit(1);
  }
  console.log(`\nALL_TESTS_OK (${totalPassed} passed across ${results.length} categories)`);
  process.exit(0);
}

void main();
