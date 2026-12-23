// @vitest-environment jsdom

import { PresetNameSchema } from "@rakazo/contracts/stage-a/dto";
import { debugRevocation, multiPositionAfterTool as ex } from "@rakazo/contracts/stage-a/fixtures";
import { deferred } from "@rakazo/core/test-async";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { visibleManagement } from "../../shell-v3/registry";
import { DebugAction, readReplyAction } from "./DebugAction";
import {
  debugBase,
  debugSignal,
  getDebug,
  receiveDebugFrame,
  refreshDebugSession,
} from "./debug-session";
import { ModeEditor, validateMode } from "./ModeEditor";
import { PositionDebugModal, PositionMetrics } from "./PositionDebugModal";
import { scenario } from "./replay.test-support";

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  refreshDebugSession();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
function button(text: string) {
  const value = Array.from(document.querySelectorAll("button")).find((b) => b.textContent === text);
  if (!value) throw Error(`Missing ${text}`);
  return value;
}
it("RT-20 four versioned modes, collapsed sliders and old Bot kept until explicit edits", async () => {
  const value = ex.snapshot.personality;
  const presets = PresetNameSchema.options.map((name, i) => ({
    name,
    dims: validateMode({ ...value, caution: i * 25 }),
    source: { ...ex.after.identity, rev: String(i + 1) },
  }));
  const change = vi.fn();
  const render = (dims = value) =>
    root.render(<ModeEditor value={dims} presets={presets} onChange={change} />);
  await act(async () => render());
  expect(change).not.toHaveBeenCalled();
  expect(host.querySelectorAll("input")).toHaveLength(0);
  for (const p of presets) {
    await act(async () => button(p.name).click());
    expect(change).toHaveBeenLastCalledWith(p.dims, p.source);
  }
  await act(async () => button("高级策略（6 维滑块）").click());
  expect(host.querySelectorAll("input")).toHaveLength(6);
  expect(host.textContent).toContain("六个维度都会指导每轮回复，审慎性还控制额外的风险核对");
  expect(host.textContent).toContain("安全规则和岗位边界");
  expect(host.textContent).not.toMatch(/仅审慎性生效|待放行|M2/);
  const slider = host.querySelector('input[aria-label="审慎性"]') as HTMLInputElement;
  expect(slider.value).toBe("100");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(slider, "25");
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(change).toHaveBeenLastCalledWith({ ...value, caution: 25 }, null);
  await act(async () => render());
  expect(slider.value).toBe("100");
  for (const name of Object.keys(value)) {
    for (const bad of [-1, 26, 101, "25", null])
      expect(() => validateMode({ ...value, [name]: bad })).toThrow();
  }
});
it("members require management access and ungranted debug has no bubble", async () => {
  expect(visibleManagement(false, false)).toEqual([]);
  expect(visibleManagement(false, true)).toEqual([["debug", "上下文调试"]]);
  expect(visibleManagement(true, true)).toEqual([
    ["permissions", "智能权限"],
    ["members", "成员管理"],
    ["usage", "用量"],
    ["debug", "上下文调试"],
    ["collaboration", "协作审批"],
    ["external-services", "对外服务发布台"],
  ]);
  await act(async () => root.render(<DebugAction action={null} replyId="R" />));
  expect(host.innerHTML).toBe("");
});
it("eight metrics distinguish duplicate, missing, cache zero, positive and absence", async () => {
  for (const cache of [0, 23, null]) {
    await act(async () =>
      root.render(
        <PositionMetrics
          record={{
            ...ex.debug,
            missingPosition: true,
            metrics: { ...ex.debug.metrics, cacheHitTokens: cache, duplicateCount: 2 },
          }}
        />,
      ),
    );
    expect(host.querySelectorAll("dt")).toHaveLength(8);
    expect(host.querySelectorAll("dd")[5]?.textContent).toBe(String(cache ?? "未取得"));
    expect(host.querySelector("strong")?.className).toContain("text-destructive");
    expect(host.textContent).toContain("岗位缺失");
    expect(host.textContent).toContain("权限仍实时核验");
  }
});
it.each(["before", "after"])(
  "62 §10 R/I1/I2 revoke %s tool, clear both views, independently audit",
  async (when) => {
    const service = scenario();
    const route = `${debugBase}/turns/turn/inferences`;
    let hold = false;
    const signals: AbortSignal[] = [];
    const later = deferred();
    const initial: Promise<Response>[] = [];
    vi.stubGlobal("fetch", async (path: string, options: RequestInit) => {
      expect(options.cache).toBe("no-store");
      const response = service.request(path);
      if (!hold) {
        initial.push(response);
        return response;
      }
      const value = await response;
      if (options.signal) signals.push(options.signal);
      await later.promise;
      return value;
    });
    // Start the independent test transport before rendering.
    await service.request(`${route}/I1`, "audit");
    const action = await readReplyAction("R", new AbortController().signal);
    expect(action).toEqual({ action: "positionDebug", turnId: "turn", replyId: "R" });
    const render = (key: number) =>
      root.render(
        <div key={key}>
          <DebugAction replyId="R" action={action} />
          <PositionDebugModal replyId="R" turnId="turn" entry="management" onClose={() => {}} />
        </div>,
      );
    await act(async () => render(0));
    while (initial.length)
      await act(async () => {
        await Promise.all(initial.splice(0));
      });
    await act(async () => button("查看本轮调试快照").click());
    while (initial.length)
      await act(async () => {
        await Promise.all(initial.splice(0));
      });
    expect(document.querySelectorAll("dl")).toHaveLength(2);
    expect(document.body.textContent).toContain("复核员");
    await service.edit();
    hold = true;
    const pending = ["bubble", "management"].map((entry) =>
      getDebug(`/turns/turn/inferences/I1?entry=${entry}`, new AbortController().signal).then(
        () => false,
        () => true,
      ),
    );
    await vi.waitFor(() => expect(signals).toHaveLength(2));
    expect(document.querySelectorAll("dl")).toHaveLength(2);
    expect(signals).toHaveLength(2);
    if (when === "after") await service.tool();
    await service.revoke();
    await act(async () => receiveDebugFrame(debugRevocation.frame));
    expect(signals.every((s) => s.aborted)).toBe(true);
    expect(document.querySelectorAll("dl,[data-torchling-modal]")).toHaveLength(0);
    expect(document.body.textContent).not.toContain("复核员");
    if (when === "before") await service.tool();
    expect(await service.next()).toBe(true);
    expect(await service.newRevision()).toBe("8");
    for (const id of ["I1", "I2"]) {
      for (const entry of ["bubble", "management"])
        expect((await service.request(`${route}/${id}?entry=${entry}`)).status).toBe(403);
      const audit = await service.request(`${route}/${id}`, "audit");
      expect(audit.status).toBe(200);
      expect(await audit.json()).toMatchObject({
        inferenceId: id,
        metrics: { active: { primary: { rev: "7" } }, usedLockedVersion: true },
      });
    }
    await act(async () => {
      later.resolve();
      receiveDebugFrame(debugRevocation.frame);
      render(2);
    });
    expect(await Promise.all(pending)).toEqual([true, true]);
    expect(document.body.textContent).not.toMatch(/复核员|查看本轮调试快照|缓存命中/);
    await expect(service.auditTrail("member")).rejects.toThrow();
    const events: string[] = await service.auditTrail("approved-auditor");
    expect(events.indexOf("revoke/debug") < events.indexOf("tool/receipt")).toBe(when === "before");
    expect(events.indexOf("receipt/I1")).toBeLessThan(events.indexOf("edit/v8"));
    expect(events.indexOf("revoke/debug")).toBeLessThan(events.indexOf("reserve/I2"));
    expect(events.filter((e) => e === "posted/I2")).toHaveLength(1);
    expect(events).toContain("receipt/I2");
    expect(events).toContain("allow/I2/v7");
    console.info(
      `A3_TIMELINE ${JSON.stringify({ when, events, aborted: signals.length, readDenied: 4 })}`,
    );
  },
);
it("exact turn can switch I1 to I2 and clears original text", async () => {
  const service = scenario();
  await service.next();
  const requests: Promise<Response>[] = [];
  vi.stubGlobal("fetch", (path: string) => {
    const value = service.request(path);
    requests.push(value);
    return value;
  });
  async function flush() {
    while (requests.length)
      await act(async () => {
        await Promise.all(requests.splice(0));
      });
  }
  await act(async () =>
    root.render(
      <PositionDebugModal entry="management" replyId="R" turnId="turn" onClose={() => {}} />,
    ),
  );
  await flush();
  expect(document.body.textContent).toContain("综合任务");
  await act(async () => button("请求 2").click());
  await flush();
  expect(document.body.textContent).toContain("在途承接");
  expect(document.body.textContent).not.toContain("综合任务");
});

it.each(["management", "bubble"])(
  "62 §10 %s gets HTTP 403 first, both I1 readers and late data disappear before a frame",
  async (entry) => {
    const service = scenario();
    await service.next();
    const signals: AbortSignal[] = [];
    const responses: Promise<Response>[] = [];
    let pause = false;
    let status = 0,
      lateStatus = 0;
    let deniedPath = "";
    const held = deferred();
    vi.stubGlobal("fetch", (path: string, init: RequestInit) => {
      if (init.signal) signals.push(init.signal);
      const pending = service.request(path).then(async (response) => {
        if (pause && path.includes("/I1?")) {
          lateStatus = response.status;
          await held.promise;
        }
        if (path.includes("/I2?")) {
          deniedPath = path;
          status = response.status;
        }
        return response;
      });
      if (!pause || path.includes("/I2?")) responses.push(pending);
      return pending;
    });
    const action = await readReplyAction("R", new AbortController().signal);
    const render = () =>
      root.render(
        <>
          <PositionDebugModal entry="management" replyId="R" turnId="turn" onClose={() => {}} />
          <DebugAction replyId="R" action={action} />
        </>,
      );
    const flush = async () => {
      while (responses.length)
        await act(async () => {
          await Promise.all(responses.splice(0));
        });
    };
    await act(async () => render());
    await flush();
    await act(async () => button("查看本轮调试快照").click());
    await flush();
    const windows = Array.from(document.querySelectorAll("dl"));
    expect(windows).toHaveLength(2);
    for (const win of windows) expect(win.textContent).toContain("复核员");
    const old = debugSignal();
    pause = true;
    const late = getDebug(
      "/turns/turn/inferences/I1?entry=bubble",
      new AbortController().signal,
    ).then(
      () => false,
      () => true,
    );
    await service.revoke();
    const switchers = Array.from(document.querySelectorAll("button")).filter(
      (b) => b.textContent === "请求 2",
    );
    expect(switchers).toHaveLength(2);
    await act(async () => switchers[entry === "management" ? 0 : 1]?.click());
    await flush();
    expect(status).toBe(403);
    expect(deniedPath).toContain(`entry=${entry}`);
    expect(lateStatus).toBe(200);
    expect(old.aborted).toBe(true);
    expect(signals.every((s) => s.aborted)).toBe(true);
    expect(document.querySelectorAll("dl,[data-torchling-modal]")).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/复核员|查看本轮调试快照|缓存命中/);
    await expect(
      getDebug("/turns/turn/inferences/I1", new AbortController().signal),
    ).rejects.toThrow("无调试权限");
    await act(async () => {
      held.resolve();
      expect(await late).toBe(true);
      receiveDebugFrame(debugRevocation.frame);
      receiveDebugFrame(debugRevocation.frame);
      render();
    });
    expect(document.body.textContent).not.toMatch(/复核员|查看本轮调试快照|缓存命中/);
    console.info(
      "A3_HTTP_FIRST " +
        JSON.stringify({
          entry,
          status,
          lateStatus,
          oldAborted: old.aborted,
          signals: signals.length,
          before: windows.length,
          after: document.querySelectorAll("dl").length,
        }),
    );
  },
);
it.each([404, 403])("keeps management open after local lookup failure %i", async (status) => {
  const signal = debugSignal();
  vi.stubGlobal(
    "fetch",
    async () => new Response(null, { status, headers: { "X-Torchling-Debug-Denial": "record" } }),
  );
  await expect(getDebug("/replies/no/turn", signal)).rejects.toThrow(/调试记录/);
  expect(signal.aborted).toBe(false);
});
it("a denied action probe cannot remove the approved management view", async () => {
  const signal = debugSignal();
  vi.stubGlobal("fetch", async () => new Response(null, { status: 403 }));
  expect(await readReplyAction("R", signal)).toBeNull();
  expect(signal.aborted).toBe(false);
  await expect(getDebug("/replies/R/turn", signal)).rejects.toThrow();
  expect(signal.aborted).toBe(true);
});

it("a 403 on a previously granted bubble action revokes the shared session", async () => {
  const signal = debugSignal();
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ action: "positionDebug", turnId: "turn", replyId: "R" }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 403 })),
  );
  expect(await readReplyAction("R", signal)).toBeTruthy();
  expect(await readReplyAction("R", signal)).toBeNull();
  expect(signal.aborted).toBe(true);
});
it("an old denied response cannot revoke a fresh verified session", async () => {
  const staleResponse = deferred();
  vi.stubGlobal("fetch", async () => {
    await staleResponse.promise;
    return new Response(null, { status: 403 });
  });
  const stale = getDebug("/turns/turn/inferences/I1", new AbortController().signal);
  refreshDebugSession();
  const current = debugSignal();
  staleResponse.resolve();
  await expect(stale).rejects.toThrow();
  expect(current.aborted).toBe(false);
});

it("按运行和推理标识展示留存的六维快照，旧记录不推断当前人格", async () => {
  const record = { ...ex.debug, runId: "run-1", inferenceId: "inf-1" };
  await act(async () => root.render(<PositionMetrics record={{ ...record, persona: null }} />));
  for (const text of ["run-1", "inf-1", "该历史记录未留存人格快照"])
    expect(host.textContent).toContain(text);
  const persona = {
    id: "P02",
    name: "深思架构型",
    modeName: "日常均衡",
    modeRevision: "7",
    dims: ex.snapshot.personality,
    injectedChars: 420,
    digest: "a".repeat(64),
    layer1Injected: true,
  };
  await act(async () => root.render(<PositionMetrics record={{ ...record, persona }} />));
  expect(host.textContent).not.toContain("该历史记录未留存人格快照");
  for (const text of ["深思架构型", "日常均衡 v7", persona.digest, "当轮快照摘要"])
    expect(host.textContent).toContain(text);
  expect(
    Array.from(host.querySelectorAll("section dd"), (el) =>
      Number.parseInt(el.textContent ?? "", 10),
    ),
  ).toEqual(Object.values(persona.dims));
});
