import { useTimer } from "./hooks/useTimer";
import { useCounter } from "./hooks/useCounter";
import TimerDisplay from "./components/TimerDisplay";
import TimerControls from "./components/TimerControls";
import CounterDisplay from "./components/CounterDisplay";
import Layout from "./components/Layout";
import { formatTime } from "./data/timerData";
import { TimerAction } from "./types";

const App = () => {
  const {
    time,
    formattedTime,
    state,
    startTimer,
    pauseTimer,
    resetTimer,
  } = useTimer();

  const { count, incrementCounter, resetCounter } = useCounter();

  const handleTimerAction = (action: TimerAction) => {
    switch (action) {
      case "start":
        if (time === 0) {
          resetTimer();
        }
        startTimer();
        break;
      case "pause":
        pauseTimer();
        break;
      case "reset":
        resetTimer();
        resetCounter();
        break;
      default:
        break;
    }
  };

  const handleTimerCompletion = () => {
    if (time === 0 && state === "idle") {
      incrementCounter();
    }
  };

  // Handle timer completion effect
  import { useEffect } from "react";
  useEffect(() => {
    handleTimerCompletion();
  }, [time, state]);

  return (
    <Layout>
      <section className="app-content">
        <TimerDisplay time={formattedTime} state={state} />
        <TimerControls onAction={handleTimerAction} state={state} />
        <CounterDisplay count={count} />
      </section>
    </Layout>
  );
};

export default App;