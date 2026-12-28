export function formatTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return `${mm}:${ss}`;
}

export function formatCycles(count: number): string {
  return new Intl.PluralRules("sk", { type: "cardinal" }).select(count) === "one"
    ? `${count} dokončený cyklus`
    : count > 1 && count < 5
      ? `${count} dokončené cykly`
      : `${count} dokončených cyklov`;
}
