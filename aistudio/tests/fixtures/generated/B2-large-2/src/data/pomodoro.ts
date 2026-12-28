import { POMODORO_DURATION_SECONDS, type PomodoroState } from "../types";

export const STORAGE_KEY = "pomodoro-casovac-state-v1";

export function createInitialState(): PomodoroState {
  return {
    remainingSeconds: POMODORO_DURATION_SECONDS,
    status: "idle",
    completedCycles: 0,
  };
}

export function loadState(): PomodoroState | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PomodoroState>;
    if (
      typeof parsed.remainingSeconds !== "number" ||
      typeof parsed.completedCycles !== "number" ||
      typeof parsed.status !== "string"
    ) {
      return null;
    }
    return {
      remainingSeconds: Math.min(
        Math.max(0, Math.floor(parsed.remainingSeconds)),
        POMODORO_DURATION_SECONDS
      ),
      status: parsed.status as PomodoroState["status"],
      completedCycles: Math.max(0, Math.floor(parsed.completedCycles)),
    };
  } catch {
    return null;
  }
}

export function saveState(state: PomodoroState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // localStorage môže byť nedostupný — stav sa neuloží, aplikácia pokračuje
  }
}
