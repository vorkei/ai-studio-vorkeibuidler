import { useEffect, type Dispatch, type SetStateAction } from 'react';

/** Ctrl+P opens the quick switcher and Ctrl+S saves the edited code as a version. */
export function useEditorKeys(
  hasUnsaved: boolean,
  save: () => unknown,
  setSwitcherOpen: Dispatch<SetStateAction<boolean>>,
): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      const key = e.key.toLowerCase();
      if (key === 'p') {
        e.preventDefault();
        setSwitcherOpen(open => !open);
      }
      if (key === 's' && hasUnsaved) {
        e.preventDefault();
        save();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [hasUnsaved, save, setSwitcherOpen]);
}
