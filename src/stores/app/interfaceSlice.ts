import { now, uid } from '../../lib/utils';
import { closeEditor } from './content';
import type { InterfaceSlice, Slice } from './types';

export const createInterfaceSlice: Slice<InterfaceSlice> = (set, get) => ({
  mode: 'home',
  mview: 'chat',
  tab: 'preview',
  edTab: 'preview',
  titleEditing: false,
  console: [],
  toasts: [],
  settingsOpen: false,
  mobileSidebarOpen: false,

  setMode: m => {
    if (typeof document !== 'undefined') document.body.dataset.mode = m;
    set({ mode: m });
  },

  setMview: v => {
    if (typeof document !== 'undefined') document.body.dataset.view = v;
    set({ mview: v });
  },

  setTab: tab => set({ tab }),

  setEdTab: edTab => set({ edTab }),

  setTitleEditing: titleEditing => set({ titleEditing }),

  setSettingsOpen: settingsOpen => set({ settingsOpen }),

  setMobileSidebarOpen: mobileSidebarOpen => set({ mobileSidebarOpen }),

  goHome: () => {
    if (!closeEditor(get())) return;
    if (typeof document !== 'undefined') document.body.dataset.mode = 'home';
    set({ mode: 'home', mobileSidebarOpen: false });
  },

  goEditor: () => {
    if (!closeEditor(get())) return;
    if (typeof document !== 'undefined') document.body.dataset.mode = 'editor';
    set({ mode: 'editor', mobileSidebarOpen: false });
  },

  goAccount: () => {
    if (!closeEditor(get())) return;
    if (typeof document !== 'undefined') document.body.dataset.mode = 'account';
    set({ mode: 'account', mobileSidebarOpen: false });
  },

  log: (txt, cls = 'info') => {
    set(state => ({
      console: [...state.console.slice(-99), { t: now(), txt, cls }],
    }));
  },

  toast: (msg, kind = 'ok') => {
    const id = uid();
    set(state => ({ toasts: [...state.toasts, { id, msg, kind }] }));
    window.setTimeout(() => get().dismissToast(id), 2800);
  },

  dismissToast: id => set(state => ({ toasts: state.toasts.filter(item => item.id !== id) })),
});
