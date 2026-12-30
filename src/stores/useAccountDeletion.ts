import { create } from 'zustand';
import { errorKind } from '../../shared/errorKind';
import type { AccountToDelete } from '../services/account';

interface AccountDeletionState {
  step: 'idle' | 'running' | 'failed';
  start: () => Promise<void>;
}

let target: AccountToDelete | null = null;

/** Outside the account page, because the page disappears together with the account. */
export const useAccountDeletion = create<AccountDeletionState>((set, get) => ({
  step: 'idle',

  start: async () => {
    if (get().step === 'running') return;
    set({ step: 'running' });
    try {
      const { accountToDelete, deleteAccount } = await import('../services/account');
      target ??= accountToDelete();
      if (!target) throw new Error('Účet nie je prihlásený.');
      await deleteAccount(target);
      target = null;
      set({ step: 'idle' });
    } catch (err) {
      console.warn('Zmazanie účtu sa nedokončilo:', errorKind(err));
      set({ step: 'failed' });
    }
  },
}));
