// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BotPositions } from "./bot-positions";

vi.mock("../../lib/query/query", () => ({ useQueryUserId: () => "employee" }));
const api = vi.fn<typeof fetch>();
let client: QueryClient;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const ok = (json: unknown) => Response.json(json);
beforeEach(() => {
  api.mockReset();
  vi.stubGlobal("fetch", api);
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  vi.unstubAllGlobals();
});
async function render(id: string) {
  const bot = { id, spaceId: "my-space" };
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <BotPositions bot={bot} compact />
        <BotPositions bot={bot} />
      </QueryClientProvider>,
    ),
  );
}
async function expectText(selector: string, text: string) {
  await vi.waitFor(async () => {
    await act(async () => {
      await flush();
    });
    expect(container.querySelector(selector)?.textContent).toContain(text);
  });
}

it("uses the same Bot and space for both views and omits roles from other Bots", async () => {
  api.mockImplementation(async (url, init) => {
    if(String(url).includes("/torchling/positions?")) {
 const bot=new URL(String(url),"http://localhost").searchParams.get("bot");
 return ok({kind:bot==="chief"?"private":"shared",revision:0,roles:["ROLE-001"],options:[{id:"ROLE-001",name:"私人主助手",duties:"协调"}]});
 }
    expect(new Headers(init?.headers).get("x-rakazo-space-id")).toBe("my-space");
    const botId = new URL(String(url)).searchParams.get("botId");
    return ok({ botId, position: botId === "expert" ? { name: "技术评审员", revision: 3 } : null });
  });
  for (const [id, expected] of [
    ["chief", "私人主助手"],
    ["expert", "技术评审员"],
    ["other", "暂无生效岗位"],
  ] as const) {
    await render(id);
    await expectText("[data-testid=profile-current-positions]", expected);
    await expectText("[data-testid=workbench-current-positions]", expected);
  }
  expect(container.textContent).not.toContain("技术评审员");
  expect(api.mock.calls.filter(([url]) => String(url).includes("botId=expert"))).toHaveLength(1);
});

it("drops a cached public position when access is denied, and never displays an unrelated response", async () => {
  let result: () => Response = () =>
    ok({ botId: "expert", position: { name: "技术评审员", revision: 3 } });
  api.mockImplementation(async (url) =>
    String(url).includes("/torchling/positions?") ? ok({kind:"shared",roles:[],options:[],revision:0}) : result(),
  );
  await render("expert");
  await expectText("[data-testid=profile-current-positions]", "技术评审员");
  const scope = { queryKey: ["torchling", "bot-position", "employee", "my-space", "expert"] };
  result = () => new Response(null, { status: 403 });
  await act(async () => {
    await client.invalidateQueries(scope);
  });
  await expectText("[data-testid=workbench-current-positions]", "当前账号无法查看公共任职");
  expect(container.textContent).not.toContain("技术评审员");
  result = () => ok({ botId: "different", position: { name: "别的岗位", revision: 1 } });
  await act(async () => {
    await client.invalidateQueries(scope);
  });
  await expectText("[data-testid=profile-current-positions]", "无法核对这个 Bot 的任职记录");
  expect(container.textContent).not.toContain("别的岗位");
});
