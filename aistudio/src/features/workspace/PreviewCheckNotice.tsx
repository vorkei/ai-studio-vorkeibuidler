import { useEffect, useState } from 'react';
import { uid } from '../../lib/utils';
import { persistenceScope } from '../../services/persistence/db';
import { useStore } from '../../stores/useAppStore';
import { checkPreview, describeIssue, repairPrompt, type PreviewIssue } from './previewCheck';
import { injectPreviewStorage, previewStorageKey, readPreviewStorage } from './previewStorage';

const SETTLE_MS = 700;
const MAX_SHOWN = 3;
/** Rovnaký limit ako pole správy. */
const MAX_PROMPT = 4000;

/** Skontroluje zostavenú appku v skrytom okne a nálezy povie ľudsky. Nič neblokuje, samo neopravuje a neposiela nič AI. */
export function PreviewCheckNotice({ onRepair }: { onRepair: () => void }) {
  const html = useStore(s => s.sandboxHtml);
  const projectId = useStore(s => s.projectId);
  const crashed = useStore(s => s.runtimeCrash !== null);
  const busy = useStore(s => s.generating || s.sandboxBuilding || s.pendingReview !== null || s.viewing !== null || s.sandboxErrors.length > 0);
  const log = useStore(s => s.log);
  const toast = useStore(s => s.toast);
  const setPromptDraft = useStore(s => s.setPromptDraft);
  const [result, setResult] = useState<{ html: string; projectId: string; issues: PreviewIssue[] } | null>(null);
  const checked = result !== null && result.html === html && result.projectId === projectId;

  useEffect(() => {
    if (!html || busy || crashed || checked) return;
    const controller = new AbortController();
    const run = async () => {
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', schedule);
      const scope = persistenceScope().databaseName;
      // Kópia dostane dáta appky na čítanie. Jej zápisy nikto neprijíma, preto používateľovi nič nezmení.
      const copy = injectPreviewStorage(html, { token: uid() + uid(), entries: scope === null ? [] : readPreviewStorage(previewStorageKey(scope, projectId)), parentOrigin: window.location.origin });
      const outcome = await checkPreview(copy, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setResult({ html, projectId, issues: outcome.issues });
      if (outcome.status === 'not-tested') log(`Kontrola náhľadu neprebehla (${outcome.reason ?? 'neznámy dôvod'}).`, 'info');
      else if (outcome.status === 'ok') log('Kontrola náhľadu: úvodná obrazovka bez nálezov.', 'ok');
      else for (const issue of outcome.issues) log(`Kontrola náhľadu: ${describeIssue(issue)}`, 'warn');
    };
    let timer = 0;
    function schedule() {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void run().catch(() => log('Kontrola náhľadu neprebehla.', 'info')), SETTLE_MS);
    }
    document.addEventListener('visibilitychange', schedule);
    schedule();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [html, projectId, busy, crashed, checked, log]);

  if (!checked || busy || crashed || result.issues.length === 0) return null;
  const { issues } = result;
  const close = () => setResult({ ...result, issues: [] });
  const repair = () => {
    const draft = useStore.getState().promptDraft.trim();
    const next = [draft, repairPrompt(issues)].filter(Boolean).join('\n\n');
    if (next.length > MAX_PROMPT) return toast('Oprava sa do správy nezmestí. Najprv ju skráť alebo odošli.', 'warn');
    setPromptDraft(next);
    close();
    onRepair();
  };
  return (
    <div className="preview-notice" id="previewCheckNotice" role="status">
      <ul>
        {issues.slice(0, MAX_SHOWN).map((issue, index) => <li key={index}>{describeIssue(issue)}</li>)}
        {issues.length > MAX_SHOWN && <li>Ďalšie nálezy sú v karte Console ({issues.length - MAX_SHOWN}).</li>}
      </ul>
      <button type="button" onClick={repair} title="Pripraví správu, odošleš ju ty">Opraviť</button>
      <button type="button" onClick={close} aria-label="Zavrieť upozornenie" title="Zavrieť upozornenie">✕</button>
    </div>
  );
}
