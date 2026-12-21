// @vitest-environment jsdom
import type { Bot } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { BotApps } from "./capability-details";
import { workflowTarget } from "./workflow-reference";

const replace = vi.fn(),
  list = vi.fn(),
  catalog = vi.fn();
vi.mock("../plugins/PluginsOverlay", () => ({
  PluginsPanel: ({ activeBotId }: { activeBotId: string }) => {
    catalog(activeBotId);
    return <div>目录 {activeBotId}</div>;
  },
}));
vi.mock("../../lib/query/query", () => ({
  useQueryUserId: () => undefined,
  useSpaceQueries: () => ({
    mcp: {
      assignments: {
        key: () => ["assignments"],
        list: {
          queryOptions: ({ input }: { input: { botId: string } }) => ({
            queryKey: ["assignments", input.botId],
            queryFn: () => list(input),
          }),
        },
      },
      servers: {
        list: {
          queryOptions: () => ({
            queryKey: ["servers"],
            queryFn: async () => [{ id: "office", name: "文档", enabled: true, allBots: false }],
          }),
        },
      },
    },
  }),
  useSave: ({ save }: { save: (input: unknown, rpc: unknown) => Promise<unknown> }) => ({
    run: (input: unknown) => save(input, { mcp: { assignments: { list, replace } } }),
    pending: false,
  }),
}));
let root: ReturnType<typeof createQueryRoot>, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  list.mockImplementation(async ({ botId }) =>
    botId === "primary"
      ? [{ serverId: "office", botId, allowedTools: ["read"], allowAllTools: false }]
      : [],
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
async function render(id: string) {
  await act(async () =>
    root.render(
      <MemoryRouter>
        <BotApps bot={{ id, name: id, spaceId: "home" } as Bot} />
      </MemoryRouter>,
    ),
  );
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).not.toContain("正在读取…");
  });
}
async function click(text: string) {
  const target = [...host.querySelectorAll("button")].find((b) => b.textContent === text);
  expect(target, text).toBeDefined();
  await act(async () => {
    target?.click();
    await flush();
  });
}
it("changes the application catalog, reads and writes together when switching primary and secondary", async () => {
  for (const id of ["primary", "secondary", "primary"]) {
    await render(id);
    expect(host.textContent).not.toContain("完成管理");
    await click("管理应用连接");
    await click("浏览应用目录");
    expect(catalog).toHaveBeenLastCalledWith(id);
    expect(host.textContent).toContain("目录 " + id);
    expect(list).toHaveBeenCalledWith({ botId: id });
    if (id === "secondary") await click("授权全部工具");
    else expect(host.textContent).toContain("撤销授权");
  }
  expect(replace).toHaveBeenCalledExactlyOnceWith({
    botId: "secondary",
    assignments: [{ serverId: "office", allowAllTools: true, allowedTools: [] }],
  });
});
it("keeps the target when revoking a secondary grant and retains other tool limits", async () => {
  const other = { serverId: "other", allowAllTools: false, allowedTools: ["read"] };
  list.mockResolvedValue([{ serverId: "office", allowAllTools: true, allowedTools: [] }, other]);
  await render("secondary");
  await click("管理应用连接");
  await click("撤销授权");
  expect(replace).toHaveBeenCalledExactlyOnceWith({ botId: "secondary", assignments: [other] });
});
it("uses the workflow designer in the target Space and never a workbench overlay", () => {
  for (const draft of [undefined, "new", "saved"]) {
    const url = new URL(
      workflowTarget({ spaceId: "space & team", id: "bot/2" }, draft),
      "https://example.invalid",
    );
    expect(url.pathname).toBe("/w/tasks/workflows");
    expect(url.searchParams.get("spaceId")).toBe("space & team");
    expect(url.searchParams.get("workflow-bot")).toBe("bot/2");
    expect(url.searchParams.get("workflow-draft")).toBe(draft ?? null);
  }
});
