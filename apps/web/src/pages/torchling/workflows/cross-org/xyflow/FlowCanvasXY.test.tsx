// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { arrangeXY, diagnoseConnection } from "../layout";
import type { Graph, ReadonlyGraph } from "../schemas";
import { commandSchema } from "../schemas";
import type { DesignHistoryApi, FlowCanvasXYProps, HistoryEntry } from "./contracts";
import { FlowCanvasXY } from "./FlowCanvasXY";
import { dragPositions, fromXY, layoutPayload, toXY } from "./mapper";
import { useDesignHistory } from "./useDesignHistory";
import {
  button,
  click,
  edge,
  element,
  fixture,
  key,
  mouse,
  node,
  props,
  search,
  setupGeometry,
} from "./xyflow.test-support";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setupGeometry();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => {
    root.unmount();
    await flush();
  });
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "elementFromPoint");
});
async function mount(p: FlowCanvasXYProps) {
  await act(async () => {
    root.render(<FlowCanvasXY {...p} />);
  });
  await act(async () => {
    await flush();
  });
}

it("projects the four roles and leaves IDs out of visible content", async () => {
  const p = props();
  await mount(p);
  expect(
    [...host.querySelectorAll<HTMLElement>("[data-point]")].map((el) => el.dataset.variant),
  ).toEqual(["trigger", "ai_seat", "review_gate", "archive"]);
  expect(host.querySelectorAll("[data-link]")).toHaveLength(3);
  expect(host.querySelectorAll("[data-link][stroke-dasharray]")).toHaveLength(1);
  for (const el of host.querySelectorAll("[aria-label],[title]")) {
    expect([el.getAttribute("aria-label"), el.getAttribute("title")].join(" ")).not.toMatch(
      /spc_|user_|bot_|n_\d/,
    );
  }
  expect(host.textContent).not.toMatch(/spc_|user_|bot_|n_\d/);
  expect(element("[data-canvas]").dataset.zoom).toBeTruthy();
  await click("连线 收集需求 → 起草方案");
  expect(p.inspect).toHaveBeenCalledWith({ kind: "edge", id: "e_0_1" });
});

it("never reads full-only fields or accepts changes for participants", async () => {
  const restricted: ReadonlyGraph = {
    nodes: [0, 1].map((i) => ({
      nodeId: `n_${i}`,
      x: i * 340,
      y: 0,
      title: i ? "复核" : "上游节点",
      duty: "已脱敏",
      spaceLabel: "协作方",
      assigneeLabel: "授权成员",
      spaceId: i ? "spc_beta" : undefined,
      isAuthorizedMemberNode: !!i,
    })),
    edges: [
      {
        ...edge(0),
        get conditionLabel(): string {
          throw Error("private field");
        },
      },
    ],
  };
  const p = props();
  await mount({ ...p, graph: restricted });
  expect(element('[data-variant="masked"]').textContent).toContain("上游节点");
  expect(host.querySelector(".react-flow__node.draggable,.connectable,.wf-port")).toBeNull();
  await click("上游节点");
  await key("Delete");
  await key("A", { shiftKey: true });
  expect(p.requestDelete).not.toHaveBeenCalled();
  expect(host.querySelector("[role=dialog]")).toBeNull();
});

it("round trips the design without leaking XY or display fields into strict commands", () => {
  const graph = fixture();
  const { nodes } = toXY({ ...props(graph), groups: "all" });
  const restored = fromXY(graph, nodes);
  expect(restored).toEqual(graph);
  const command = commandSchema.parse({
    action: "create",
    graph: restored,
    name: "示例",
    description: "",
    publishImmediately: false,
  });
  if (command.action !== "create") throw Error("wrong command");
  expect(command.graph).toEqual({
    nodes: graph.nodes.map(({ spaceName, assigneeLabel, ...node }) => node),
    edges: graph.edges.map(({ grantActive, ...edge }) => edge),
  });
});

function grouped(): Graph {
  return { nodes: [node(0), node(1), { ...node(2, "spc_0"), x: 64, y: 284 }], edges: [edge(0)] };
}
it("recomputes backdrops from absolute points and never saves a group key", () => {
  const graph = grouped(),
    p = props(graph);
  const { nodes } = toXY(p);
  expect(nodes.some((n) => "parentId" in n)).toBe(false);
  const group = nodes[0]!;
  expect(group).toMatchObject({ id: "grp:spc_0", position: { x: 40, y: 36 }, zIndex: -1 });
  const positions = dragPositions(graph, group, { x: -80, y: 76 });
  expect(positions).toEqual({ n_0: { x: 0, y: 120 }, n_2: { x: 0, y: 324 } });
  const next = toXY({ ...p, positions });
  expect(next.nodes[0]?.position).toEqual({ x: -24, y: 76 });
  const layout = layoutPayload(fromXY(graph, next.nodes));
  expect(layout).toEqual([
    { nodeId: "n_0", x: 0, y: 120 },
    { nodeId: "n_1", x: 404, y: 80 },
    { nodeId: "n_2", x: 0, y: 324 },
  ]);
});

it.each([".wf-space-head", ".wf-face"])(
  "commits %s only once after the last drag frame",
  async (selector) => {
    const p = props(grouped());
    await mount(p);
    const target = element(selector);
    await mouse(target, "mousedown");
    await mouse(window, "mousemove", 323, 233);
    await mouse(window, "mousemove", 340, 240);
    expect(p.moveGroup).not.toHaveBeenCalled();
    expect(p.move).not.toHaveBeenCalled();
    await mouse(window, "mouseup", 340, 240);
    if (selector === ".wf-space-head") {
      expect(p.moveGroup).toHaveBeenCalledTimes(1);
      expect(p.moveGroup).toHaveBeenCalledWith({
        n_0: expect.any(Object),
        n_2: expect.any(Object),
      });
      expect(p.move).not.toHaveBeenCalled();
    } else {
      expect(p.move).toHaveBeenCalledTimes(1);
      expect(p.moveGroup).not.toHaveBeenCalled();
    }
  },
);

it("places related siblings together and preserves saved coordinates for cycles", () => {
  const g = { nodes: grouped().nodes, edges: [] };
  expect(arrangeXY(g).get("n_2")).toEqual({ x: 64, y: 284 });
  expect(arrangeXY(g, { direction: "TB", groupBySpace: false }).get("n_2")).toEqual({
    x: 744,
    y: 80,
  });
  expect(arrangeXY(fixture()).get("n_1")).toEqual({ x: 404, y: 80 });
  const cyclic = { ...g, edges: [edge(0), edge(1, 0)] };
  expect(arrangeXY(cyclic).get("n_1")).toEqual({ x: 404, y: 80 });
});

it("diagnoses each rejected connection before opening the inspector", () => {
  const g = grouped();
  expect(diagnoseConnection(g, "n_0", "n_0")).toBe("SELF_NODE");
  expect(diagnoseConnection(g, "n_0", "n_2")).toBe("SAME_SPACE");
  expect(diagnoseConnection(g, "n_0", "n_1")).toBe("DUPLICATE");
  expect(diagnoseConnection(g, "n_1", "n_0")).toBe("CYCLE");
  expect(diagnoseConnection(g, "n_1", "n_2")).toBe("OK");
  expect(diagnoseConnection({ ...g, edges: Array(48).fill(edge(0)) }, "n_1", "n_2")).toBe(
    "EDGE_LIMIT",
  );
});

async function pull(from: number, to: number) {
  const port = element(`[data-point="${to}"] .target`);
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => port });
  await mouse(element(`[data-point="${from}"] .source`), "mousedown");
  await mouse(document, "mousemove", 400, 300);
}
it("dims invalid targets during a drag and keeps same-space guidance actionable after release", async () => {
  const p = props(grouped());
  await mount(p);
  await pull(0, 2);
  expect(element('[data-point="2"]').dataset.dimmed).toBe("true");
  expect(element('[data-testid="cross-org-same-space-guidance"]').textContent).toContain("同空间");
  await mouse(document, "mouseup", 400, 300);
  await mouse(element('[data-point="2"]'), "mouseout");
  await mouse(element(".wf-guidance button"), "click");
  expect(p.openInternalWorkflow).toHaveBeenCalledWith("spc_0");
  expect(p.inspect).not.toHaveBeenCalled();
});
it("accepts a legal drop exactly once", async () => {
  const p = props(grouped());
  await mount(p);
  await pull(1, 2);
  await mouse(document, "mouseup", 400, 300);
  expect(p.inspect).toHaveBeenCalledTimes(1);
  expect(p.inspect).toHaveBeenCalledWith({ kind: "connect", source: "n_1", target: "n_2" });
});
it("opens the same handoff editor by keyboard without a drag", async () => {
  const p = props(grouped());
  await mount(p);
  await click("从起草方案连线");
  expect(button("起草方案").disabled).toBe(true);
  await click("人工复核");
  expect(p.inspect).toHaveBeenCalledWith({ kind: "connect", source: "n_1", target: "n_2" });
  await click("结构清单");
  expect(p.showList).toHaveBeenCalledOnce();
});
it.each(["dblclick", "contextmenu"])(
  "opens on pane %s with only directory candidates",
  async (event) => {
    const p = props();
    await mount(p);
    await mouse(element(".react-flow__pane"), event);
    const dialog = element("[role=dialog]");
    expect(document.activeElement).toBe(element("input"));
    for (const name of ["我的 AI 组织", "我加入的团队空间", "人工审批门", "产物归档"])
      expect(dialog.textContent).toContain(name);
    expect(dialog.textContent).not.toContain("组织 0");
    await search("方计");
    expect(dialog.querySelectorAll("[role=option]")).toHaveLength(3);
    await key("Escape", {}, element("input"));
    expect(dialog.isConnected).toBe(false);
  },
);
it("selects a template with arrows and sends the chosen space and flow position", async () => {
  const p = props();
  await mount(p);
  await key("A", { shiftKey: true });
  await search("周宁");
  const field = element("input");
  await key("ArrowUp", {}, field);
  await key("ArrowUp", {}, field);
  await key("ArrowDown", {}, field);
  await key("Enter", {}, field);
  expect(p.quickAdd).toHaveBeenCalledWith({
    spaceId: "spc_beta",
    variant: "archive",
    position: { x: expect.any(Number), y: expect.any(Number) },
  });
});
it("prevents creation with an empty directory and at capacity", async () => {
  const p = props();
  await mount({ ...p, spaces: [] });
  await click("添加节点");
  expect(host.textContent).toContain("暂无可用协作空间");
  await key("Escape", {}, element("input"));
  const full = props({ nodes: Array.from({ length: 24 }, (_, i) => node(i)), edges: [] });
  await mount(full);
  expect(button("添加节点").disabled).toBe(true);
  await key("A", { shiftKey: true });
  expect(host.textContent).toContain("24 个节点上限");
  expect(host.querySelector("[role=option]")).toBeNull();
});

it("keeps reversible HUD controls separate from graph edits", async () => {
  const p = props();
  p.history.canUndo = true;
  await mount(p);
  await click("空间分组");
  expect(host.querySelectorAll(".wf-space")).toHaveLength(4);
  await click("空间分组");
  expect(host.querySelector(".wf-space")).toBeNull();
  await click("小地图");
  expect(host.querySelector(".react-flow__minimap")).not.toBeNull();
  await click("撤销");
  expect(p.history.undo).toHaveBeenCalledOnce();
  expect(button("重做").disabled).toBe(true);
  await click("自动布局");
  expect(p.organize).toHaveBeenCalledOnce();
  expect(p.move).not.toHaveBeenCalled();
  expect(p.moveGroup).not.toHaveBeenCalled();
});

it("distinguishes in-flight approvals from inactive handoffs", async () => {
  const p = props();
  p.runs = [
    {
      id: "run_1",
      title: "交接",
      state: "waiting_review",
      pauseReason: null,
      workflowAuthVersion: 1,
      activeNodeIds: ["n_1"],
      completedNodeIds: ["n_0"],
      startedByName: "成员",
      startedAt: "2026-12-01T00:00:00Z",
      revision: 1,
      artifactVersion: null,
      canRevokeArtifact: false,
      availableActions: [],
      deliveries: [
        {
          deliveryId: "d1",
          edgeId: "e_1_2",
          fromNodeId: "n_1",
          toNodeId: "n_2",
          deliveryState: "pending_review",
          approvalState: "pending",
        },
      ],
    },
  ];
  await mount(p);
  expect(element('[data-point="1"]').dataset.wfRunState).toBe("active");
  expect(element('[data-point="2"]').dataset.wfRunState).toBe("waiting_review");
  expect(element('[data-tone="review"] .wf-flowing')).toBeDefined();
  await mount({ ...p, paused: true });
  expect(host.querySelector(".wf-flowing")).toBeNull();
  expect(host.querySelectorAll('[data-tone="paused"]')).toHaveLength(3);
});

function entry(value: number): HistoryEntry {
  return {
    design: { name: String(value), description: "", graph: fixture() },
    layoutOnly: value % 2 === 0,
  };
}
let history: DesignHistoryApi;
function History() {
  const [current, restore] = useState(entry(52));
  history = useDesignHistory({ current, enabled: true, restore });
  return (
    <output>
      {current.design.name}/{String(current.layoutOnly)}
    </output>
  );
}
it("limits history to 50, restores layout flags and clears the redo branch", async () => {
  await act(() => root.render(<History />));
  await act(() => {
    for (let i = 0; i < 52; i++) history.push(entry(i));
  });
  for (let i = 0; i < 50; i++) await key("z", { ctrlKey: true });
  expect(host.textContent).toBe("2/true");
  expect(history.canUndo).toBe(false);
  await key("y", { ctrlKey: true });
  expect(host.textContent).toBe("3/false");
  await key("Z", { metaKey: true, shiftKey: true });
  expect(host.textContent).toBe("4/true");
  await act(() => history.push(entry(4)));
  expect(history.canRedo).toBe(false);
  await act(() => history.clear());
  expect(history.canUndo).toBe(false);
});
it("merges adjacent name edits only within 400 ms", async () => {
  await act(() => root.render(<History />));
  const time = vi.spyOn(Date, "now");
  await act(() => {
    time.mockReturnValue(1000);
    history.push(entry(1), "name");
    time.mockReturnValue(1399);
    history.push(entry(2), "name");
    time.mockReturnValue(1799);
    history.push(entry(3), "name");
  });
  await key("z", { metaKey: true });
  expect(host.textContent).toBe("3/false");
  await key("z", { metaKey: true });
  expect(host.textContent).toBe("1/false");
});
it("leaves native edits and modal shortcuts untouched, routes deletion through confirmation", async () => {
  const p = props();
  await act(() =>
    root.render(
      <>
        <History />
        <FlowCanvasXY {...p} />
      </>,
    ),
  );
  await act(() => history.push(entry(1)));
  await click("起草方案");
  for (const tag of ["input", "textarea", "div", "section"]) {
    const field = document.createElement(tag);
    if (tag === "div") field.setAttribute("contenteditable", "true");
    if (tag === "section") {
      field.setAttribute("role", "dialog");
      field.setAttribute("aria-modal", "true");
    }
    host.append(field);
    field.focus();
    const target = tag === "section" ? window : field;
    expect(await key("z", { ctrlKey: true }, target)).toBe(false);
    expect(await key("Backspace", {}, target)).toBe(false);
    expect(await key("Delete", {}, target)).toBe(false);
    expect(await key("A", { shiftKey: true }, target)).toBe(false);
    field.remove();
  }
  expect(history.canUndo).toBe(true);
  expect(p.requestDelete).not.toHaveBeenCalled();
  await key("Delete");
  expect(p.requestDelete).toHaveBeenCalledWith({ kind: "node", id: "n_1" });
  await click("连线 收集需求 → 起草方案");
  await key("Backspace");
  expect(p.requestDelete).toHaveBeenLastCalledWith({ kind: "edge", id: "e_0_1" });
});
