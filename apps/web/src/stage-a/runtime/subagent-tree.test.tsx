// @vitest-environment jsdom
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { SubagentTreeGroup } from "../../components/messages/SubagentTreeGroup";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@rakazo/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children: string }) => <p>{children}</p>,
}));
it("expands nested timelines and locks just the requested child until its state arrives", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const stop = vi.fn(async () => {});
  const node = {
    name: "资料",
    task: "检查",
    status: "running" as const,
    canCancel: true,
    steps: [{ stepId: "s", category: "读取", detail: "目录", status: "completed" as const }],
  };
  const nodes = [
    { ...node, subagentId: "a", canCancel: false },
    { ...node, name: "乙", subagentId: "b", parentSubagentId: "a" },
    { ...node, name: "丙", subagentId: "c" },
  ];
  const render = () =>
    flushSync(() => root.render(<SubagentTreeGroup runId="tree" nodes={nodes} onStop={stop} />));
  const buttons = () =>
    Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-label^="停止"]'));
  try {
    render();
    expect(buttons()).toHaveLength(1);
    flushSync(() => host.querySelector<HTMLButtonElement>("button")?.click());
    expect(host.querySelectorAll("summary")).toHaveLength(3);
    const [b, c] = buttons();
    flushSync(() => {
      b?.click();
      b?.click();
    });
    expect(stop).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledWith("b");
    expect(b?.disabled).toBe(true);
    expect(c?.disabled).toBe(false);
    flushSync(() => root.render(null));
    render();
    expect(host.querySelectorAll("summary")).toHaveLength(3);
    stop.mockRejectedValueOnce(Error("offline"));
    flushSync(() => buttons()[1]?.click());
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toBeTruthy());
    expect(buttons()[1]?.disabled).toBe(false);
  } finally {
    root.unmount();
    host.remove();
  }
});
