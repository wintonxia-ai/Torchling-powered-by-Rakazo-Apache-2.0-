// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import type { Catalog } from "../../torchling/permissions/client";
import { useGoalTarget } from "./GoalTarget";

vi.mock("../../../lib/query/query", () => ({ useQueryUserId: () => "user-1" }));

const catalog: Catalog = {
  kind: "private",
  spaceId: "home-space",
  threadId: "thread-1",
  canEdit: true,
  connectors: [],
  policy: { mode: "auto_review", ask: [], never: [], connectors: [], revision: 1 },
  terminal: null,
  mentions: [],
  skills: [],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("YI-EXP-GOAL-CREATE submits POST /api/torchling/goals with create command and returns notice + prompt", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url === "/api/torchling/goals" && method === "GET") {
      return Response.json({
        spaceId: "home-space",
        kind: "private",
        bots: [{ id: "bot-main", name: "主助手" }],
        defaultBotId: "bot-main",
        goals: [],
      });
    }
    if (url === "/api/torchling/goals" && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        action: string;
        id: string;
        draft: { title: string; vision: string; metric: string; cadence: string; botId: string };
      };
      expect(body.action).toBe("create");
      expect(body.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(body.draft).toEqual({
        title: "本季度完成上线演练",
        vision: "本季度完成上线演练",
        metric: "完成 3 次全链路演练并提交验收报告",
        cadence: "weekly",
        botId: "bot-main",
      });
      expect(init?.headers).toMatchObject({
        "content-type": "application/json",
        "x-rakazo-space-id": "home-space",
      });
      return Response.json({ id: body.id, goalNo: "G-001", revision: 1, criteriaVersion: 1 });
    }
    return new Response("Not Found", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);

  let apiRef!: ReturnType<typeof useGoalTarget>;
  function Harness() {
    apiRef = useGoalTarget(catalog, "bot-main", true, false, "session-1");
    return <>{apiRef.picker}</>;
  }

  const host = document.body.appendChild(document.createElement("div"));
  const root = createQueryRoot(host);
  try {
    await act(async () => {
      root.render(<Harness />);
    });
    await act(async () => {
      await flush();
      await flush();
    });
    const metricInput = host.querySelector<HTMLInputElement>('input[aria-label="达成条件"]');
    expect(metricInput).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(metricInput, "完成 3 次全链路演练并提交验收报告");
      metricInput!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    let saved: Awaited<ReturnType<typeof apiRef.save>> | undefined;
    await act(async () => {
      saved = await apiRef.save("本季度完成上线演练", () => true);
    });
    expect(saved?.notice).toContain("G-001");
    expect(saved?.prompt).toContain("长期目标是本季度完成上线演练");
    expect(saved?.prompt).toContain("达成条件：完成 3 次全链路演练并提交验收报告");
    const postCalls = fetchMock.mock.calls.filter(
      ([url, init]) => String(url) === "/api/torchling/goals" && init?.method === "POST",
    );
    expect(postCalls).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
    root.queryClient.clear();
    host.remove();
  }
});

it("surfaces a clear error when /api/torchling/goals POST returns 404", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") {
      return Response.json({
        spaceId: "home-space",
        kind: "private",
        bots: [{ id: "bot-main", name: "主助手" }],
        defaultBotId: "bot-main",
        goals: [],
      });
    }
    return new Response("Not Found", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);

  let apiRef!: ReturnType<typeof useGoalTarget>;
  function Harness() {
    apiRef = useGoalTarget(catalog, "bot-main", true, false, "session-2");
    return <>{apiRef.picker}</>;
  }

  const host = document.body.appendChild(document.createElement("div"));
  const root = createQueryRoot(host);
  try {
    await act(async () => {
      root.render(<Harness />);
    });
    await act(async () => {
      await flush();
      await flush();
    });
    const metricInput = host.querySelector<HTMLInputElement>('input[aria-label="达成条件"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(metricInput, "完成 2 项交付");
      metricInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(apiRef.save("季度交付", () => true)).rejects.toThrow("目标或工作单不可用。");
  } finally {
    await act(async () => root.unmount());
    root.queryClient.clear();
    host.remove();
  }
});
