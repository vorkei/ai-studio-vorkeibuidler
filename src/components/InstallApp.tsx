import { useState } from 'react';
import { Download } from 'lucide-react';
import { useInstall } from '../services/install';
import { useStore } from '../stores/useAppStore';
import { Button, Dialog, Notice } from './ui';

const ICON = <Download className="w-4 h-4" aria-hidden="true" />;

/** Installing the app: one offer after the first created app, later a quiet button in the menu. */
export function InstallApp({ variant }: { variant: 'offer' | 'button' }) {
  const hasApp = useStore(s => s.snapshots.length > 0 && !s.generating);
  const { available, first, hideFirst, direct, install, guide } = useInstall(hasApp);
  const [guideOpen, setGuideOpen] = useState(false);

  const start = () => {
    hideFirst();
    if (direct) void install();
    else setGuideOpen(true);
  };

  return (
    <>
      {variant === 'offer' && first && (
        <div className="px-3 sm:px-4 pb-3">
          <Notice
            tone="info"
            onClose={hideFirst}
            closeLabel="Teraz neinštalovať"
            actions={
              <Button icon={ICON} onClick={start}>
                {direct ? 'Nainštalovať' : 'Ukázať ako'}
              </Button>
            }
          >
            Prvá aplikácia je hotová. Pridaj si VORKEI na plochu a otvoríš ho jedným ťuknutím aj bez internetu.
          </Notice>
        </div>
      )}
      {variant === 'button' && available && (
        <Button className="w-full" icon={ICON} onClick={start}>
          Nainštalovať VORKEI
        </Button>
      )}
      <Dialog
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        title="Pridať VORKEI na plochu"
        description={guide.where}
        width="sm"
        footer={
          <Button variant="primary" onClick={() => setGuideOpen(false)}>
            Rozumiem
          </Button>
        }
      >
        <ol className="space-y-2 text-ui">
          {guide.steps.map((step, i) => (
            <li key={step} className="flex items-baseline gap-3 rounded-md border border-line bg-surface p-3">
              <span className="text-muted tabular-nums" aria-hidden="true">
                {i + 1}
              </span>
              {step}
            </li>
          ))}
        </ol>
      </Dialog>
    </>
  );
}
