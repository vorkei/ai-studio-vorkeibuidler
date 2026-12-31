import { uid } from '../../lib/utils';
import { closeEditor } from './content';
import type { InterfaceSlice, Slice } from './types';

export const createInterfaceSlice: Slice<InterfaceSlice> = (set, get) => ({
  mode: 'home',
  tab: 'preview',
  edTab: 'preview',
  titleEditing: false,
  toasts: [],
  settingsOpen: false,
  mobileSidebarOpen: false,

  setMode: mode => set({ mode }),

  setTab: tab => set({ tab }),

  setEdTab: edTab => set({ edTab }),

  setTitleEditing: titleEditing => set({ titleEditing }),

  setSettingsOpen: settingsOpen => set({ settingsOpen }),

  setMobileSidebarOpen: mobileSidebarOpen => set({ mobileSidebarOpen }),

  goHome: () => {
    if (!closeEditor(get())) return;
    set({ mode: 'home', mobileSidebarOpen: false });
  },

  goEditor: () => {
    if (!closeEditor(get())) return;
    set({ mode: 'editor', mobileSidebarOpen: false });
  },

  goAccount: () => {
    if (!closeEditor(get())) return;
    set({ mode: 'account', mobileSidebarOpen: false });
  },

  toast: (msg, kind = 'ok') => {
    const id = uid();
    set(state => ({ toasts: [...state.toasts, { id, msg, kind }] }));
    window.setTimeout(() => get().dismissToast(id), 2800);
  },

  dismissToast: id => set(state => ({ toasts: state.toasts.filter(item => item.id !== id) })),
});
