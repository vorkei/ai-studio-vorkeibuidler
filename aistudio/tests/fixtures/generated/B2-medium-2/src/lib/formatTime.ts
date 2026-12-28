export function formatTime(minutes: number, seconds: number): string {
  const formattedMinutes = String(minutes).padStart(2, '0');
  const formattedSeconds = String(seconds).padStart(2, '0');
  return `${formattedMinutes}:${formattedSeconds}`;
}

export function formatMinutes(seconds: number): string {
  return String(Math.floor(seconds / 60)).padStart(2, '0');
}

export function formatSeconds(seconds: number): string {
  return String(seconds % 60).padStart(2, '0');
}