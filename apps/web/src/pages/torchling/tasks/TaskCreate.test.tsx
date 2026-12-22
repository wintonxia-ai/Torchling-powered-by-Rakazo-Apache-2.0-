// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";

const nowState = vi.hoisted(() => {
  let value = Date.now();
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (t: number) => {
      value = t;
      for (const fn of listeners) fn();
    },
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
});

vi.mock("@rakazo/chat-ui/hooks", () => ({
  useNow: () => {
    const React = require("react");
    const [, force] = React.useState(0);
    React.useEffect(() => nowState.subscribe(() => force((n: number) => n + 1)), []);
    return nowState.get();
  },
}));

import { TaskCreate } from "./TaskCreate";

const request = vi.fn<typeof fetch>();

function okOptions(overrides: Record<string, unknown> = {}) {
  return Response.json({
    me: { id: "u1", name: "夏总" },
    space: { id: "s1", name: "私人空间" },
    bots: [
      { id: "b1", name: "Torchling 夏总" },
      { id: "b2", name: "进化官" },
    ],
    reviewers: [
      { id: "u1", name: "夏总" },
      { id: "u2", name: "李明" },
    ],
    defaultBotId: "b1",
    linkedWorkId: null,
    ...overrides,
  });
}

function okPreview() {
  return Response.json({
    confirmId: "c1",
    previewRevision: 1,
    previewDigest: "digest1",
    draft: {
      spaceId: "s1",
      source: null,
      title: "测试任务",
      objective: "目标",
      scope: "范围",
      deliverable: "交付物",
      criteria: "标准",
      leadBotId: "b1",
      reviewerId: "u1",
    },
    defaultBot: { id: "b1", name: "Torchling 夏总" },
    leadBot: { id: "b1", name: "Torchling 夏总" },
    reviewer: { id: "u1", name: "夏总" },
    requiresReassignment: false,
  });
}

let container: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  request.mockReset();
  vi.stubGlobal("fetch", request);
  container = document.createElement("div");
  document.body.append(container);
  root = createQueryRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  container.remove();
  vi.unstubAllGlobals();
});

async function render(props: Partial<Parameters<typeof TaskCreate>[0]> = {}) {
  const onCreated = vi.fn();
  const onCancel = vi.fn();
  await act(async () =>
    root.render(
      <QueryUserProvider value="u1">
        <TaskCreate source={null} onCancel={onCancel} onCreated={onCreated} {...props} />
      </QueryUserProvider>,
    ),
  );
  return { onCreated, onCancel };
}

async function typeInto(selector: string, value: string) {
  const field = container.querySelector(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      field instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype,
      "value",
    )!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("loads options and shows the form", async () => {
  request.mockResolvedValueOnce(okOptions());
  await render();
  expect(container.textContent).toContain("创建任务");
  expect(container.textContent).toContain("Torchling 夏总");
  expect(container.textContent).toContain("夏总");
  expect(container.textContent).toContain("主 Bot 负责执行，同事负责验收。");
});

it("previews before creating", async () => {
  request.mockResolvedValueOnce(okOptions()).mockResolvedValueOnce(okPreview());
  await render();
  await typeInto("#create-title", "测试任务");
  await typeInto("#create-objective", "目标");
  await typeInto("#create-scope", "范围");
  await typeInto("#create-deliverable", "交付物");
  await typeInto("#create-criteria", "标准");
  const form = container.querySelector("form")!;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(request).toHaveBeenCalledWith(
    "/api/torchling/work/preview",
    expect.objectContaining({ method: "POST", credentials: "include" }),
  );
  expect(container.textContent).toContain("预览确认");
});

it("creates after preview confirmation", async () => {
  request
    .mockResolvedValueOnce(okOptions())
    .mockResolvedValueOnce(okPreview())
    .mockResolvedValueOnce(
      Response.json({
        workId: "w-new",
        revision: 1,
        state: "open",
        action: "create",
        actorKind: "human",
        deliveryId: null,
        replayed: false,
      }),
    );
  const { onCreated } = await render();
  await typeInto("#create-title", "测试任务");
  await typeInto("#create-objective", "目标");
  await typeInto("#create-scope", "范围");
  await typeInto("#create-deliverable", "交付物");
  await typeInto("#create-criteria", "标准");
  const form = container.querySelector("form")!;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(request).toHaveBeenCalledWith(
    "/api/torchling/work",
    expect.objectContaining({ method: "POST", credentials: "include" }),
  );
  expect(onCreated).toHaveBeenCalledWith("w-new");
});

it("shows duplicate error on 409 during create", async () => {
  request
    .mockResolvedValueOnce(okOptions())
    .mockResolvedValueOnce(okPreview())
    .mockResolvedValueOnce(new Response(null, { status: 409 }));
  await render();
  await typeInto("#create-title", "测试任务");
  await typeInto("#create-objective", "目标");
  await typeInto("#create-scope", "范围");
  await typeInto("#create-deliverable", "交付物");
  await typeInto("#create-criteria", "标准");
  const form = container.querySelector("form")!;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(container.textContent).toContain("已创建或信息已变化");
});

it("shows linked work when one exists", async () => {
  request.mockResolvedValueOnce(okOptions({ linkedWorkId: "w-existing" }));
  const { onCreated } = await render();
  expect(container.textContent).toContain("已关联正式工作单");
  const btn = container.querySelector("button")!;
  await act(async () => {
    btn.click();
  });
  expect(onCreated).toHaveBeenCalledWith("w-existing");
});

it("calls onCancel when cancel is clicked", async () => {
  request.mockResolvedValueOnce(okOptions());
  const { onCancel } = await render();
  const buttons = Array.from(container.querySelectorAll("button"));
  const cancel = buttons.find((b) => b.textContent === "取消")!;
  await act(async () => {
    cancel.click();
  });
  expect(onCancel).toHaveBeenCalled();
});

it("shows group source label when source is provided", async () => {
  request.mockResolvedValueOnce(okOptions());
  await render({ source: { threadId: "t1", messageId: "m1" } });
  expect(container.textContent).toContain("群消息转任务");
});

it("blocks create after preview expires", async () => {
  try {
    request.mockResolvedValueOnce(okOptions()).mockResolvedValueOnce(okPreview());
    await render();
    await typeInto("#create-title", "测试任务");
    await typeInto("#create-objective", "目标");
    await typeInto("#create-scope", "范围");
    await typeInto("#create-deliverable", "交付物");
    await typeInto("#create-criteria", "标准");
    const form = container.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain("预览确认");
    await act(async () => {
      nowState.set(Date.now() + 16 * 60 * 1000);
    });
    expect(container.textContent).toContain("预览已过期");
    expect(container.textContent).toContain("重新预览");
    request.mockResolvedValueOnce(okPreview());
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    const initial = JSON.parse(String(request.mock.calls[1]?.[1]?.body));
    const retry = JSON.parse(String(request.mock.calls[2]?.[1]?.body));
    expect(retry.confirmId).not.toBe(initial.confirmId);
    expect(retry.previewRevision).toBeNull();
  } finally {
    await act(async () => nowState.set(Date.now()));
  }
});

it("blocks creation when source is incomplete", async () => {
  const { onCancel } = await render({ sourceIncomplete: true });
  expect(container.textContent).toContain("群来源参数不完整");
  expect(container.textContent).toContain("threadId 与 messageId 必须成对提供");
  expect(request).not.toHaveBeenCalled();
  const backBtn = container.querySelector("button")!;
  await act(async () => {
    backBtn.click();
  });
  expect(onCancel).toHaveBeenCalled();
});

it("blocks creation when source validation fails on options load", async () => {
  request.mockResolvedValueOnce(
    Response.json({ error: "来源消息不在该群或无权读取。", code: "NOT_FOUND" }, { status: 404 }),
  );
  await render({ source: { threadId: "t1", messageId: "m1" } });
  expect(container.textContent).toContain("来源消息不在该群或无权读取");
  expect(request).toHaveBeenCalledWith(
    "/api/torchling/work/options?threadId=t1&messageId=m1",
    expect.objectContaining({ credentials: "include" }),
  );
});

it("passes group source to options and preview", async () => {
  request
    .mockResolvedValueOnce(okOptions({ linkedWorkId: null }))
    .mockResolvedValueOnce(okPreview());
  await render({ source: { threadId: "t1", messageId: "m1" } });
  expect(request).toHaveBeenCalledWith(
    "/api/torchling/work/options?threadId=t1&messageId=m1",
    expect.anything(),
  );
  await typeInto("#create-title", "群转任务");
  await typeInto("#create-objective", "目标");
  await typeInto("#create-scope", "范围");
  await typeInto("#create-deliverable", "交付物");
  await typeInto("#create-criteria", "标准");
  const form = container.querySelector("form")!;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  const previewCall = request.mock.calls.find((c) => String(c[0]).includes("/preview"));
  expect(previewCall).toBeDefined();
  const body = JSON.parse(String(previewCall![1]?.body));
  expect(body.source).toEqual({ threadId: "t1", messageId: "m1" });
});

it("normal creation sends source=null explicitly", async () => {
  request
    .mockResolvedValueOnce(okOptions({ linkedWorkId: null }))
    .mockResolvedValueOnce(okPreview());
  await render({ source: null });
  await typeInto("#create-title", "普通任务");
  await typeInto("#create-objective", "目标");
  await typeInto("#create-scope", "范围");
  await typeInto("#create-deliverable", "交付物");
  await typeInto("#create-criteria", "标准");
  const form = container.querySelector("form")!;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  const previewCall = request.mock.calls.find((c) => String(c[0]).includes("/preview"));
  expect(previewCall).toBeDefined();
  const body = JSON.parse(String(previewCall![1]?.body));
  expect(body.source).toBeNull();
});

it("opens linked work from group source without showing form", async () => {
  request.mockResolvedValueOnce(okOptions({ linkedWorkId: "w-existing" }));
  const { onCreated } = await render({ source: { threadId: "t1", messageId: "m1" } });
  expect(container.textContent).toContain("已关联正式工作单");
  const btn = container.querySelector("button")!;
  await act(async () => {
    btn.click();
  });
  expect(onCreated).toHaveBeenCalledWith("w-existing");
});

it("rejects empty scope and deliverables before calling preview", async () => {
  request.mockResolvedValueOnce(okOptions());
  await render();
  await typeInto("#create-title", "测试任务");
  await typeInto("#create-objective", "目标");
  await typeInto("#create-criteria", "标准");
  const send = async () =>
    act(async () => {
      container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
  await send();
  expect(container.textContent).toContain("请填写任务范围");
  await typeInto("#create-scope", "范围");
  await send();
  expect(container.textContent).toContain("请填写交付内容");
  expect(request).toHaveBeenCalledTimes(1);
});

it("requires another preview after editing and retains the preceding revision", async () => {
  request
    .mockResolvedValueOnce(okOptions())
    .mockResolvedValueOnce(okPreview())
    .mockResolvedValueOnce(okPreview());
  await render();
  for (const [key, value] of [
    ["title", "测试任务"],
    ["objective", "目标"],
    ["scope", "范围"],
    ["deliverable", "交付物"],
    ["criteria", "标准"],
  ] as const)
    await typeInto(`#create-${key}`, value);
  const send = async () =>
    act(async () => {
      container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
  await send();
  expect(container.textContent).toContain("预览确认");
  await typeInto("#create-title", "新标题");
  expect(container.textContent).not.toContain("预览确认");
  expect(container.textContent).toContain("任务信息已修改");
  await send();
  expect(request.mock.calls[2]?.[0]).toBe("/api/torchling/work/preview");
  expect(JSON.parse(String(request.mock.calls[2]?.[1]?.body))).toMatchObject({
    title: "新标题",
    previewRevision: 1,
  });
});

it("does not offer a blank group draft after losing active eligibility", async () => {
  request.mockResolvedValueOnce(okOptions({ bots: [], defaultBotId: null }));
  await render({ source: { threadId: "tlt_1", messageId: "tlm_1" } });
  expect(container.textContent).toContain("仍在群内");
  expect(container.querySelector("form")).toBeNull();
});

it("blocks blank titles during editing, clicking and form submission", async () => {
  request.mockResolvedValueOnce(okOptions());
  await render();
  const submit = container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  expect(submit.disabled).toBe(true);
  await typeInto("#create-title", "　   ");
  expect(container.querySelector("#create-title-error")?.textContent).toContain("请填写任务标题");
  expect(submit.disabled).toBe(true);
  await act(async () => {
    submit.click();
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(request).toHaveBeenCalledTimes(1);
  await typeInto("#create-title", "  周报  ");
  expect(submit.disabled).toBe(false);
  expect(container.querySelector("#create-title-error")).toBeNull();
  await typeInto("#create-title", "");
  expect(submit.disabled).toBe(true);
});
