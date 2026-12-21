// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BotDriveAccess } from "./BotDriveAccess";

vi.mock("../workspace-context", () => ({ useWorkspace: () => ({ data: { uid: "sample" } }) }));
const { overview, delegate } = vi.hoisted(() => ({ overview: vi.fn(), delegate: vi.fn() }));
vi.mock("./client", () => ({
  failure: String,
  client: () => async (op: string, body: unknown) => {
    if (op === "overview") return overview();
    if (op === "delegate") return delegate(body);
    if (op !== "status") throw Error(op);
    return {
      bound: true,
      version: "local-synthetic",
      bots: ["first", "second"].map((id) => ({
        id,
        name: "进化官",
        role: "access",
        root: null,
        spaceName: "不可作为授权依据",
      })),
    };
  },
}));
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
const buttons = (name: string) =>
  [...dom.querySelectorAll("button")].filter((b) => b.textContent === name);
function button(name: string, index: number) {
  const row = buttons(name)[index];
  if (!row) throw Error("未找到操作按钮 " + name);
  return row;
}
async function blocked() {
  const saves = buttons("保存"),
    revokes = buttons("撤销");
  expect(saves).toHaveLength(2);
  expect(revokes).toHaveLength(2);
  expect(dom.textContent).toContain("归属待核实");
  expect(button("保存", 0).disabled).toBe(true);
  expect(button("撤销", 0).disabled).toBe(true);
  expect(dom.querySelector<HTMLButtonElement>('[aria-label$="的访问权限"]')?.disabled).toBe(true);
  await act(async () => {
    button("保存", 0).click();
    button("撤销", 0).click();
  });
  expect(delegate).not.toHaveBeenCalled();
}
it("目录失败及重试中两条同名既有授权均不可变更，恢复后只撤销第一行对应的 ID", async () => {
  const pending = deferred<ReturnType<typeof roster>>();
  overview.mockRejectedValueOnce(Error("目录中断")).mockReturnValueOnce(pending.promise);
  await act(async () => root.render(<BotDriveAccess />));
  await blocked();
  await act(async () => {
    button("保存", 1).click();
    button("撤销", 1).click();
  });
  expect(delegate).not.toHaveBeenCalled();
  await act(async () => button("重新核实 Bot 归属", 0).click());
  await blocked();
  await act(async () => pending.resolve(roster("second", "first")));
  const revoke = button("撤销", 0);
  expect(revoke.getAttribute("aria-label")).toContain("研发部");
  expect(button("撤销", 1).getAttribute("aria-label")).toContain("产品部");
  expect(button("保存", 0).disabled).toBe(false);
  await act(async () => revoke.click());
  expect(delegate.mock.calls).toEqual([
    [{ version: "local-synthetic", bot: "first", role: "revoke", root: "" }],
  ]);
});
it.each([
  ["缺少", roster("second")],
  ["冲突", roster("first", "second", "first")],
] as const)("目录%s目标映射时不按同名或序号变更授权", async (_, data) => {
  overview.mockResolvedValueOnce(data);
  await act(async () => root.render(<BotDriveAccess />));
  await blocked();
  expect(buttons("重新核实 Bot 归属")).toHaveLength(1);
  expect(button("撤销", 1).disabled).toBe(false);
});
it("切回页面刷新时不沿用上次已核实的映射", async () => {
  const pending = deferred<ReturnType<typeof roster>>();
  overview.mockResolvedValueOnce(roster("first", "second")).mockReturnValueOnce(pending.promise);
  await act(async () => root.render(<BotDriveAccess />));
  expect(button("撤销", 0).disabled).toBe(false);
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await blocked();
  await act(async () => pending.resolve(roster("second")));
  await blocked();
});
