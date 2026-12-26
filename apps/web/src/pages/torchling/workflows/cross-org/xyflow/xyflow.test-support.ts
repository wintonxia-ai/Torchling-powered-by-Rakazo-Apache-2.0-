import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { vi } from "vitest";
import type { Edge, Graph, Node, Space } from "../schemas";
import type { FlowCanvasXYProps } from "./contracts";

export function setupGeometry() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "DOMMatrixReadOnly",
    class {
      m22 = 1;
    },
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private notify: ResizeObserverCallback) {}
      observe(target: Element) {
        this.notify(
          [{ target, contentRect: target.getBoundingClientRect() } as ResizeObserverEntry],
          this,
        );
      }
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains("react-flow__handle")
      ? 12
      : this.style.width.endsWith("px")
        ? parseFloat(this.style.width)
        : 1024;
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains("react-flow__handle")
      ? 12
      : this.style.height.endsWith("px")
        ? parseFloat(this.style.height)
        : 640;
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const port = this.classList.contains("react-flow__handle");
    return new DOMRect(
      port && this.classList.contains("source") ? 242 : 0,
      port ? 68 : 0,
      this.offsetWidth,
      this.offsetHeight,
    );
  });
}

export function space(id: string, name: string, ownedByMe: boolean): Space {
  return {
    name,
    ownedByMe,
    spaceId: id,
    spaceKind: ownedByMe ? "ai_org" : "team",
    partyKey: `org/${id}`,
    ownerId: "user_owner",
    ownerName: ownedByMe ? "林舟" : "周宁",
    assignees: [{ kind: "bot", id: "bot_editor", name: "项目助手" }],
  };
}
export const spaces = [
  space("spc_alpha", "方案设计组", true),
  space("spc_beta", "质量审查组", false),
];

export function node(index: number, spaceId = `spc_${index}`): Node {
  const review = index === 2;
  return {
    nodeId: `n_${index}`,
    title: ["收集需求", "起草方案", "人工复核", "归档交付"][index] ?? `节点 ${index}`,
    spaceId,
    spaceName: `组织 ${index}`,
    spaceKind: "ai_org",
    partyKey: `org/${index}`,
    assigneeBotId: review ? null : "bot_writer",
    assigneeUserId: review ? "user_editor" : null,
    duty: "检查并提交交付物",
    assigneeLabel: review ? "编辑" : "助手",
    joinMode: "any",
    initiatorPolicy: index
      ? null
      : { mode: "designated_principals", principalIds: ["user_editor"] },
    x: 64 + index * 340,
    y: 80,
  };
}
export function edge(i: number, to = i + 1): Edge {
  return {
    edgeId: `e_${i}_${to}`,
    fromNodeId: `n_${i}`,
    toNodeId: `n_${to}`,
    contract: "提交交付说明",
    allowedFields: ["title", "summary", "artifact_ref"],
    requireReview: i === 1,
    conditionLabel: "验收分支",
    grantActive: i !== 2,
  };
}
export function fixture(): Graph {
  return { nodes: [node(0), node(1), node(2), node(3)], edges: [edge(0), edge(1), edge(2)] };
}
export function props(graph = fixture()): FlowCanvasXYProps {
  return {
    graph,
    editable: graph,
    paused: false,
    active: true,
    runs: [],
    spaces,
    inspect: vi.fn(),
    closeInspector: vi.fn(),
    move: vi.fn(),
    moveGroup: vi.fn(),
    organize: vi.fn(),
    quickAdd: vi.fn(),
    requestDelete: vi.fn(),
    showList: vi.fn(),
    openInternalWorkflow: vi.fn(),
    history: { canUndo: false, canRedo: false, undo: vi.fn(), redo: vi.fn() },
  };
}

export function element<T extends HTMLElement = HTMLElement>(selector: string) {
  const found = document.querySelector<T>(selector);
  if (!found) throw Error(`Missing ${selector}`);
  return found;
}
export function button(name: string) {
  return element<HTMLButtonElement>(`button[aria-label="${name}"]`);
}
export async function dispatch(target: EventTarget, event: Event) {
  await act(async () => {
    target.dispatchEvent(event);
    await flush();
  });
  return event.defaultPrevented;
}
export function mouse(target: EventTarget, type: string, x = 300, y = 200) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    buttons: type === "mouseup" ? 0 : 1,
  });
  // Vitest proxies window. JSDOM rejects that proxy in the constructor, D3 reads it on drag.
  Object.defineProperty(event, "view", { value: window });
  return dispatch(target, event);
}
export function key(key: string, options: KeyboardEventInit = {}, target: EventTarget = window) {
  return dispatch(
    target,
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }),
  );
}
export async function click(label: string) {
  await act(async () => {
    button(label).click();
    await flush();
  });
}
export async function search(text: string) {
  const field = element<HTMLInputElement>("input");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, text);
  await dispatch(field, new Event("input", { bubbles: true }));
}
