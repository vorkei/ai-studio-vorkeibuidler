import type { ReactNode } from "react";
import { CycleCounter } from "./CycleCounter";
import { Controls } from "./Controls";
import { TimerDisplay } from "./TimerDisplay";
import type { UsePomodoroResult } from "../hooks/usePomodoro";

type PomodoroActions = Pick<UsePomodoroResult, "start" | "pause" | "reset">;

interface AppShellProps extends PomodoroActions {
  remainingSeconds: number;
  status: UsePomodoroResult["status"];
  completedCycles: number;
  children?: ReactNode;
}

export function AppShell({
  remainingSeconds,
  status,
  completedCycles,
  start,
  pause,
  reset,
  children,
}: AppShellProps): JSX.Element {
  return (
    <div className="app-shell">
      <header className="app-shell__header">
        <h1 className="app-shell__title">Pomodoro časovač</h1>
        <p className="app-shell__subtitle">25 minút sústredenia</p>
      </header>
      <main className="app-shell__main">
        <TimerDisplay remainingSeconds={remainingSeconds} status={status} />
        <Controls status={status} onStart={start} onPause={pause} onReset={reset} />
        <CycleCounter completedCycles={completedCycles} />
        {children}
      </main>
      <footer className="app-shell__footer">
        <p>Vyber si úlohu a sústreď sa 25 minút.</p>
      </footer>
    </div>
  );
}
