// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { bindNavigationSession, navigationAccess } from "../navigation-cache";
import { FirstRoutineOfferBanner } from "./FirstRoutineOfferBanner";

const patternHash = "a".repeat(64);
const event = {
  type: "thread.meta",
  botId: "bot",
  spaceId: "home",
  threadId: "chat",
  payload: { notice: "first-routine-offer", patternHash, runId: "run" },
} as const;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let client: QueryClient;
const post = vi.fn();
const enable = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  client = new QueryClient();
  bindNavigationSession("u", "org");
  post
    .mockReset()
    .mockImplementation(async (_, init: RequestInit) =>
      Response.json({ status: JSON.parse(String(init.body)).status }),
    );
  vi.stubGlobal("fetch", post);
  enable.mockReset().mockResolvedValue(true);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  client.clear();
  localStorage.clear();
  bindNavigationSession(null, null);
});
async function render(payload: Record<string, unknown> = event.payload, uid = "u") {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value={uid}>
          <FirstRoutineOfferBanner event={{ ...event, payload }} onEnable={enable} />
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
}
function click(label: string) {
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent === label);
  expect(button, label).toBeDefined();
  button?.click();
}

it("only renders the first-routine-offer metadata notification", async () => {
  await render({ activity: { thinking: true } });
  expect(host.childElementCount).toBe(0);
});
it("persists declined once and suppresses replay on remount for the same user and fingerprint", async () => {
  await render();
  expect(host.textContent).toContain("设为定期例行？");
  const response = deferred<Response>();
  post.mockReturnValueOnce(response.promise);
  await act(async () => {
    click("不再提示");
    click("不再提示");
  });
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(
    "/api/torchling/proactive/routine-offer/respond",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ botId: "bot", patternHash, status: "declined" }),
    }),
  );
  expect(enable).not.toHaveBeenCalled();
  await act(async () => response.resolve(Response.json({ status: "declined" })));
  expect(host.childElementCount).toBe(0);
  await render({ ...event.payload, patternHash: "b".repeat(64) });
  expect(host.textContent).toContain("开启");
  await render();
  expect(host.childElementCount).toBe(0);
  await act(async () => bindNavigationSession("other", "org"));
  await render(event.payload, "other");
  expect(host.textContent).toContain("开启");
});
it("waits for the prefilled draft to be confirmed and leaves cancellation unanswered", async () => {
  enable.mockResolvedValueOnce(false);
  await render();
  await act(async () => click("开启"));
  expect(enable).toHaveBeenCalledWith({
    botId: "bot",
    spaceId: "home",
    threadId: "chat",
    runId: "run",
  });
  expect(post).not.toHaveBeenCalled();
  await act(async () => click("开启"));
  expect(JSON.parse(post.mock.calls[0]?.[1].body)).toEqual({
    botId: "bot",
    patternHash,
    status: "accepted",
  });
  expect(host.childElementCount).toBe(0);
});
it("allows retry after a failed decline and suppresses an already answered offer", async () => {
  post
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(Response.json({ code: "OFFER_NOT_FOUND" }, { status: 404 }));
  await render();
  await act(async () => click("不再提示"));
  expect(host.textContent).toContain("不再提示");
  await act(async () => click("不再提示"));
  expect(host.childElementCount).toBe(0);
});
it("reports authorization loss from the responding session", async () => {
  post.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await render();
  await act(async () => click("不再提示"));
  expect(navigationAccess().blocked).toBe(403);
  expect(host.childElementCount).toBe(0);
});

it("does not create a second routine if only the acceptance receipt needs retrying", async () => {
  post.mockResolvedValueOnce(new Response(null, { status: 500 }));
  await render();
  await act(async () => click("开启"));
  await act(async () => click("重试保存"));
  expect(enable).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledTimes(2);
  expect(host.childElementCount).toBe(0);
});
