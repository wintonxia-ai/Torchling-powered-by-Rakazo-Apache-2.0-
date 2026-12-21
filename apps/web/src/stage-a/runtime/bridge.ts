import type { DesktopBridge } from "@rakazo/contracts/stage-a";

type Action = Parameters<DesktopBridge["windowAction"]>[0];
type Invoke = (
  name: "capabilities" | "window_action" | "show_runtime_status" | "open_pairing",
  args?: { action: Action },
) => Promise<unknown>;
type Host = {
  location: { origin: string };
  self: unknown;
  top: unknown;
  __TAURI_INTERNALS__?: { invoke: Invoke };
};
export function bridge(
  host: Host | undefined = typeof window === "undefined" ? undefined : window,
): DesktopBridge | undefined {
  if (
    !host ||
    host.self !== host.top ||
    host.location.origin !== "http://tauri.localhost" ||
    !host.__TAURI_INTERNALS__
  )
    return;
  const { invoke } = host.__TAURI_INTERNALS__;
  const run = async (
    name: "window_action" | "show_runtime_status" | "open_pairing",
    signal: AbortSignal,
    args?: { action: Action },
  ) => {
    signal.throwIfAborted();
    if ((await invoke(name, args)) !== true) throw Error("桌面操作未完成");
    return true as const;
  };
  return Object.freeze<DesktopBridge>({
    async capabilities(signal) {
      signal.throwIfAborted();
      const result = await invoke("capabilities");
      if (
        !Array.isArray(result) ||
        !result.every((value) =>
          ["window", "paired", "active", "idle", "maximized", "unknown"].includes(value),
        )
      )
        throw Error("桌面能力未核实");
      return result;
    },
    windowAction(action, signal) {
      if (!["minimize", "maximize", "restore", "close", "drag"].includes(action))
        throw Error("未知窗口操作");
      return run("window_action", signal, { action });
    },
    showRuntimeStatus: (signal) => run("show_runtime_status", signal),
    openPairing: (signal) => run("open_pairing", signal),
  });
}
export async function control(
  api: DesktopBridge,
  action: Action,
  confirm: (message: string) => boolean,
) {
  const signal = new AbortController().signal;
  if (action === "close" || action === "maximize") {
    const caps = await api.capabilities(signal);
    if (!Array.isArray(caps)) return;
    if (
      action === "close" &&
      !caps.includes("idle") &&
      !confirm("仍有任务执行中或状态待核对。关闭窗口后任务将继续。确认关闭？")
    )
      return;
    if (action === "maximize" && caps.includes("maximized")) action = "restore";
  }
  return api.windowAction(action, signal);
}
export function canDrag(event: { button: number; target: unknown; currentTarget: unknown }) {
  return event.button === 0 && event.target === event.currentTarget;
}
