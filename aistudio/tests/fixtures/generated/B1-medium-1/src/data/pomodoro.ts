import { PomodoroConfig } from '../types';

export const DEFAULT_POMODORO_CONFIG: PomodoroConfig = {
  workDuration: 25 * 60,
  shortBreakDuration: 5 * 60,
  longBreakDuration: 15 * 60,
  cyclesBeforeLongBreak: 4,
};

export const POMODORO_STORAGE_KEY = 'pomodoroConfig';

export const getPomodoroConfig = (): PomodoroConfig => {
  const storedConfig = localStorage.getItem(POMODORO_STORAGE_KEY);
  if (storedConfig) {
    try {
      const parsed = JSON.parse(storedConfig) as Partial<PomodoroConfig>;
      return {
        ...DEFAULT_POMODORO_CONFIG,
        ...parsed,
      };
    } catch {
      return DEFAULT_POMODORO_CONFIG;
    }
  }
  return DEFAULT_POMODORO_CONFIG;
};

export const savePomodoroConfig = (config: PomodoroConfig): void => {
  localStorage.setItem(POMODORO_STORAGE_KEY, JSON.stringify(config));
};