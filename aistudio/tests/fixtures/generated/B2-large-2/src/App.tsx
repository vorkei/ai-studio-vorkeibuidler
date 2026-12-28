import { usePomodoro } from "./hooks/usePomodoro";
import { TimerDisplay } from "./components/TimerDisplay";
import { Controls } from "./components/Controls";
import { CycleCounter } from "./components/CycleCounter";

export default function App() {
  const { remainingSeconds, status, completedCycles, start, pause, reset } =
    usePomodoro();

  return (
    <div className="app">
      <header className="app__header">
        <h1 className="app__title">Pomodoro časovač</h1>
        <p className="app__subtitle">25-minútové sústredenie, jeden cyklus za druhým</p>
      </header>
      <main className="app__main">
        <TimerDisplay remainingSeconds={remainingSeconds} status={status} />
        <Controls
          status={status}
          start={start}
          pause={pause}
          reset={reset}
        />
        <CycleCounter completedCycles={completedCycles} />
      </main>
      <footer className="app__footer">
        <p>Technika Pomodoro — 25 minút práce, potom krátka prestávka.</p>
      </footer>
    </div>
  );
}
