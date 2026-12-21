// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { Dialogue } from "./Dialogue";
import { DialogueDetails } from "./dialogue-files";
import { historyAction } from "./history-jump";
import { findTurn } from "./use-turn-jump";

const fetcher = vi.fn<typeof fetch>();
const host = document.createElement("div");
let root: ReturnType<typeof createQueryRoot>;
const message = (id: string) => ({
  id,
  body: "合成批次" + id,
  mine: false,
  createdAt: "2026-12-15T08:30:00Z",
});
const page = (...ids: string[]) => Response.json({ uid: "actor", messages: ids.map(message) });
const fire = (id: string) =>
  historyAction({ uid: "actor", channel: "human", conversation: "peer", id });
const log = () => host.querySelector<HTMLDivElement>('[role="log"]')!;
const list = () => log().querySelectorAll("[data-message-id]");
const pulse = vi.fn();
const stop = vi.fn();
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetcher.mockReset());
  pulse.mockReset();
  stop.mockReset();
  document.body.appendChild(host);
  root = createQueryRoot(host);
  root.queryClient.setQueryData(
    ["torchling", "messages", "actor", "peer"],
    ["305", "309", "310"].map(message),
  );
  await act(async () =>
    root.render(
      <MemoryRouter>
        <Dialogue uid="actor" peer="peer" />
        <DialogueDetails uid="actor" peer="peer" />
      </MemoryRouter>,
    ),
  );
  Object.defineProperties(log(), { clientHeight: { value: 480 }, scrollHeight: { value: 3000 } });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this === log()) return new DOMRect(0, 45, 300, 480);
    return new DOMRect(0, 1045 - log().scrollTop, 300, 50);
  });
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    value: function (this: Element, frames: unknown, options: unknown) {
      pulse(this.textContent, frames, options);
      return { cancel: stop };
    },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  Reflect.deleteProperty(Element.prototype, "animate");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("centers the selected bubble, leaves the current page intact, and restarts the two-second highlight", async () => {
  fetcher.mockResolvedValueOnce(page("309")).mockResolvedValueOnce(page("309"));
  await act(async () => fire("309"));
  expect(list()).toHaveLength(3);
  expect(log().scrollTop).toBe(785);
  expect(pulse).toHaveBeenCalledWith(
    "合成批次309",
    expect.any(Array),
    expect.objectContaining({ duration: 2000 }),
  );
  await act(async () => fire("309"));
  expect(stop).toHaveBeenCalled();
  expect(pulse).toHaveBeenCalledTimes(2);
});
it("loads an earlier result from the search row and returns to the latest page", async () => {
  fetcher.mockResolvedValueOnce(page("96", "309")).mockResolvedValueOnce(page("95", "96", "97"));
  const input = host.querySelector('input[aria-label="搜索聊天记录"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "09");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const hit = () =>
    Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes("合成批次96"));
  await vi.waitFor(async () => {
    await act(flush);
    expect(hit()).toBeTruthy();
  });
  expect(fetcher.mock.calls[0]?.[0]).toMatch(/peer\?q=09$/);
  await act(async () => hit()!.click());
  expect(fetcher.mock.calls[1]?.[0]).toMatch(/peer\?around=96$/);
  expect(hit()?.getAttribute("aria-pressed")).toBe("true");
  expect(Array.from(list(), (m) => m.getAttribute("data-message-id"))).toEqual(["95", "96", "97"]);
  expect(log().scrollTop).toBe(785);
  expect(pulse.mock.calls[0]?.[0]).toBe("合成批次96");
  const latest = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === "回到最新",
  )!;
  await act(async () => latest.click());
  expect(log().textContent).toContain("合成批次310");
  expect(log().textContent).not.toContain("合成批次96");
});
it("ignores a delayed response after a second click and a mismatched event", async () => {
  const delayed = deferred<Response>();
  fetcher.mockReturnValueOnce(delayed.promise).mockResolvedValueOnce(page("85"));
  await act(async () => fire("96"));
  await act(async () => fire("85"));
  expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await act(async () => delayed.resolve(page("96")));
  await act(async () =>
    historyAction({ uid: "actor", channel: "human", conversation: "someone", id: "1" }),
  );
  expect(pulse.mock.calls.map((call) => call[0])).toEqual(["合成批次85"]);
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it("drops the transcript and sidebar on revoked access even for a mounted row", async () => {
  fetcher.mockResolvedValueOnce(Response.json({ error: "失权" }, { status: 403 }));
  await act(async () => fire("309"));
  expect(list()).toHaveLength(0);
  expect(host.textContent).not.toContain("查找聊天记录");
  expect(pulse).not.toHaveBeenCalled();
});
it("follows Bot history cursors once and stops on a repeated cursor", async () => {
  const load = vi
    .fn()
    .mockResolvedValueOnce({ turns: [{ id: "3" }], before: "3" })
    .mockResolvedValue({ turns: [{ id: "2" }], before: "3" });
  const signal = new AbortController().signal;
  expect(await findTurn("1", signal, load)).toBeNull();
  expect(load).toHaveBeenCalledTimes(2);
  load.mockResolvedValueOnce({ turns: [{ id: "4" }], before: "4" });
  expect(await findTurn("2", signal, load)).toEqual([{ id: "2" }, { id: "4" }]);
});
