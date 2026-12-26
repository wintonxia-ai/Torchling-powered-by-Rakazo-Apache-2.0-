// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../../lib/query/query-root.test-support";
import { InspectorDrawer } from "./InspectorDrawer";
import type { Graph, Space } from "./schemas";

vi.mock("../../../../shell-v3/workspace-context", () => ({
  useWorkspace: () => ({
    data: {
      spaces: [
        { id: "spc_ai", kind: "ai-organization" },
        { id: "spc_proj", kind: "project" },
        { id: "spc_share", kind: "shared" },
      ],
    },
  }),
}));

const spaces: Space[] = [
  {
    spaceId: "spc_ai",
    spaceKind: "ai_org",
    partyKey: "ai/1",
    name: "产品规划中心",
    ownerId: "u1",
    ownerName: "夏总",
    ownedByMe: true,
    assignees: [{ kind: "bot", id: "b1", name: "产品主 Bot", isLeader: true }],
  },
  {
    spaceId: "spc_proj",
    spaceKind: "space",
    partyKey: "project/1",
    name: "储能交付",
    ownerId: "u1",
    ownerName: "夏总",
    ownedByMe: true,
    assignees: [{ kind: "bot", id: "b2", name: "项目助手", isLeader: true }],
  },
  {
    spaceId: "spc_share",
    spaceKind: "space",
    partyKey: "shared/1",
    name: "共享资料",
    ownerId: "u1",
    ownerName: "夏总",
    ownedByMe: true,
    assignees: [{ kind: "user", id: "u1", name: "夏总" }],
  },
];

const graph: Graph = {
  nodes: [
    {
      nodeId: "n1",
      title: "需求",
      spaceId: "spc_proj",
      spaceKind: "space",
      partyKey: "project/1",
      spaceName: "储能交付",
      assigneeBotId: "b2",
      assigneeUserId: null,
      assigneeLabel: "项目助手",
      duty: "推进交付",
      joinMode: "all",
      initiatorPolicy: { mode: "start_space_members", principalIds: [] },
      x: 0,
      y: 0,
    },
  ],
  edges: [],
};

let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("labels a project space separately from a shared space", async () => {
  await act(async () =>
    root.render(
      <InspectorDrawer
        choice={{ kind: "node", id: "n1" }}
        modified={() => {}}
        openInternalWorkflow={() => {}}
        graph={graph}
        design={{ name: "流", description: "", graph }}
        spaces={spaces}
        apply={() => {}}
        close={() => {}}
        disabled={false}
      />,
    ),
  );
  const trigger = document.querySelector('[aria-label="所属空间"]');
  expect(trigger?.textContent).toContain("「项目空间」");
  await act(async () => (trigger as HTMLElement | null)?.click());
  const labels = [...document.querySelectorAll('[role="option"]')].map((node) => node.textContent);
  expect(labels.some((text) => text?.includes("「AI 组织」"))).toBe(true);
  expect(labels.some((text) => text?.includes("「项目空间」储能交付"))).toBe(true);
  expect(labels.some((text) => text?.includes("「共享空间」共享资料"))).toBe(true);
});
