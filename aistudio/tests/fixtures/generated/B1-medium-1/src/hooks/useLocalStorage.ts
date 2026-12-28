import { useState, useEffect } from 'react';
import { LocalStorageKey, LocalStorageReturn } from '../types';

export const useLocalStorage = <T>(key: LocalStorageKey, initialValue: T): LocalStorageReturn<T> => {
  const [storedValue, setStoredValue] = useState<T | null>(() => {
    try {
      const item = localStorage.getItem(key);
      return item ? JSON.parse(item) : initialValue;
    } catch {
      return initialValue;
    }
  });

  const setValue = (newValue: T): void => {
    try {
      setStoredValue(newValue);
      localStorage.setItem(key, JSON.stringify(newValue));
    } catch {
      console.error('Failed to save to localStorage');
    }
  };

  const removeValue = (): void => {
    try {
      localStorage.removeItem(key);
      setStoredValue(null);
    } catch {
      console.error('Failed to remove from localStorage');
    }
  };

  useEffect(() => {
    const handleStorageChange = (e: StorageEvent): void => {
      if (e.key === key) {
        try {
          setStoredValue(e.newValue ? JSON.parse(e.newValue) : null);
        } catch {
          setStoredValue(null);
        }
      }
    };

    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, [key]);

  return {
    value: storedValue,
    setValue,
    removeValue,
  };
};