// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import type { Directory } from "../directory";
import { BotDailyCheckInToggle } from "./BotDailyCheckInToggle";

const bot = {
  id: "bot",
  spaceId: "home",
  parentBotId: null,
  archivedAt: null,
  dailyCheckIns: false,
};
const entry = { id: bot.id, name: "助手" };
const home = { id: bot.spaceId, kind: "private", name: "私人空间" };
const directory: Directory = {
  uid: "u",
  admin: false,
  people: [],
  publicBots: [],
  spaces: [home],
  bots: [{ ...entry, isMain: true }],
};
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let client: QueryClient;
const onSaved = vi.fn();
const send = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  client = new QueryClient();
  onSaved.mockReset();
  send.mockReset().mockResolvedValue(Response.json({ json: { ...bot, dailyCheckIns: true } }));
  vi.stubGlobal("fetch", send);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  client.clear();
});
async function render(
  data: Partial<Directory> = {},
  editable = true,
  parentBotId: string | null = null,
) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value="u">
          <BotDailyCheckInToggle
            bot={{ ...bot, parentBotId }}
            data={{ ...directory, ...data }}
            editable={editable}
            onSaved={onSaved}
          />
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
}
it("saves only dailyCheckIns for the main bot in its home space", async () => {
  await render();
  const toggle = host.querySelector<HTMLElement>('[role="switch"]');
  expect(toggle?.getAttribute("aria-checked")).toBe("false");
  await act(async () => toggle?.click());
  expect(send).toHaveBeenCalledTimes(1);
  const [req, init] = send.mock.calls[0] ?? [];
  expect(new URL(req.url).pathname).toBe("/rpc/bots/update");
  expect(init.headers.get("x-rakazo-space-id")).toBe("home");
  expect((await req.json()).json).toEqual({ botId: "bot", dailyCheckIns: true });
  expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ dailyCheckIns: true }));
});
it("shows the toggle for a private specialist but excludes spawned child bots", async () => {
  const data = { bots: [{ ...entry, isMain: false }] };
  await render(data);
  expect(host.textContent).toContain("每日主动卡点巡检");
  await render(data, true, "parent");
  expect(host.childElementCount).toBe(0);
});
it.each([
  ["enterprise public", { publicBots: [entry] }],
  ["published by the owner", { posts: [{ id: bot.id, applicant: "u" }] }],
  ["project public", { spaces: [{ ...home, kind: "project" }] }],
  ["non-leader AI team member", { spaces: [{ ...home, kind: "ai-organization" }] }],
  ["unverified private bot", { bots: [] }],
  ["a different account", { uid: "other" }],
] satisfies [string, Partial<Directory>][])("returns null for %s", async (_, data) => {
  await render(data);
  expect(host.childElementCount).toBe(0);
  expect(send).not.toHaveBeenCalled();
});
it("hides controls on read-only profiles", async () => {
  await render({}, false);
  expect(host.childElementCount).toBe(0);
});
