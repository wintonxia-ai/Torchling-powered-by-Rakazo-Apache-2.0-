// @vitest-environment jsdom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { EnterpriseAccess } from "../../../shell-v3/enterprise-access";
import { useQuickBar } from "./useQuickBar";

vi.hoisted(() => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
  vi.stubEnv("VITE_TORCHLING_ISOLATED_GOVERNANCE", undefined);
});
vi.mock("../../../lib/query/query", () => ({ useQueryUserId: () => "self" }));
const refetch = vi.fn();
vi.mock("../../torchling/permissions/client", () => ({
  usePolicy: () => ({ query: { data: { skills: [], connectors: [] }, refetch } }),
}));
function QuickBar() {
  const bar = useQuickBar({
    botId: "bot",
    text: "",
    change: vi.fn(),
    field: { current: null },
    pick: vi.fn(),
  });
  return (
    <>
      {bar.toolbar}
      {bar.ring}
    </>
  );
}
afterEach(() => vi.unstubAllGlobals());
it.each(["owner", "admin", "member"])(
  "TLP1-02/03 %s sees attachments only in plus, commands in slash and no unavailable ring",
  async (role) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubEnv("VITE_TORCHLING_V3", "1");
    const host = document.body.appendChild(document.createElement("div"));
    const root = createQueryRoot(host);
    try {
      await act(async () =>
        root.render(
          <EnterpriseAccess.Provider value={{ uid: "self", admin: role !== "member" }}>
            <QuickBar />
          </EnterpriseAccess.Provider>,
        ),
      );
      expect(host.innerHTML).not.toContain("上下文余量暂不可用");
      const click = (label: string) =>
        act(async () =>
          host.querySelector<HTMLButtonElement>('[aria-label="' + label + '"]')!.click(),
        );
      await click("快捷菜单");
      const menu = () => host.querySelector('section[aria-label="快捷操作"]')!;
      expect(menu().textContent).toContain("上传文件 / 图片");
      expect(menu().textContent).not.toMatch(/指令|插件|连接器|暂无可用连接|计划|目标/);
      await click("技能与指令");
      expect(menu().textContent).toContain("压缩上下文");
      expect(menu().textContent).not.toMatch(/连接器|暂无可用连接/);
    } finally {
      await act(async () => root.unmount());
      root.queryClient.clear();
      host.remove();
      vi.unstubAllEnvs();
    }
  },
);
