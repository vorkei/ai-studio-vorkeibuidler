import { TimerData } from "../types";

const INITIAL_TIME = 25 * 60; // 25 minutes in seconds

const initialTimerData: TimerData = {
  initialTime: INITIAL_TIME,
  currentTime: INITIAL_TIME,
  state: "idle",
};

export const getInitialTimerData = (): TimerData => ({
  ...initialTimerData,
});

export const resetTimerData = (): TimerData => ({
  ...initialTimerData,
});

export const updateTimerData = (
  timerData: TimerData,
  newTime: number
): TimerData => ({
  ...timerData,
  currentTime: newTime,
});

export const updateTimerState = (
  timerData: TimerData,
  newState: TimerData["state"]
): TimerData => ({
  ...timerData,
  state: newState,
});