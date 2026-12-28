/* Jeden riadok JSON na stderr pre každé zlyhanie generovania: kód, krok a ID úlohy/behu.
   Bez obsahu projektu, promptu a tajomstiev. Sledovanie po nasadení počíta riadky s "agent_failure". */
export function logAgentFailure(step: 'worker' | 'sse', code: string, id: string): void {
  console.error(JSON.stringify({ ev: 'agent_failure', step, code, id }));
}
