import { useRef, useState, useTransition } from "react";

// Sign-in precedes a user or space query scope. Keep only an in-flight guard,
// never a copy of the credentials or the OTP in shared query state.
export function useAuthAction() {
  const [running, start] = useTransition();
  const lock = useRef(false);
  const [entering, setEntering] = useState(false);
  function run(action: () => Promise<void>) {
    if (lock.current || entering) return;
    lock.current = true;
    start(async () => {
      try {
        await action();
      } finally {
        lock.current = false;
      }
    });
  }
  return { pending: running || entering, run, enter: () => setEntering(true) };
}
