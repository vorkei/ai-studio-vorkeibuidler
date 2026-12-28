import { AppShell } from "./components/AppShell";
import { usePomodoro } from "./hooks/usePomodoro";

export default function App(): JSX.Element {
  const { remainingSeconds, status, completedCycles, start, pause, reset } =
    usePomodoro();

  return (
    <AppShell
      remainingSeconds={remainingSeconds}
      status={status}
      completedCycles={completedCycles}
      start={start}
      pause={pause}
      reset={reset}
    />
  );
}
