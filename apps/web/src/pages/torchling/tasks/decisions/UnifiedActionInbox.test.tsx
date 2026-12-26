// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../../lib/query/query";
import { ActionRows, UnifiedActionInbox } from "./UnifiedActionInbox";

it("links each native action to the exact space, bot or group without replaying a decision", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const item = { spaceId: "s&b", title: "Bot", id: "a?b", botId: "x/y", groupId: null };
  try {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <ActionRows
            items={[
              { ...item, kind: "approval" },
              { ...item, kind: "routine" },
              { ...item, kind: "proposal", groupId: "g/s" },
              { ...item, kind: "unread", id: "m2" },
              { ...item, kind: "decision" },
            ]}
          />
        </MemoryRouter>,
      ),
    );
    expect([...host.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([
      "/app/x%2Fy?spaceId=s%26b&m=a%3Fb",
      "/app/x%2Fy?spaceId=s%26b&routine=a%3Fb&routineBot=x%2Fy",
      "/app/g/g%2Fs?spaceId=s%26b&m=a%3Fb",
      "/app/x%2Fy?spaceId=s%26b&m=m2",
    ]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("prioritizes approvals and stalled routines over briefing suggestions and filters foreign actions", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const client = new QueryClient();
  const item = { spaceId: "home", botId: "bot", groupId: null, id: "msg" };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        json: {
          decide: [
            { ...item, kind: "approval", title: "确认授权" },
            { ...item, kind: "decision", title: "重复决策" },
          ],
          fix: [{ ...item, kind: "routine", title: "巡检暂停" }],
          suggest: [
            { ...item, kind: "proposal", title: "调整计划" },
            { ...item, kind: "unread", spaceId: "other", title: "越界" },
          ],
        },
      }),
    ),
  );
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <QueryUserProvider value="u">
            <MemoryRouter>
              <UnifiedActionInbox
                spaces={[{ id: "home", name: "私人空间" }]}
                decisions={[]}
                onOpen={vi.fn()}
              />
            </MemoryRouter>
          </QueryUserProvider>
        </QueryClientProvider>,
      ),
    );
    await act(flush);
    expect([...host.querySelectorAll("h2")].map((h) => h.textContent)).toEqual([
      "L2 紧急拍板",
      "L1 早晚报汇总",
    ]);
    const urgent = host.querySelector('[aria-label="L2 紧急拍板"]');
    expect(urgent?.textContent).toContain("确认授权");
    expect(urgent?.textContent).toContain("巡检暂停");
    expect(urgent?.textContent).not.toContain("调整计划");
    expect(host.querySelector('[aria-label="L1 早晚报汇总"]')?.textContent).toContain("调整计划");
    expect(host.textContent).not.toMatch(/越界|重复决策/);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    vi.unstubAllGlobals();
  }
});
