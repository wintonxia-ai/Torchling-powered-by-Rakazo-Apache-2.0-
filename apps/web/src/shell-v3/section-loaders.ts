import { sharedChunk } from "../lib/platform/preload-recovery";
import type { Section } from "./registry";
import { navigation } from "./registry";

const services = sharedChunk(() => import("./Services").then((m) => m.Services));
const connected = sharedChunk(() => import("./Connected").then((m) => m.Connected));
export const spaceModules = sharedChunk(() =>
  import("../pages/torchling/SpaceModules").then((m) => m.SpaceModules),
);
export const sectionLoaders = {
  liveMeetings: sharedChunk(() =>
    import("../pages/torchling/live-meetings/LiveMeetingRoomPage").then(
      (m) => m.LiveMeetingRoomPage,
    ),
  ),
  messages: sharedChunk(() => import("./Messages").then((m) => m.Messages)),
  workbench: sharedChunk(() => import("../pages/Shell").then((m) => m.ShellPage)),
  tasks: services,
  calendar: connected,
  mail: connected,
  org: sharedChunk(() => import("./Organization").then((m) => m.Organization)),
  space: sharedChunk(() => import("./SpaceMatrix").then((m) => m.SpaceMatrix)),
  capability: services,
  manage: sharedChunk(() => import("./ManageConsole").then((m) => m.ManageConsole)),
} satisfies Record<Section | "liveMeetings", unknown>;

type Load = () => Promise<unknown>;
export function preloadSection(id: Section) {
  return sectionLoaders[id]().catch(() => {
    // sharedChunk invoked recovery. A later intent or the route can retry.
  });
}

function idle(run: () => void, slow: boolean) {
  if (!slow && window.requestIdleCallback) {
    const id = window.requestIdleCallback(run, { timeout: 2000 });
    return () => window.cancelIdleCallback?.(id);
  }
  const timer = window.setTimeout(run, slow ? 2500 : 150);
  return () => window.clearTimeout(timer);
}

// The limit spans consecutive navigation effects. Never hold an interactive import behind idle work.
const warming = new Set<Promise<unknown>>();
export function warmSections(route: string, manage: boolean) {
  const visible = navigation.filter(([id]) => id !== "manage" || manage);
  const [section, tab] = route.split("/");
  const selected = visible.find(([id]) => id === section)?.[0];
  const current =
    selected === "space" && ["board", "artifacts", "knowledge", "usage"].includes(tab ?? "")
      ? spaceModules
      : selected
        ? sectionLoaders[selected]
        : undefined;
  const queue = new Set<Load>(visible.map(([id]) => sectionLoaders[id]));
  if (current) queue.delete(current);
  const network = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  const slow = network?.effectiveType === "3g";
  const limit = slow ? 1 : 2;
  let stopped = false;
  let cancel: (() => void) | undefined;
  function schedule() {
    if (stopped || !queue.size || cancel) return;
    cancel = idle(() => {
      cancel = undefined;
      if (stopped) return;
      for (const load of queue) {
        if (warming.size >= limit) break;
        queue.delete(load);
        const task = load();
        warming.add(task);
        const settle = () => {
          warming.delete(task);
          schedule();
        };
        void task.then(settle, settle);
      }
      if (queue.size && warming.size >= limit) void Promise.race(warming).then(schedule, schedule);
    }, slow);
  }
  const start = () => {
    if (network?.saveData || network?.effectiveType?.endsWith("2g") || !navigator.onLine) return;
    schedule();
  };
  if (current)
    void current().then(start, () => {
      /* Recovery owns the failed foreground chunk. */
    });
  else start();
  return () => {
    stopped = true;
    cancel?.();
  };
}
