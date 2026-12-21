import type { DesktopBridge } from "@rakazo/contracts/stage-a";
import { useState } from "react";
import { useEventListener } from "../../lib/use-event-listener";
import { bridge, canDrag, control } from "./bridge";
import "./title.css";
export function TitleBar({ api = bridge(), onPair }: { api?: DesktopBridge; onPair?: () => void }) {
  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useState("");
  const target: EventTarget | null = api && typeof document !== "undefined" ? document : null;
  useEventListener(target, "torchling-close-request", () => {
    if (api) run(control(api, "close", (message) => window.confirm(message)));
  });
  useEventListener(target, "torchling-pair", () => onPair?.());
  useEventListener(target, "torchling-status", () => {
    if (api)
      run(
        api.capabilities(new AbortController().signal).then((caps) => {
          if (Array.isArray(caps))
            setStatus(
              caps.includes("active") ? "执行中" : caps.includes("idle") ? "空闲" : "待核对",
            );
        }),
      );
  });
  if (!api) return null;
  function run(promise: Promise<unknown>) {
    void promise.then(
      () => setFailed(false),
      () => setFailed(true),
    );
  }
  const action = (name: Parameters<DesktopBridge["windowAction"]>[0]) =>
    run(control(api, name, (message) => window.confirm(message)));
  return (
    <header className="runtime-title">
      <button
        type="button"
        className="runtime-drag"
        onClick={(e) => {
          if (e.detail === 0) action("maximize");
        }}
        onPointerDown={(e) => {
          if (canDrag(e)) action("drag");
        }}
        onDoubleClick={() => action("maximize")}
      >
        炬灵
      </button>
      {failed && <span role="status">请重新打开桌面端</span>}
      <button
        type="button"
        title="本机诊断"
        onClick={() => run(api.showRuntimeStatus(new AbortController().signal))}
      >
        {status || "本机状态"}
      </button>
      <button type="button" aria-label="最小化" onClick={() => action("minimize")}>
        —
      </button>
      <button type="button" aria-label="最大化或还原" onClick={() => action("maximize")}>
        □
      </button>
      <button type="button" aria-label="关闭窗口" onClick={() => action("close")}>
        ×
      </button>
    </header>
  );
}
