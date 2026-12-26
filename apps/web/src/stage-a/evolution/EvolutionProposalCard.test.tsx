// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import type { Controls } from "./EvolutionProposalCard";
import { EvolutionProposalCard } from "./EvolutionProposalCard";
import type { Proposal } from "./schemas";

const item: Proposal = {
  id: "22222222-2222-4222-8222-222222222222",
  kind: "skill",
  state: "pending",
  teamName: "评测组",
  title: "调整校验步骤",
  targetRef: "skill:check",
  targetLabel: "文件校验",
  summary: "先校验，再记录",
  baseRevision: "1",
  baseDigest: "a".repeat(64),
  diffDigest: "b".repeat(64),
  requiresScopeExpansion: false,
  createdAt: "2026-12-20T00:00:00Z",
  expiresAt: "2026-12-20T00:30:00Z",
  canDecide: true,
};
const preview = {
  ...item,
  serverNow: item.createdAt,
  targetUrl: "/w/skills",
  diffSummary: {
    kind: "skill",
    mode: "upgrade",
    skillId: "check",
    skillName: item.targetLabel,
    sourceLabel: "组织技能",
    beforeDigest: item.baseDigest,
    afterDigest: item.diffDigest,
    fullBodyPreview: item.summary,
    bodyDiffHunks: [],
    scopeBefore: [],
    scopeAfter: [],
    addedSpaces: [],
    requiresScopeExpansion: false,
    remount: false,
    targetBots: [],
  },
};
const scores = {
  role_fulfillment: 4.5,
  goal_attainment: 5,
  task_quality: 3,
  proactivity: 0,
  collaboration: 4,
  resource_efficiency: 2,
};
const run = {
  proposalId: item.id,
  runStage: "regression_verify",
  scoresJson: scores,
  baselineScores: { ...scores, role_fulfillment: 3 },
  humanWaitExemptApplied: false,
  vetoTriggered: false,
  vetoReasons: [],
  costFen: 125,
  verdict: "pass",
};

let root: ReturnType<typeof createQueryRoot>;
let host: HTMLDivElement;
let controls: Controls;
const summary = vi.fn<() => Response | Promise<Response>>();
const request = vi.fn(async (url: string, init: RequestInit) => {
  if (url.endsWith("/preview")) return Response.json(preview);
  const path = new URL(url, "https://test.example");
  if (
    path.pathname === "/api/v1/torchling/stage-a/evolution-proposals/eval/summary" &&
    path.searchParams.get("proposalId") === item.id &&
    path.searchParams.get("limit") === "1" &&
    new Headers(init.headers).get("x-rakazo-space-id") === "org" &&
    init.cache === "no-store"
  )
    return summary();
  throw Error(`Unexpected request ${url}`);
});
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  request.mockClear();
  summary.mockReset().mockImplementation(() => Response.json({ items: [run] }));
  vi.stubGlobal("fetch", request);
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
  controls = {
    target: { user: "owner", space: "org", teamId: "team" },
    busy: false,
    deadline: () => Infinity,
    reset: vi.fn(),
    decide: vi.fn(),
    reconcile: vi.fn(),
    refused: vi.fn(),
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});
const panel = () => document.querySelector('[aria-label="六维评价"]');
const button = (label: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === label)!;
async function draw(user = "owner") {
  await act(async () =>
    root.render(
      <QueryUserProvider value={user}>
        <EvolutionProposalCard
          item={item}
          controls={{ ...controls, target: { ...controls.target, user } }}
        />
      </QueryUserProvider>,
    ),
  );
}
async function review() {
  await draw();
  expect(request).not.toHaveBeenCalled();
  await act(async () => button("核对差异").click());
  await vi.waitFor(async () => {
    await act(flush);
    expect(button("确认生效")).toBeTruthy();
    expect(summary).toHaveBeenCalledOnce();
  });
}

it("reads one authorized summary on review, displaying all six scores, the comparison, green light and cost", async () => {
  await review();
  const section = panel()!;
  expect([...section.querySelectorAll("dt")].map((node) => node.textContent)).toEqual([
    "岗位履职",
    "目标达成",
    "任务质量",
    "主动性",
    "协作能力",
    "资源效率",
  ]);
  expect(section.textContent).toContain("3 → 4.5");
  expect(section.textContent).toContain("0 → 0");
  expect(section.textContent).toContain("合规、权限、安全未触发否决");
  expect(section.querySelector(".bg-success")).toBeTruthy();
  expect(section.textContent).toContain("单次回归 ¥1.25");
  expect(section.textContent).not.toContain("免责");
  expect(button("确认生效").disabled).toBe(false);
});

it("renders a wait exemption for the two protected dimensions without scoring unmeasured values as zero", async () => {
  summary.mockImplementation(() =>
    Response.json({
      items: [
        {
          ...run,
          humanWaitExemptApplied: true,
          costFen: 200,
          scoresJson: { ...scores, goal_attainment: null, proactivity: null, collaboration: null },
        },
      ],
    }),
  );
  await review();
  const section = panel()!;
  expect(section.textContent).toContain("等待人类决策，公平免责");
  expect(section.textContent).toContain("单次回归 ¥2.00");
  expect(section.textContent).toContain("目标达成免责");
  expect(section.textContent).toContain("主动性免责");
  expect(section.textContent).toContain("协作能力未测");
  expect(section.querySelectorAll("[style]")).toHaveLength(3);
});

it("shows all veto reasons with a red light and allows only rejection", async () => {
  summary.mockImplementation(() =>
    Response.json({
      items: [
        {
          ...run,
          vetoTriggered: true,
          vetoReasons: ["compliance", "permission_boundary", "security"],
          verdict: "rejected",
        },
      ],
    }),
  );
  await review();
  expect(panel()?.textContent).toContain("一票否决（合规、权限边界、安全）");
  expect(panel()?.querySelector(".bg-destructive")).toBeTruthy();
  expect(button("确认生效").disabled).toBe(true);
  await act(async () => button("确认生效").click());
  expect(controls.decide).not.toHaveBeenCalled();
  await act(async () => button("拒绝").click());
  expect(controls.decide).toHaveBeenCalledWith(expect.objectContaining({ accept: false }));
});

it("keeps a legacy proposal with no evaluation actionable and free of empty labels", async () => {
  summary.mockImplementation(() => Response.json({ items: [] }));
  await review();
  expect(panel()).toBeNull();
  expect(button("确认生效").disabled).toBe(false);
});

it("does not treat a disabled evaluation rollout as revoked proposal access", async () => {
  summary.mockImplementation(() => Response.json({ code: "FEATURE_DISABLED" }, { status: 403 }));
  await review();
  expect(panel()).toBeNull();
  expect(controls.refused).not.toHaveBeenCalled();
  expect(button("确认生效").disabled).toBe(false);
});

it("does not show a passing light or allow confirmation for an over-budget response", async () => {
  summary.mockImplementation(() => Response.json({ items: [{ ...run, costFen: 201 }] }));
  await review();
  expect(panel()).toBeNull();
  expect(button("确认生效").disabled).toBe(true);
  summary.mockImplementation(() => Response.json({ items: [run] }));
  await act(async () => {
    button("重试读取评价").click();
    await flush();
  });
  await vi.waitFor(() => expect(button("确认生效").disabled).toBe(false));
  expect(panel()?.textContent).toContain("单次回归 ¥1.25");
});

it.each([401, 403])(
  "withdraws the current summary and decision after a %i on revalidation",
  async (status) => {
    await review();
    expect(panel()).toBeTruthy();
    summary.mockImplementation(() => Response.json({ code: "ACCESS_REVOKED" }, { status }));
    await act(async () => {
      await root.queryClient.invalidateQueries({ predicate: (q) => q.queryKey.includes("eval") });
      await flush();
    });
    await vi.waitFor(() =>
      expect(controls.refused).toHaveBeenCalledWith(expect.objectContaining({ status }), item),
    );
    expect(panel()).toBeNull();
    expect(button("确认生效")).toBeUndefined();
  },
);

it("does not carry a previous account's summary into a new session, even before the next response", async () => {
  await review();
  const next = deferred<Response>();
  summary.mockImplementation(() => next.promise);
  await draw("next-owner");
  expect(panel()).toBeNull();
  expect(summary).toHaveBeenCalledTimes(2);
  await act(async () => {
    next.resolve(Response.json({ items: [{ ...run, proposalId: "unrelated" }] }));
    await flush();
  });
  expect(panel()).toBeNull();
  await vi.waitFor(() =>
    expect(
      root.queryClient.getQueryCache().findAll({
        predicate: (q) => q.queryKey.includes("eval") && q.queryKey.includes("owner"),
      }),
    ).toHaveLength(0),
  );
});
