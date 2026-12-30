import { useEffect, useState, useSyncExternalStore } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type InstallPlatform = 'iphone' | 'ipad' | 'android' | 'mac-safari' | 'desktop' | 'unsupported';

/** An iPad says that it is a Mac, only the touch screen gives it away. */
export function installPlatform(ua: string, touchPoints: number): InstallPlatform {
  if (/iphone|ipod/i.test(ua)) return 'iphone';
  if (/ipad/i.test(ua) || (/macintosh/i.test(ua) && touchPoints > 1)) return 'ipad';
  if (/android/i.test(ua)) return 'android';
  if (/firefox/i.test(ua)) return 'unsupported';
  if (/macintosh/i.test(ua) && /safari/i.test(ua) && !/chrome|chromium|edg/i.test(ua)) return 'mac-safari';
  return 'desktop';
}

export const INSTALL_STEPS: Record<Exclude<InstallPlatform, 'unsupported'>, { where: string; steps: string[] }> = {
  iphone: {
    where: 'Na iPhone to trvá dva kroky.',
    steps: ['Ťukni na Zdieľať, štvorec so šípkou nahor.', 'Posuň nižšie a vyber Pridať na plochu.'],
  },
  ipad: {
    where: 'Na iPade to trvá dva kroky.',
    steps: ['Ťukni na Zdieľať vpravo hore, štvorec so šípkou nahor.', 'Vyber Pridať na plochu.'],
  },
  android: {
    where: 'Na Androide to trvá dva kroky.',
    steps: ['Otvor ponuku prehliadača, tri bodky.', 'Vyber Inštalovať aplikáciu alebo Pridať na plochu.'],
  },
  'mac-safari': {
    where: 'V Safari na Macu to trvá dva kroky.',
    steps: ['V hornej lište otvor Súbor.', 'Vyber Pridať do Docku.'],
  },
  desktop: {
    where: 'V Chrome alebo Edge to trvá dva kroky.',
    steps: ['Na konci riadka s adresou stlač ikonu inštalácie.', 'Potvrď Inštalovať.'],
  },
};

const OFFERED_KEY = 'vorkei-install-offered';

let prompt: BeforeInstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The browser offers the installation right after the start, long before anybody asks for it. */
export function listenForInstall(): void {
  installed =
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    prompt = event as BeforeInstallPromptEvent;
    changed();
  });
  window.addEventListener('appinstalled', () => {
    prompt = null;
    installed = true;
    changed();
  });
}

async function install(): Promise<void> {
  const event = prompt;
  if (!event) return;
  await event.prompt();
  const { outcome } = await event.userChoice;
  // The browser lets one event ask only once.
  prompt = null;
  installed = outcome === 'accepted';
  changed();
}

function wasOffered(): boolean {
  try {
    return localStorage.getItem(OFFERED_KEY) === '1';
  } catch {
    return true;
  }
}

/** `hasApp` says that the person has made an app; before that nothing is offered. */
export function useInstall(hasApp: boolean) {
  const direct = useSyncExternalStore(subscribe, () => prompt !== null);
  const done = useSyncExternalStore(subscribe, () => installed);
  const [platform] = useState(() => installPlatform(navigator.userAgent, navigator.maxTouchPoints));
  const possible = !done && (direct || platform !== 'unsupported');
  const [offered] = useState(wasOffered);
  const [hidden, setHidden] = useState(false);
  const first = possible && hasApp && !offered && !hidden;

  useEffect(() => {
    if (!first) return;
    try {
      localStorage.setItem(OFFERED_KEY, '1');
    } catch {
      /* it will be offered once more */
    }
  }, [first]);

  return {
    /** The quiet button in the menu. */
    available: possible && (hasApp || offered),
    /** The one offer after the first app. */
    first,
    hideFirst: () => setHidden(true),
    direct,
    install,
    guide: INSTALL_STEPS[platform === 'unsupported' ? 'desktop' : platform],
  };
}
