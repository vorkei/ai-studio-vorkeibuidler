import { useState } from "react";

export const useCounter = () => {
  const [count, setCount] = useState(0);

  const incrementCounter = () => {
    setCount((prev) => prev + 1);
  };

  const resetCounter = () => {
    setCount(0);
  };

  return {
    count,
    incrementCounter,
    resetCounter,
  };
};