import { STORAGE_KEY } from "../types";

export function loadCompletedCycles(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return 0;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function saveCompletedCycles(cycles: number): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(cycles));
  } catch {
    // localStorage môže byť nedostupný (súkromný režim) — ticho ignorujeme
  }
}
