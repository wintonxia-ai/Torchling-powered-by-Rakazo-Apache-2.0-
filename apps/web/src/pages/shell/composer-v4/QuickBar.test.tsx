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
const policy = {
  data: { skills: [], connectors: [] } as { skills: []; connectors: [] } | undefined,
  isLoading: false,
  isError: false,
  isPending: false,
  refetch,
};
vi.mock("../../torchling/permissions/client", () => ({
  usePolicy: () => ({ query: policy }),
}));
let prepare: ReturnType<typeof useQuickBar>["prepare"];
const pickFile = vi.fn();
function QuickBar() {
  const bar = useQuickBar({
    botId: "bot",
    text: "",
    change: vi.fn(),
    field: { current: null },
    pick: pickFile,
  });
  prepare = bar.prepare;
  return (
    <>
      {bar.toolbar}
      {bar.ring}
      {bar.info}
    </>
  );
}
async function press(el: Element) {
  const opts = { bubbles: true, cancelable: true, button: 0 };
  await act(async () => {
    el.dispatchEvent(new PointerEvent("pointerdown", opts));
    el.dispatchEvent(new MouseEvent("mousedown", opts));
  });
  await act(async () => {
    el.dispatchEvent(new MouseEvent("mouseup", opts));
    (el as HTMLElement).click();
  });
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
      pickFile.mockClear();
      await press(host.querySelector<HTMLButtonElement>('[aria-label="快捷菜单"]')!);
      expect(pickFile).toHaveBeenCalledOnce();
      expect(host.querySelector('section[aria-label="快捷操作"]')).toBeNull();
      const menu = () => host.querySelector('section[aria-label="快捷操作"]')!;
      await press(host.querySelector<HTMLButtonElement>('[aria-label="技能与指令"]')!);
      expect(menu().textContent).toContain("压缩上下文");
      expect(menu().textContent).toContain("目标");
      expect(menu().textContent).toContain("教它做任务");
      expect(menu().textContent).toContain("计划");
      expect(menu().textContent).not.toMatch(/连接器|暂无可用连接|未实现|即将推出/);
      await press(
        [...menu().querySelectorAll("button")].find((b) => b.textContent?.includes("压缩上下文"))!,
      );
      expect(document.body.textContent).toMatch(/保留摘要继续聊|还没有可压缩/u);
    } finally {
      await act(async () => root.unmount());
      root.queryClient.clear();
      host.remove();
      vi.unstubAllEnvs();
    }
  },
);

it("opens a preview for the literal Chinese command without sending it as chat", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubEnv("VITE_TORCHLING_V3", "1");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createQueryRoot(host);
  try {
    await act(async () =>
      root.render(
        <EnterpriseAccess.Provider value={{ uid: "self", admin: false }}>
          <QuickBar />
        </EnterpriseAccess.Provider>,
      ),
    );
    await act(async () => {
      expect(await prepare("/压缩上下文")).toBe("");
    });
    expect(document.body.textContent).toContain("保留摘要继续聊");
  } finally {
    await act(async () => root.unmount());
    root.queryClient.clear();
    host.remove();
    vi.unstubAllEnvs();
  }
});

it("does not leave /torch stuck on the loading slash overlay", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubEnv("VITE_TORCHLING_V3", "1");
  policy.isLoading = true;
  policy.isPending = true;
  policy.data = undefined;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createQueryRoot(host);
  function Slash() {
    const bar = useQuickBar({
      botId: "bot",
      text: "/torch",
      caret: 6,
      change: vi.fn(),
      field: { current: null },
    });
    return bar.toolbar;
  }
  try {
    await act(async () =>
      root.render(
        <EnterpriseAccess.Provider value={{ uid: "self", admin: false }}>
          <Slash />
        </EnterpriseAccess.Provider>,
      ),
    );
    expect(host.textContent).toContain("正在加载…");
    policy.isLoading = false;
    policy.isPending = false;
    policy.isError = true;
    await act(async () =>
      root.render(
        <EnterpriseAccess.Provider value={{ uid: "self", admin: false }}>
          <Slash />
        </EnterpriseAccess.Provider>,
      ),
    );
    expect(host.textContent).not.toContain("正在加载…");
    expect(host.textContent).toMatch(/快捷指令暂时无法加载|无匹配项|压缩上下文/);
  } finally {
    policy.data = { skills: [], connectors: [] };
    policy.isLoading = false;
    policy.isError = false;
    policy.isPending = false;
    await act(async () => root.unmount());
    root.queryClient.clear();
    host.remove();
    vi.unstubAllEnvs();
  }
});

it("S4-P1-01 uses V1.12.5 unified safe attachment accept allowlist without html/exe/js", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubEnv("VITE_TORCHLING_V3", "1");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createQueryRoot(host);
  try {
    await act(async () =>
      root.render(
        <EnterpriseAccess.Provider value={{ uid: "self", admin: false }}>
          <QuickBar />
        </EnterpriseAccess.Provider>,
      ),
    );
    const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]');
    expect(fileInput).toBeTruthy();
    const accept = fileInput?.getAttribute("accept") ?? "";
    for (const allowed of [".docx", ".xlsx", ".pptx", "application/pdf", ".obj", ".svg", ".dxf"]) {
      expect(accept).toContain(allowed);
    }
    for (const blocked of [".html", ".exe", ".js", "text/html"]) {
      expect(accept).not.toContain(blocked);
    }
  } finally {
    await act(async () => root.unmount());
    root.queryClient.clear();
    host.remove();
    vi.unstubAllEnvs();
  }
});
