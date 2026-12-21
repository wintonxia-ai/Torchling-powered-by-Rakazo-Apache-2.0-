// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Topology } from "./AiOrgInternalWorkflowPanel";
import type { Internal } from "./client";
import { inFlightTasks } from "./client";

const nodes = [
  {
    nodeId: "check",
    name: "复核",
    duty: "核对",
    entry: "提交",
    handoff: "报告",
    assigneeBotId: "bot",
  },
];
const data: Internal = {
  nodes,
  version: 1,
  teamId: "picker",
  spaceId: "team",
  aiLeaderBotId: "bot",
  members: [],
  revisions: [],
  tasks: Array.from({ length: 17 }, (_, i) => ({
    instanceId: String(i),
    taskId: "task/" + i,
    title: i === 10 ? "T-1457 · 交付报告" : "Bot 任务 · giv5be",
    status: i === 16 ? "completed" : "running",
    version: 1,
    revision: 1,
    currentNodeId: "check",
    nodes,
    enteredAt: "2026-11-02T00:00:00Z",
    updatedAt: "2026-11-02T00:00:00Z",
    history: [],
    summary: "待核对材料 " + i,
  })),
};
it.each([true, false])(
  "filters in-flight tasks and switches by business number (compact=%s)",
  async (compact) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(() =>
        root.render(<Topology data={data} compact={compact} uid={String(compact)} />),
      );
      const count = inFlightTasks(data).length;
      expect(count).toBe(16);
      expect(host.textContent).toContain("切换任务（16）");
      expect(host.textContent).not.toContain("未命名工作单");
      expect(host.textContent).toContain("复核 · 待核对材料 0");
      expect(host.querySelectorAll("[data-focus-task]")).toHaveLength(count);
      await act(() =>
        host.querySelector<HTMLButtonElement>('[aria-label="在途任务"] button')!.click(),
      );
      const search = host.querySelector("input")!;
      await act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          search,
          "t-1457",
        );
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(host.querySelectorAll("[data-focus-task]")).toHaveLength(1);
      await act(() => host.querySelector<HTMLButtonElement>("[data-focus-task]")!.click());
      expect(host.querySelector("[data-task]")?.getAttribute("data-task")).toBe("task/10");
      expect(host.querySelector('[aria-label="在途任务"] strong')?.textContent).toContain("T-1457");
    } finally {
      await act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);
