import { usePomodoro } from './hooks/usePomodoro';
import { DEFAULT_POMODORO_CONFIG } from './data/pomodoro';
import { TimerDisplay } from './components/TimerDisplay';
import { ControlButtons } from './components/ControlButtons';
import { Counter } from './components/Counter';
import { AppLayout } from './components/AppLayout';

const App = (): JSX.Element => {
  const { state, timeRemaining, completedCycles, start, pause, reset } = usePomodoro(
    DEFAULT_POMODORO_CONFIG
  );

  return (
    <AppLayout>
      <section className="pomodoro">
        <TimerDisplay timeInSeconds={timeRemaining} />
        <ControlButtons
          state={state}
          onStart={start}
          onPause={pause}
          onReset={reset}
        />
        <Counter count={completedCycles} label="Dokončené cykly" />
      </section>
    </AppLayout>
  );
};

export default App;