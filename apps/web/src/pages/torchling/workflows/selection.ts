import { useSyncExternalStore } from "react";

type Scope = { uid: string; teamId: string; spaceId: string };
const event = "torchling:workflow-focus";
const keyFor = ({ uid, teamId, spaceId }: Scope) =>
  "workflow-focus/" + JSON.stringify([uid, teamId, spaceId]);
const memory = new Map<string, string>();

// Only opaque identifiers cross tabs. Resolve the node and version from the authorized snapshot.
export function focusWorkflowTask(scope: Scope, taskId: string) {
  const key = keyFor(scope);
  try {
    window.localStorage.setItem(key, taskId);
    memory.delete(key);
  } catch {
    memory.set(key, taskId);
  }
  window.dispatchEvent(new Event(event));
}
function subscribe(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener(event, update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener(event, update);
  };
}
export function useWorkflowFocus(scope: Scope) {
  const key = keyFor(scope);
  return useSyncExternalStore(
    subscribe,
    () => {
      try {
        return memory.get(key) ?? window.localStorage.getItem(key) ?? "";
      } catch {
        return memory.get(key) ?? "";
      }
    },
    () => "",
  );
}
