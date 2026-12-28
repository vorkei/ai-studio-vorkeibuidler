import { useLayoutEffect, useMemo } from 'react';
import { useStore } from '../../stores/useAppStore';
import { persistenceScope } from '../../services/persistence/db';
import { uid } from '../../lib/utils';
import { applyPreviewStorageMessage, injectPreviewStorage, previewStorageKey, readPreviewStorage } from './previewStorage';

/** Dokument náhľadu s úložiskom aktuálneho účtu a projektu + príjem zmien z iframe `frameId`.
 *  Dáta sa čítajú iba pri vytvorení dokumentu; zmena `revision` vytvorí nový (obnovenie náhľadu). */
export function usePreviewStorage(html: string, frameId: string, revision: string | number = 0): string {
  const projectId = useStore(s => s.projectId);
  const toast = useStore(s => s.toast);
  const scope = persistenceScope().databaseName;
  const storageKey = scope === null ? null : previewStorageKey(scope, projectId);
  // Token viaže dokument na jedno úložisko: oneskorená správa z iného projektu sa neuloží.
  const token = useMemo(() => uid() + uid() + (storageKey === null ? '' : uid()), [storageKey]);

  const previewDocument = useMemo(() => {
    void revision;
    return injectPreviewStorage(html, { token, entries: storageKey === null ? [] : readPreviewStorage(storageKey), parentOrigin: window.location.origin });
  }, [html, token, storageKey, revision]);

  // Layout effect: poslucháč musí byť pripravený skôr, než sa iframe načíta a appka prvýkrát uloží.
  useLayoutEffect(() => {
    if (storageKey === null) return;
    let warned = false;
    const onMessage = (event: MessageEvent) => {
      const frame = document.getElementById(frameId) as HTMLIFrameElement | null;
      // Izolovaný dokument má origin "null"; samotný origin nestačí, rozhoduje okno a token.
      if (!frame?.contentWindow || event.source !== frame.contentWindow || event.origin !== 'null') return;
      if (applyPreviewStorageMessage(storageKey, token, event.data) === 'failed' && !warned) {
        warned = true;
        toast('Dáta náhľadu sa nepodarilo uložiť. Úložisko prehliadača je plné alebo zablokované.', 'warn');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [frameId, storageKey, token, toast]);

  return previewDocument;
}
