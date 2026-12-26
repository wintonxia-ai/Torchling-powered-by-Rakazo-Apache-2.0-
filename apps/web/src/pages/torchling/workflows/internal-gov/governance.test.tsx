// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { Workflow } from "./data";
import { duration, rate, stars } from "./data";
import { displayInternalWorkflowName, WorkflowCard, WorkflowStrip } from "./index";

const flow: Workflow = {
  workflowId: "quality",
  version: 3,
  name: "质量复核",
  purpose: "回归验证",
  enabled: true,
  roles: { reviewer: "评测官" },
  nodes: [
    {
      nodeId: "verify",
      name: "复核",
      assigneeBotId: "reviewer",
      duty: "验证边界",
      entry: "研发完成",
      handoff: "提交报告",
    },
  ],
  usageCount: 21,
  inFlight: 2,
  efficiency: {
    averageSeconds: 1260,
    firstPassRate: 90,
    currentDwellSeconds: 180,
    bottleneck: null,
    distribution: [],
  },
  satisfaction: { average: 4.5, count: 4, people: 3, latest: null },
};
it("keeps run history off the directory and selects the exact workflow node", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"),
    root = createRoot(host),
    open = vi.fn();
  try {
    await act(async () => root.render(<WorkflowCard flow={flow} open={open} />));
    expect(host.querySelectorAll("dt")).toHaveLength(4);
    expect(Array.from(host.querySelectorAll("dd"), (n) => n.textContent)).toEqual([
      "21 次",
      "21 分 / 90%",
      "★ 4.5",
      "2 件",
    ]);
    expect(host.querySelector("details")).toBeNull();
    expect(host.textContent).not.toContain("评测官");
    expect(host.textContent).toContain("查看节点与运行记录");
    await act(async () => host.querySelector("button")?.click());
    expect(open).toHaveBeenCalledWith({ mode: "detail", flow });
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
it("maps the historical evolution-org default workflow name in the strip", () => {
  expect(displayInternalWorkflowName("需求研发交付流", "我的 AI 进化组织")).toBe("自我进化评审流");
  expect(displayInternalWorkflowName("需求研发交付流", "甲组")).toBe("需求研发交付流");
});

it("distinguishes a zero measurement from absent runs and ratings", () => {
  expect(duration(0)).toBe("0 秒");
  expect(rate(0)).toBe("0%");
  expect(duration(null)).toBe("暂无");
  expect(rate(null)).toBe("暂无");
  expect(
    stars({ ...flow, satisfaction: { average: null, people: 0, count: 0, latest: null } }),
  ).toBe("待评分");
});

it("shows just the primary workflow, disclosure and scoped detail link, then only the path", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"),
    root = createRoot(host);
  try {
    const strip = (item: Workflow) => (
      <MemoryRouter initialEntries={["/app/bot?spaceId=a"]}>
        <WorkflowStrip
          workflows={[{ ...flow, name: "已停用流程", enabled: false }, item]}
          teamId="team/a"
          spaceId="a b"
        >
          <div data-node="verify">复核 · 评测官</div>
        </WorkflowStrip>
      </MemoryRouter>
    );
    await act(() => root.render(strip(flow)));
    const toggle = () => host.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    expect(host.querySelector("[data-flow-name]")?.textContent).toBe(flow.name);
    expect(host.querySelector("[data-flow-version]")?.textContent).toBe("v3");
    expect(host.textContent).toContain("2 项在途");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelectorAll("a,button")).toHaveLength(2);
    expect(host.querySelector("a")?.getAttribute("href")).toBe(
      "/w/org/ai-workflow?spaceId=a+b&orgId=team%2Fa",
    );
    expect(host.querySelector("a")?.textContent).toContain("查看详情");
    expect(host.querySelector("[data-node]")).toBeNull();
    await act(() => toggle().click());
    expect(toggle().textContent).toContain("收起");
    expect(host.querySelector("[data-node]")?.textContent).toContain("评测官");
    expect(host.querySelector("article,dl")).toBeNull();
    expect(host.querySelectorAll("a,button")).toHaveLength(2);
    expect(host.textContent).not.toMatch(/在途与拓扑|节点与记录|建议|使用次数|满意度/);
    await act(() => toggle().click());
    expect(host.querySelector("[data-node]")).toBeNull();
    await act(() => root.render(strip({ ...flow, inFlight: 0 })));
    expect(host.textContent).not.toContain("项在途");
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
