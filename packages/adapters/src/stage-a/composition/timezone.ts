import { abortableDelay } from "@rakazo/core";
import type { PhaseOneServices } from "./mount.js";

// Only serialize the optional first device timezone write. Never queue user
// commands behind other turns, retry them, or cache an authorization decision.
export function timezoneGate() {
  const reading = new Map<string, number>();
  const adopting = new Set<string>();
  const wrap =
    (resolve: PhaseOneServices["resolveTurn"]): PhaseOneServices["resolveTurn"] =>
    async (...args) => {
      const [{ userId }, , , signal] = args;
      while (!signal.aborted && adopting.has(userId)) await abortableDelay(20, signal);
      signal.throwIfAborted();
      reading.set(userId, (reading.get(userId) ?? 0) + 1);
      let released = false;
      const leave = () => {
        if (released) return;
        released = true;
        const remaining = (reading.get(userId) ?? 1) - 1;
        if (remaining) reading.set(userId, remaining);
        else reading.delete(userId);
      };
      try {
        const turn = await resolve(...args);
        return {
          ...turn,
          async release() {
            try {
              await turn.release?.();
            } finally {
              leave();
            }
          },
        };
      } catch (error) {
        leave();
        throw error;
      }
    };
  const adopt = async (user: string, signal: AbortSignal, write: () => Promise<void>) => {
    while (!signal.aborted && (reading.has(user) || adopting.has(user)))
      await abortableDelay(20, signal);
    signal.throwIfAborted();
    adopting.add(user);
    try {
      await write();
    } finally {
      adopting.delete(user);
    }
  };
  return { wrap, adopt };
}
