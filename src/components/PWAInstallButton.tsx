import { useEffect, useState } from 'react';
import { Download, PlusSquare, Share } from 'lucide-react';
import { MobileBottomSheet } from './MobileBottomSheet';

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
 * and a concise iOS Safari "Add to Home Screen" guide inside MobileBottomSheet.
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

  return (
    <>
      {variant === 'sidebar' ? (
        <button
          type="button"
          onClick={handleClick}
          className="w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)] text-[12.5px] font-medium text-[var(--text)] transition-colors whitespace-nowrap"
        >
          <Download className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
          <span className="truncate">{label}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          aria-label={label}
          title={label}
          className="vk-circle-btn md:w-auto md:px-3 md:rounded-[999px] gap-1.5 text-[12px] font-medium whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" aria-hidden="true" />
          <span className="hidden md:inline">{isInstallable ? 'Inštalovať' : 'Na plochu'}</span>
        </button>
      )}

      <MobileBottomSheet
        open={iosGuideOpen}
        onClose={() => setIosGuideOpen(false)}
        title="Pridať VORKEI na plochu (iOS)"
      >
        <div className="space-y-3 text-[13px] text-[var(--text)] leading-relaxed">
          <p className="text-[var(--muted)]">
            V Safari na iPhone alebo iPade nainštaluješ VORKEI v dvoch krátkych krokoch:
          </p>
          <ol className="space-y-2.5">
            <li className="flex items-start gap-3 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-3">
              <Share className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                1. Klepni na tlačidlo <strong className="text-[var(--text)]">Zdieľať</strong> v dolnej lište Safari.
              </span>
            </li>
            <li className="flex items-start gap-3 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-3">
              <PlusSquare className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                2. Posuň nižšie a zvoľ <strong className="text-[var(--text)]">Pridať na plochu</strong>.
              </span>
            </li>
          </ol>
          <button
            type="button"
            onClick={() => setIosGuideOpen(false)}
            className="w-full min-h-[44px] rounded-[999px] bg-[var(--accent)] hover:brightness-110 text-[var(--accent-ink)] text-[13px] font-semibold transition"
          >
            Rozumiem
          </button>
        </div>
      </MobileBottomSheet>
    </>
  );
}
