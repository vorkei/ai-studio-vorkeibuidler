import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { expect, it } from 'vitest';
import { TopBar } from '../../src/components/TopBar';
import { useStore } from '../../src/stores/useAppStore';

it('gives conflicts their own row and asks before discarding code', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const before = useStore.getState();
  try {
    useStore.setState({saveStatus:'conflict',codeDraftDirty:true});
    flushSync(() => root.render(<TopBar />));
    const row = host.querySelector('.save-indicator.expanded')!;
    expect.soft(row.parentElement === host).toBe(true);
    flushSync(() => row.querySelector('button')!.click());
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Načítať a zahodiť');
  } finally {
    root.unmount();
    host.remove();
    useStore.setState(before);
  }
});
