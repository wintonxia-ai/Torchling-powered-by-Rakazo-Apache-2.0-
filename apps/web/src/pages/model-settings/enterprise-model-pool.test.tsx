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
      "新增连接",
      "审批",
      "电脑",
      "媒体",
      "用于看懂电脑屏幕并操作点击与输入（选填：未启用云电脑或桌面视觉操控时可留空，不影响日常对话与审批）。",
      "用于生成图片或视频（选填：未启用 AI 生图/生视频时可留空，具体能力取决于所选模型）。",
      "google/veo-3.1-lite",
      "本机 Harness",
    ])
      expect(host.textContent).toContain(title);
    await act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === "轮换密钥")!.click();
    });
    expect(host.textContent).toContain("2 个模型将一起更新");
    expect(host.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe("");
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
});
