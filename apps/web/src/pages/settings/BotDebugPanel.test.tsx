// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BotDebugPanel } from "./BotDebugPanel";

const subscribe = vi.hoisted(() => vi.fn());
vi.mock("../../lib/query/rpc", () => {
  const rpc = { notifications: { subscribe } };
  return { rpc, rpcForSpace: () => rpc, withSpaceHeaders: (headers: HeadersInit) => headers };
});
vi.mock("@rakazo/ui-web", async (original) => ({
  ...(await original<typeof import("@rakazo/ui-web")>()),
  OptionSelect: () => null,
}));

let root: Root;
let host: HTMLDivElement;
let visible: boolean;
let frame: ReturnType<typeof deferred<string>>;
let signal: AbortSignal;
let until: number;
let renewals: number;
let rounds: number;
let offline: boolean;
let hold: ReturnType<typeof deferred<void>> | undefined;
let views: AbortSignal[];
let stops: number;
const lease = 900_000;
const settings = () => ({
  allowed: true,
  canView: true,
  conversations: [{ id: "thread", bot: "bot", name: "Bot" }],
  captureId: until ? "capture" : null,
  captureThread: "thread",
  captureRounds: 5,
  captureUntil: until ? new Date(until).toISOString() : null,
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  visible = true;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() =>
    visible ? "visible" : "hidden",
  );
  until = Date.now() + lease;
  renewals = stops = rounds = 0;
  offline = false;
  hold = undefined;
  views = [];
  subscribe.mockReset().mockImplementation(async (_, options) => {
    signal = options.signal;
    return (async function* () {
      while (!options.signal.aborted) {
        const next = deferred<string>();
        frame = next;
        options.signal.addEventListener("abort", () => next.resolve("end"), { once: true });
        const type = await next.promise;
        if (type === "end") return;
        yield { type };
      }
    })();
  });
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    if (!init.body) return Response.json(settings());
    const request = JSON.parse(String(init.body));
    if (request.action === "stop") {
      stops++;
      until = 0;
    }
    if (request.action === "view" && request.mode === "live") {
      views.push(init.signal as AbortSignal);
      if (offline) throw Error("连接中断");
      const left = until - Date.now();
      if (
        request.captureId === "capture" &&
        request.thread === "thread" &&
        request.turns === 5 &&
        rounds < request.turns &&
        left > 0 &&
        left < 600_000
      ) {
        renewals++;
        until = Date.now() + lease;
      }
      const data = {
        ...settings(),
        turns: Array.from({ length: rounds }, (_, i) => ({
          message: String(i),
          at: new Date().toISOString(),
        })),
      };
      // Even a transport that ignores abort must not revive a stopped capture.
      await hold?.promise;
      return Response.json(data);
    }
    return Response.json(settings());
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () => root.render(<BotDebugPanel org="org" home="home" />));
  expect(host.textContent).toContain("采集中，已收到 0 / 5 轮");
  expect(views).toHaveLength(1);
}
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
const button = (label: string) =>
  Array.from(host.querySelectorAll("button")).find((b) => b.textContent === label)!;

it("renews a visible 0/5 capture through 15m03 with only heartbeats", async () => {
  await mount();
  for (let i = 1; i <= 3; i++) {
    frame.resolve("heartbeat");
    vi.setSystemTime(Date.now() + 299_000);
    await advance(2000);
    expect(renewals).toBe(i);
    expect(host.textContent).toContain("采集中，已收到 0 / 5 轮");
    expect(signal.aborted).toBe(false);
  }
});

it("keeps reading through a dropped stream, retries a failed view and accepts signals and manual refresh", async () => {
  await mount();
  offline = true;
  await act(async () => frame.resolve("end"));
  await advance(2000);
  expect(host.textContent).toContain("连接中断");
  offline = false;
  await advance(3999);
  expect(views).toHaveLength(2);
  await advance(1);
  expect(views).toHaveLength(3);
  expect(host.textContent).not.toContain("连接中断");
  expect(subscribe.mock.calls.length).toBeGreaterThan(1);
  await act(async () => frame.resolve("runs"));
  expect(views).toHaveLength(4);
  await act(async () => button("刷新记录").click());
  expect(views).toHaveLength(5);
});

it("serializes reads and cancels a pending view on stop without reviving it", async () => {
  await mount();
  hold = deferred();
  await act(async () => button("刷新记录").click());
  await act(async () => frame.resolve("alert"));
  await advance(6000);
  expect(views).toHaveLength(2);
  expect(views[1]?.aborted).toBe(false);
  await act(async () => button("停止采集").click());
  expect(stops).toBe(1);
  expect(signal.aborted).toBe(true);
  expect(views[1]?.aborted).toBe(true);
  await act(async () => hold?.resolve());
  await advance(6000);
  expect(views).toHaveLength(2);
  expect(host.textContent).toContain("历史回看");
  expect(button("停止采集")).toBeUndefined();
  expect(button("采集接下来 5 轮").disabled).toBe(false);
  expect(host.textContent).toContain("已停止采集新请求正文");
});

it("pauses while hidden and resumes on return, with no work after unmount", async () => {
  await mount();
  visible = false;
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await advance(8000);
  expect(views).toHaveLength(1);
  visible = true;
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(views).toHaveLength(2);
  await act(async () => root.render(null));
  await advance(6000);
  expect(signal.aborted).toBe(true);
  expect(views).toHaveLength(2);
});

it("ends at expiry without issuing a late view on focus", async () => {
  await mount();
  vi.setSystemTime(until);
  await advance(2000);
  expect(host.textContent).toContain("采集已结束");
  expect(signal.aborted).toBe(true);
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await advance(6000);
  expect(views).toHaveLength(1);
});

it("tracks late results for a full capture without extending the server deadline", async () => {
  await mount();
  rounds = 5;
  vi.setSystemTime(until - 5000);
  await advance(2000);
  expect(host.textContent).toContain("已收满轮数");
  await advance(2000);
  expect(views).toHaveLength(3);
  expect(renewals).toBe(0);
  await advance(1000);
  expect(host.textContent).toContain("采集已结束");
  expect(signal.aborted).toBe(true);
  await advance(4000);
  expect(views).toHaveLength(3);
});

it("aborts an in-flight renewal at local expiry and ignores a delayed response", async () => {
  await mount();
  const deadline = until;
  hold = deferred();
  vi.setSystemTime(deadline - 3000);
  await advance(2000);
  expect(renewals).toBe(1);
  expect(views[1]?.aborted).toBe(false);
  await advance(1000);
  expect(views[1]?.aborted).toBe(true);
  await act(async () => hold?.resolve());
  await advance(6000);
  expect(host.textContent).toContain("采集已结束");
  expect(views).toHaveLength(2);
});
