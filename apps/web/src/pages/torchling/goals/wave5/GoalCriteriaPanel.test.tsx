// @vitest-environment jsdom
import { act } from "react";
import { expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../../lib/query/query-root.test-support";
import { GoalCriteriaPanel } from "./GoalCriteriaPanel";

it.each([
  [404, "暂时无法核对达成条件。"],
  [403, "当前无权核对达成条件。"],
  [409, "目标版本已变化"],
  [500, "暂时无法核对达成条件。"],
  [200, "暂未配置可核对的达成条件。"],
  [200, "还有 1 项必需任务未获批准。", "linked"],
  [200, "达成条件与当前目标不一致", "stale"],
] as const)(
  "keeps readiness status %s distinct and uses the addressed space",
  async (status, message, scenario?: string) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const request = vi.fn(async () =>
      Response.json(
        {
          goalId: "goal",
          goalRevision: scenario === "stale" ? 4 : 3,
          criteriaVersion: 1,
          requiredTasks:
            scenario === "linked" ? [{ workId: "work", reviewDecision: "pending" }] : [],
          items:
            scenario === "linked"
              ? [
                  {
                    criterionId: "delivery",
                    title: "验收",
                    state: "missing",
                    evidenceRequirement: "交付报告",
                  },
                ]
              : [],
          milestones: [],
          ready: false,
        },
        { status },
      ),
    );
    vi.stubGlobal("fetch", request);
    const host = document.createElement("div");
    const root = createQueryRoot(host);
    try {
      await act(async () =>
        root.render(
          <GoalCriteriaPanel
            address={{ goalId: "goal", spaceId: "team" }}
            uid="owner"
            revision={3}
            active
            busy={false}
          />,
        ),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5);
      });
      expect(request).toHaveBeenCalledTimes(1);
      expect(request).toHaveBeenCalledWith(
        "/api/torchling/goals/goal/readiness",
        expect.objectContaining({
          method: "GET",
          headers: expect.objectContaining({ "x-rakazo-space-id": "team" }),
        }),
      );
      expect(host.textContent).toContain(message);
      if (status !== 200) expect(host.textContent).toContain("重新读取");
      if (status === 404) {
        expect(host.textContent).not.toMatch(/版本|权限|无权/);
        await act(async () => host.querySelector("button")!.click());
        expect(request).toHaveBeenCalledTimes(2);
      }
    } finally {
      await act(async () => root.unmount());
      root.queryClient.clear();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  },
);
