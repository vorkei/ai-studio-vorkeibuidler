import { CounterDisplayProps } from "../types";

const CounterDisplay = ({ count }: CounterDisplayProps) => {
  return (
    <section aria-label="Počítadlo dokončených Pomodoro cyklov">
      <h2 className="counter-title">Počet cyklov</h2>
      <div className="counter-value" aria-live="polite">
        {count}
      </div>
    </section>
  );
};

export default CounterDisplay;