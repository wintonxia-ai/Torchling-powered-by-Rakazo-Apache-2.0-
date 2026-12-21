import { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { bridge, canDrag, control } from "./bridge";
import { NativeBindingProvider, NativeBindingSlot } from "./NativeBindingSlot";
import { TitleBar } from "./TitleBar";

const host = {
  self: 1,
  top: 1,
  location: { origin: "http://tauri.localhost" },
  __TAURI_INTERNALS__: {
    invoke: vi.fn(async (name: string) =>
      name === "capabilities" ? ["active", "maximized"] : true,
    ),
  },
};
it("renders no titlebar in browsers or iframes", () => {
  expect(bridge({ ...host, top: 2 })).toBeUndefined();
  expect(
    bridge({ ...host, location: { origin: "https://tauri.localhost.invalid" } }),
  ).toBeUndefined();
  expect(render(h(TitleBar, {}))).toBe("");
});
it("guards drag and closes only after confirmation, never cancels work", async () => {
  const api = bridge(host);
  if (!api) throw Error();
  expect(Object.keys(api).sort()).toEqual([
    "capabilities",
    "openPairing",
    "showRuntimeStatus",
    "windowAction",
  ]);
  expect(render(h(TitleBar, { api }))).toContain("最大化或还原");
  expect(canDrag({ button: 0, target: 1, currentTarget: 2 })).toBe(false);
  expect(canDrag({ button: 0, target: 1, currentTarget: 1 })).toBe(true);
  const invoke = host.__TAURI_INTERNALS__.invoke;
  await control(api, "close", () => false);
  expect(invoke).toHaveBeenCalledTimes(1);
  await control(api, "maximize", () => false);
  expect(invoke).toHaveBeenLastCalledWith("window_action", { action: "restore" });
  await control(api, "close", () => true);
  expect(invoke).toHaveBeenLastCalledWith("window_action", { action: "close" });
  expect(() => api.windowAction("exec" as never, new AbortController().signal)).toThrow();
});
it("shares the same T23 projection and folds identifiers in both slots", () => {
  const current = {
    botId: "b",
    name: "工作电脑",
    purpose: "项目开发",
    engine: "本机引擎",
    deviceId: "unique-device",
    bindingRevision: "7",
    available: true,
  };
  const html = render(
    h(
      NativeBindingProvider,
      { value: { bindings: new Map([["b", current]]), manage: vi.fn() } },
      h(NativeBindingSlot, { botId: "b" }),
      h(NativeBindingSlot, { botId: "b" }),
    ),
  );
  expect(html.match(/工作电脑/g)).toHaveLength(2);
  expect(html.match(/<details/g)).toHaveLength(2);
});
