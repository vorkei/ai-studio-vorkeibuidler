import { useEffect, useState } from 'react';
import { Download, PlusSquare, Share } from 'lucide-react';
import { Button, Dialog, IconButton } from './ui';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent.toLowerCase();
  return /iphone|ipad|ipod/.test(ua);
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(isStandaloneMode);
  const [isIOS] = useState<boolean>(isIOSDevice);

  useEffect(() => {
    setIsInstalled(isStandaloneMode());

    const mq = window.matchMedia?.('(display-mode: standalone)');
    const onDisplayChange = () => setIsInstalled(isStandaloneMode());
    mq?.addEventListener?.('change', onDisplayChange);

    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);

    return () => {
      mq?.removeEventListener?.('change', onDisplayChange);
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const install = async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'topbar';
}

/**
 * Non-intrusive PWA install action supporting Chromium beforeinstallprompt
 * and a concise iOS Safari "Add to Home Screen" guide in a window.
 * Hidden automatically when already running in standalone mode.
 */
export function PWAInstallButton({ variant = 'sidebar' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [iosGuideOpen, setIosGuideOpen] = useState(false);

  if (isInstalled || (!isInstallable && !isIOS)) {
    return null;
  }

  const handleClick = () => {
    if (isInstallable) {
      void install();
    } else if (isIOS) {
      setIosGuideOpen(true);
    }
  };

  const label = isInstallable ? 'Nainštalovať aplikáciu' : 'Pridať na plochu';

  const icon = <Download className="w-4 h-4" aria-hidden="true" />;

  return (
    <>
      {variant === 'sidebar' ? (
        <Button className="w-full" icon={icon} onClick={handleClick}>
          {label}
        </Button>
      ) : (
        <IconButton label={label} onClick={handleClick}>
          {icon}
        </IconButton>
      )}

      <Dialog
        open={iosGuideOpen}
        onClose={() => setIosGuideOpen(false)}
        title="Pridať VORKEI na plochu"
        description="V Safari na iPhone alebo iPade to trvá dva kroky."
        width="sm"
        footer={
          <Button variant="primary" onClick={() => setIosGuideOpen(false)}>
            Rozumiem
          </Button>
        }
      >
        <ol className="space-y-2 text-ui">
          <li className="flex items-start gap-3 rounded-md border border-line bg-surface p-3">
            <Share className="w-4 h-4 text-muted shrink-0 mt-1" aria-hidden="true" />
            <span>
              1. Klepni na tlačidlo <strong>Zdieľať</strong> v lište Safari.
            </span>
          </li>
          <li className="flex items-start gap-3 rounded-md border border-line bg-surface p-3">
            <PlusSquare className="w-4 h-4 text-muted shrink-0 mt-1" aria-hidden="true" />
            <span>
              2. Posuň nižšie a zvoľ <strong>Pridať na plochu</strong>.
            </span>
          </li>
        </ol>
      </Dialog>
    </>
  );
}
