// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { dwell, Topology } from "./AiOrgInternalWorkflowPanel";
import type { Internal } from "./client";
import { workTitle } from "./client";
import { readWorkTitles } from "./internal-gov/InternalWorkflowPage";

it("hides generated Bot and order labels but keeps business titles and numbers", () => {
  for (const title of ["Bot 任务 · giv5be", "工作单 · 987abc", "w29dr1", "7z6rdc", "  "])
    expect(workTitle(title)).toBe("未命名工作单");
  expect(workTitle("G-020 · T-1457 · 验收报告")).toBe("G-020 · T-1457 · 验收报告");
  expect(workTitle("Review")).toBe("Review");
});

it("uses only a space-scoped authorized overview for workflow business titles", async () => {
  const fetch = vi.fn(async () =>
    Response.json({
      ok: true,
      visibleSpaces: [{ id: "space" }],
      groups: [],
      items: [
        {
          workId: "approved",
          spaceId: "space",
          allowedActions: ["view"],
          taskNo: "T-1457",
          goalRef: { goalNo: "G-020" },
          title: "验收报告",
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", fetch);
  try {
    const titles = await readWorkTitles(
      "space",
      ["approved", "hidden"],
      new AbortController().signal,
    );
    expect(fetch).toHaveBeenCalledWith(
      "/api/torchling/work-overview?spaceId=space&workId=approved&workId=hidden",
      expect.anything(),
    );
    expect(titles.get("order/approved")).toBe("G-020 · T-1457 · 验收报告");
    expect(titles.has("order/hidden")).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("uses the actual interval and clamps clock skew", () => {
  const start = "2026-11-01T12:00:00Z";
  expect(dwell(start, 0)).toBe("不足 1 分钟");
  expect(dwell(start, Date.parse(start) + 3660000)).toBe("1 小时 1 分钟");
});
const nodes = ["拆解", "交付"].map((name) => ({
  nodeId: name,
  name,
  assigneeBotId: "lead",
  duty: "协调",
  entry: "目标",
  handoff: "报告",
}));
const data: Internal = {
  teamId: "team",
  spaceId: "space",
  aiLeaderBotId: "lead",
  version: 1,
  members: [{ id: "lead", name: "进化官", color: "blue" }],
  nodes,
  revisions: [],
  tasks: [
    {
      taskId: "case",
      revision: 1,
      version: 1,
      instanceId: "run1",
      nodes,
      currentNodeId: "拆解",
      title: "验证交付",
      status: "running",
      summary: "已接收",
      enteredAt: "2026-11-01T12:00:00Z",
      updatedAt: "2026-11-01T12:00:00Z",
      history: [{ name: "拆解", at: "2026-11-01T12:00:00Z", status: "running", summary: "已接收" }],
    },
  ],
};
it.each([true, false])(
  "moves badges and keeps both nodes available, compact %s",
  async (compact) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const host = document.createElement("div"),
      root = createRoot(host);
    try {
      await act(() => root.render(<Topology data={data} compact={compact} />));
      const active = () => host.querySelector<HTMLButtonElement>('[data-active="true"]');
      expect(active()?.dataset.node).toBe("拆解");

      if (compact) {
        expect(active()?.tagName).toBe("DIV");
        expect(host.querySelector("summary")).toBeNull();
      } else {
        await act(() => active()?.click());
        expect(host.querySelector("summary")?.textContent).toContain("验证交付");
        expect(host.querySelector('[aria-label="流转轨迹"]')?.textContent).toContain("已接收");
      }
      const next = { ...data, tasks: data.tasks.map((t) => ({ ...t, currentNodeId: "交付" })) };
      await act(() => root.render(<Topology data={next} compact={compact} />));
      expect(active()?.dataset.node).toBe("交付");
      expect(host.querySelectorAll("[data-node]")).toHaveLength(2);
      const changed = nodes
        .map((n) => ({ ...n, name: n.name + "新版", assigneeBotId: "other" }))
        .reverse();
      const dual = {
        ...next,
        version: 2,
        nodes: changed,
        members: [...data.members, { id: "other", name: "评测官", color: "blue" }],
        tasks: [
          ...next.tasks,
          ...data.tasks.map((t) => ({
            ...t,
            nodes: changed,
            version: 2,
            instanceId: "run2",
            taskId: "new",
          })),
        ],
      };
      await act(() => root.render(<Topology data={dual} compact={compact} />));
      expect(host.querySelectorAll('[data-active="true"]')).toHaveLength(1);
      expect(active()?.dataset.bot).toBe("lead");
      await act(() => host.querySelector<HTMLButtonElement>('[data-focus-task="new"]')?.click());
      expect(active()?.dataset.bot).toBe("other");
      expect(active()?.dataset.node).toBe("拆解");
      expect(active()?.textContent).toContain("评测官");
      if (compact) expect(host.querySelectorAll("[data-bot=other]")).toHaveLength(2);
      await act(() => host.querySelector<HTMLButtonElement>('[data-focus-task="case"]')?.click());
      expect(active()?.dataset.node).toBe("交付");
      await act(() => root.render(<Topology data={{ ...dual, tasks: [] }} compact={compact} />));
      expect(active()).toBeNull();
      expect(host.querySelectorAll("[data-bot=other]")).toHaveLength(2);
    } finally {
      await act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);
