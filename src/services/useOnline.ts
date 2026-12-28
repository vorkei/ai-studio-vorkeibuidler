import { useEffect, useState } from 'react';

export function useOnline(): boolean {
  const getCurrent = () =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  const [online, setOnline] = useState<boolean>(getCurrent);

  useEffect(() => {
    const sync = () => setOnline(getCurrent());
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);

  return online;
}
