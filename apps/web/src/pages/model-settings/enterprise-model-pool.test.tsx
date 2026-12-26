// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AdminDefaultsPage } from "../auth/AdminDefaultsPage";
import { CompanyUsageTable } from "../auth/CompanyUsageTable";

const { pool, managePool } = vi.hoisted(() => ({ pool: vi.fn(), managePool: vi.fn() }));
vi.mock("../../lib/query/space-rpc", () => ({
  useSpaceRpc: () => ({ models: { organizationConnections: { pool, managePool } } }),
}));
vi.mock("../../lib/query/query", () => ({
  useSave: ({ save }: { save: (v: undefined, rpc: unknown) => Promise<void> }) => ({
    pending: false,
    run: () => save(undefined, { models: { organizationConnections: { managePool } } }),
  }),
  useSpaceQueries: () => {
    throw Error("deployment access is forbidden");
  },
}));
vi.mock("../settings/UsageSettingsPanel", () => ({
  UsageSettingsPanel: () => {
    throw Error("personal breakdown is forbidden");
  },
}));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it.each([true, false, undefined])(
  "validates enterprise reporting before displaying members (%s)",
  async (enterprise) => {
    const people = ["甲", "乙", "丙", "丁"].map((id) => ({ id, name: id, email: "" }));
    const fetcher = vi.fn(async () =>
      Response.json({ enterprise, self: "owner", people, rows: [] }),
    );
    vi.stubGlobal("fetch", fetcher);
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(<CompanyUsageTable enterpriseOnly />);
      });
      expect(fetcher).toHaveBeenCalledWith(
        "/api/v1/torchling/workspaces?view=enterpriseUsage&range=all",
        expect.objectContaining({ cache: "no-store" }),
      );
      if (enterprise) {
        expect(host.textContent).toContain("企业总量");
        for (const p of people) expect(host.textContent).toContain(p.name);
      } else {
        expect(host.textContent).toContain("未能确认企业范围");
        expect(host.textContent).not.toContain("甲");
      }
      expect(host.textContent).not.toContain("我的空间");
    } finally {
      await act(async () => root.unmount());
    }
  },
);
it("shows the company editor with no server-admin or deployment request", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const client = new QueryClient();
  const state = {
    revision: 1,
    monthlyBudgetCny: 120,
    presets: [
      {
        name: "视觉预设",
        modelId: "Vision-X",
        provider: "openai-compatible",
        baseUrl: "https://example.test/v1",
        supportsImages: true,
      },
      {
        name: "火山引擎方舟",
        provider: "volcengine-ark",
        modelId: "media-new",
        mediaKind: "image",
      },
    ],
    connections: [
      {
        id: "pool-a",
        provider: "xiaomi",
        modelId: "mimo-v2.6-flash",
        enabled: true,
        label: "Flash",
        groupSize: 2,
        media: false,
      },
      {
        id: "ark",
        provider: "volcengine-ark",
        modelId: "old-endpoint",
        label: "图像",
        enabled: true,
        groupSize: 1,
        media: true,
      },
    ],
    roles: [{ role: "main", position: 0, id: "pool-a" }],
  };
  pool.mockResolvedValue(state);
  client.setQueryData(["enterprise-pool", "owner"], state);
  try {
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <AdminDefaultsPage surface="embedded" userId="owner" />
        </QueryClientProvider>,
      );
    });
    expect(pool).toHaveBeenCalled();
    for (const title of [
      "企业云模型管理",
      "火山引擎方舟",
      "新增连接",
      "审批",
      "电脑",
      "留空时若默认主模型支持视觉将自动继承",
      "生图模型（选填）",
      "生视频模型（选填）",
      "默认锁 4 秒 720P 极速档",
      "高端影视视频档需管理员显式解锁",
      "企业月预算",
      "请先绑定本机执行端。",
    ])
      expect(host.textContent).toContain(title);
    expect(host.textContent).not.toContain("Harness");
    await act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === "轮换密钥")!.click();
    });
    expect(host.textContent).toContain("2 个模型将一起更新");
    await act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === "取消")!.click();
    });
    await act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === "新增连接")!.click();
    });
    expect(host.querySelector<HTMLInputElement>('input[name="modelId"]')?.maxLength).toBe(512);
    expect(host.querySelector<HTMLInputElement>('input[maxlength="80"]')?.value).toBe("Vision-X");
    expect(host.querySelector('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("true");
    const budget = host.querySelector<HTMLInputElement>('input[name="budget"]')!;
    expect(budget.value).toBe("120");
    budget.value = "200.25";
    await act(async () => {
      budget.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(managePool).toHaveBeenCalledWith({
      action: "budget",
      revision: 1,
      monthlyBudgetCny: 200.25,
    });
    expect(host.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe("");
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
});
