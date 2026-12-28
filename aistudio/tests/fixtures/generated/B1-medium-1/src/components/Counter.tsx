import { CounterProps } from '../types';

export const Counter = ({ count, label }: CounterProps): JSX.Element => (
  <div className="counter">
    <span className="counter__label" aria-label={label}>
      {label}:
    </span>
    <span className="counter__value" aria-live="polite">
      {count}
    </span>
  </div>
);