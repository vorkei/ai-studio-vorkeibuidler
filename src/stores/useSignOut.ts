import { create } from 'zustand';
import { downloadUnsentBackup, sendAndListUnsent, signOutAndWipe, type UnsentWork } from '../services/signOut';
import { useStore } from './useAppStore';

interface SignOutState {
  step: 'idle' | 'checking' | 'confirm' | 'leaving';
  unsent: UnsentWork[];
  backupSaved: boolean;
  start: () => Promise<void>;
  cancel: () => void;
  download: () => Promise<void>;
  leave: () => Promise<void>;
}

const idle = { step: 'idle', unsent: [], backupSaved: false } as const;

export const useSignOut = create<SignOutState>((set, get) => ({
  ...idle,
  unsent: [],

  start: async () => {
    if (get().step !== 'idle') return;
    set({ step: 'checking' });
    let unsent: UnsentWork[];
    try {
      unsent = await sendAndListUnsent();
    } catch {
      unsent = [{ title: 'Tento prehliadač', detail: 'nepodarilo sa zistiť, či je všetko odoslané' }];
    }
    if (get().step !== 'checking') return;
    if (unsent.length === 0) await get().leave();
    else set({ step: 'confirm', unsent });
  },

  cancel: () => {
    if (get().step !== 'leaving') set({ ...idle, unsent: [] });
  },

  download: async () => {
    try {
      await downloadUnsentBackup();
      set({ backupSaved: true });
    } catch {
      useStore.getState().toast('Zálohu sa nepodarilo pripraviť. Zatiaľ sa neodhlasuj.', 'err');
    }
  },

  leave: async () => {
    set({ step: 'leaving' });
    try {
      await signOutAndWipe();
    } catch {
      useStore.getState().toast('Odhlásenie sa nedokončilo. Skús to znova.', 'err');
    } finally {
      set({ ...idle, unsent: [] });
    }
  },
}));
