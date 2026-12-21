// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { ActionRows } from "./UnifiedActionInbox";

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
