import { useEffect, useReducer } from "react";
import { TimerData, TimerAction } from "../types";
import { resetTimerData, updateTimerData, updateTimerState } from "../data/timerData";

const initialState: TimerData = resetTimerData();

function timerReducer(state: TimerData, action: TimerAction): TimerData {
  switch (action.type) {
    case "START":
      return updateTimerState(state, "running");
    case "PAUSE":
      return updateTimerState(state, "paused");
    case "RESET":
      return resetTimerData();
    case "TICK":
      return updateTimerData(state, action.payload);
    default:
      return state;
  }
}

export function useTimer(initialTime: number = 25 * 60): TimerData {
  const [timerData, dispatch] = useReducer(timerReducer, {
    ...initialState,
    initialTime,
    currentTime: initialTime,
  });

  useEffect(() => {
    let intervalId: NodeJS.Timeout;

    if (timerData.state === "running") {
      intervalId = setInterval(() => {
        dispatch({
          type: "TICK",
          payload: timerData.currentTime - 1,
        });
      }, 1000);
    }

    return () => {
      if (intervalId) {
        clearInterval(intervalId);
      }
    };
  }, [timerData.state, timerData.currentTime]);

  return timerData;
}