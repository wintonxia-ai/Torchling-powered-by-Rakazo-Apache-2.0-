// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SpaceMembers } from "./BotDriveAccess";
import type { Space } from "./client";

vi.mock("../workspace-context", () => ({ useWorkspace: () => ({ data: { uid: "sample" } }) }));
const { overview } = vi.hoisted(() => ({ overview: vi.fn() }));
vi.mock("./client", () => ({ failure: String, client: () => overview }));
const roster = (...ids: string[]) => ({
  uid: "sample",
  spaces: ids.map((id, i) => ({
    id: "space-" + i,
    name: i ? "研发部" : "产品部",
    kind: "project",
    humans: [],
    bots: [{ id, name: "进化官" }],
  })),
});
const dom = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.appendChild(dom);
  root = createRoot(dom);
});
afterEach(async () => {
  await act(async () => root.unmount());
  dom.remove();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("keeps local grants disabled until the two bots with the same name have verified homes", async () => {
  overview
    .mockRejectedValueOnce(Error("目录中断"))
    .mockResolvedValueOnce(roster("second", "first"));
  const request = vi.fn().mockResolvedValue({
    targets: ["first", "second"].map((id) => ({
      id,
      kind: "bot",
      name: "进化官",
      role: "access",
    })),
  });
  await act(async () =>
    root.render(
      <SpaceMembers space={{ id: "local", kind: "private" } as Space} request={request} />,
    ),
  );
  const controls = () => [...dom.querySelectorAll<HTMLButtonElement>('button[aria-label$="权限"]')];
  expect(controls().map((b) => b.disabled)).toEqual([true, true]);
  const retry = [...dom.querySelectorAll("button")].find(
    (b) => b.textContent === "重新核实 Bot 归属",
  );
  await act(async () => retry?.click());
  expect(controls().map((b) => b.disabled)).toEqual([false, false]);
  expect(controls()[0]?.getAttribute("aria-label")).toContain("研发部");
  expect(request.mock.calls).toEqual([["members", { space: "local" }]]);
});
