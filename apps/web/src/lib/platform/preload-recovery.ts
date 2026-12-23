import type { ComponentType } from "react";
import { lazy, useLayoutEffect, useState } from "react";

import { connectPreloadSnapshot, recoverChunkError } from "./preload-guard";

export { recoveringByReload, recoveryReload } from "./preload-guard";

let restoredState: Record<string, unknown> = {};
const overlayState: Record<string, unknown> = {};

export function restorePreloadSnapshot(holdsWork: () => boolean) {
  restoredState = connectPreloadSnapshot(() => overlayState, holdsWork);
}
/** Opt in read-only overlay state, never create or confirmation dialogs. */
export function usePreloadRecoveryState<T>(key: string, initial: T) {
  const state = useState<T>(() => (key in restoredState ? (restoredState[key] as T) : initial));
  const [value] = state;
  useLayoutEffect(() => {
    delete restoredState[key];
    overlayState[key] = value;
    return () => {
      delete overlayState[key];
    };
  }, [key, value]);
  return state;
}

export async function importChunk<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    recoverChunkError(error);
    throw error;
  }
}
export function lazyComponent<Props>(load: () => Promise<ComponentType<Props>>) {
  return lazy(() => importChunk(load).then((component) => ({ default: component })));
}
