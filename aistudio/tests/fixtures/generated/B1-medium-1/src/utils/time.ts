export const formatTime = (seconds: number): string => {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
};

export const secondsToMinutes = (seconds: number): number => Math.floor(seconds / 60);

export const secondsToRemaining = (seconds: number): number => seconds % 60;

export const isTimeUp = (seconds: number): boolean => seconds <= 0;