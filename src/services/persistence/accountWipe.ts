import { errorKind } from '../../../shared/errorKind';
import { deleteLocalDatabase } from './localDatabase';

/** Accounts whose data must disappear from this browser. It survives a closed tab, so nothing stays half done. */
const PENDING_KEY = 'vorkei_wipe_pending';

function readPending(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(PENDING_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(name => typeof name === 'string') : [];
  } catch {
    return [];
  }
}

function writePending(names: string[]): void {
  try {
    if (names.length > 0) window.localStorage.setItem(PENDING_KEY, JSON.stringify(names));
    else window.localStorage.removeItem(PENDING_KEY);
  } catch {
    /* a full or disabled storage: the deletion below still runs once */
  }
}

/** Keys look like `vorkei_<what>::<database>` or `vorkei_<what>::<database>::<project>`. */
function removeKeys(storage: Storage, owner: string): void {
  for (const key of Object.keys(storage)) {
    if (key.startsWith('vorkei') && key.split('::')[1] === owner) storage.removeItem(key);
  }
}

/** Deletes everything this browser keeps about an account. It can be repeated safely. */
export async function wipeAccount(databaseName: string): Promise<void> {
  // Space first: a full storage could refuse even the small note about the pending deletion.
  removeKeys(window.localStorage, databaseName);
  writePending([...new Set([...readPending(), databaseName])]);
  removeKeys(window.sessionStorage, databaseName.replace(/^vorkei-account-/, ''));
  await deleteLocalDatabase(databaseName);
  removeKeys(window.localStorage, databaseName);
  writePending(readPending().filter(name => name !== databaseName));
}

/** Finishes deletions that a closed tab interrupted. */
export async function finishPendingWipes(): Promise<void> {
  if (typeof window === 'undefined') return;
  for (const name of readPending()) {
    await wipeAccount(name).catch(err => {
      console.warn('Dáta odhláseného účtu sa vymažú pri ďalšom spustení:', errorKind(err));
    });
  }
}
