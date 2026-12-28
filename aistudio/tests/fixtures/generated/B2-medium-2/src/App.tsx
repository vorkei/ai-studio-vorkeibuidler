import { usePomodoro } from './hooks/usePomodoro';
import { TimerDisplay } from './components/TimerDisplay';
import { ControlButtons } from './components/ControlButtons';
import { CycleCounter } from './components/CycleCounter';
import { INITIAL_POMODORO_STATE } from './data/pomodoro';

export default function App() {
  const { state, start, pause, reset } = usePomodoro(INITIAL_POMODORO_STATE);

  return (
    <div className="app">
      <header className="app-header">
        <h1>Pomodoro Časovač</h1>
      </header>
      <main className="app-main">
        <section className="timer-section" aria-labelledby="timer-heading">
          <h2 id="timer-heading" className="visually-hidden">
            Časovač
          </h2>
          <TimerDisplay minutes={state.minutes} seconds={state.seconds} />
          <ControlButtons
            status={state.status}
            onStart={start}
            onPause={pause}
            onReset={reset}
          />
        </section>
        <CycleCounter count={state.cyclesCompleted} />
      </main>
      <footer className="app-footer">
        <p>Technika Pomodoro: 25 minút práce, 5 minút prestávky</p>
      </footer>
    </div>
  );
}