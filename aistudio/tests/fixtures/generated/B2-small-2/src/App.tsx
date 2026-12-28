import { usePomodoro } from "./hooks/usePomodoro";
import { TimerDisplay } from "./components/TimerDisplay";
import { ControlButtons } from "./components/ControlButtons";
import { CycleCounter } from "./components/CycleCounter";
import { AppLayout } from "./components/AppLayout";

function App() {
  const {
    timer: { currentTime, state },
    completedCycles,
    handleStart,
    handlePause,
    handleReset,
  } = usePomodoro();

  return (
    <AppLayout>
      <section className="app-section" aria-labelledby="timer-heading">
        <h2 id="timer-heading" className="visually-hidden">Pomodoro časovač</h2>
        <TimerDisplay time={currentTime} state={state} />
        <ControlButtons
          onStart={handleStart}
          onPause={handlePause}
          onReset={handleReset}
          isRunning={state === "running"}
          isPaused={state === "paused"}
        />
      </section>

      <CycleCounter count={completedCycles} />
    </AppLayout>
  );
}

export default App;