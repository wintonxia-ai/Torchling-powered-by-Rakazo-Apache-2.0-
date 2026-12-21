// @vitest-environment jsdom
import { PresetNameSchema } from "@rakazo/contracts/stage-a/dto";
import { multiPositionAfterTool as ex } from "@rakazo/contracts/stage-a/fixtures";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Slots } from "../live/slots";
import { LiveSlot, LiveSlots } from "../live/slots";
import { ManagementDebug, readReplyAction } from "../schedule/DebugAction";
import { refreshDebugSession } from "../schedule/debug-session";
import { StageWorkspace } from "./Workspace";

vi.mock("../live/LiveWorkspace", () => ({
  LiveWorkspace: ({ children, slots }: { children: ReactNode; slots: Slots }) => (
    <LiveSlots.Provider value={slots}>{children}</LiveSlots.Provider>
  ),
}));
let host: HTMLDivElement, root: Root;
const requests: { path: string; space: string | null; method: string; body?: BodyInit | null }[] =
  [];
const location = { replyId: "run", turnId: "run", lookupId: "message", spaceId: "org-space" };
function respond(handler: (path: string, options: RequestInit) => Response) {
  vi.stubGlobal("fetch", async (path: string, options: RequestInit) => {
    requests.push({
      path,
      method: options.method ?? "GET",
      space: new Headers(options.headers).get("x-rakazo-space-id"),
      body: options.body,
    });
    return handler(path, options);
  });
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  refreshDebugSession();
  requests.length = 0;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const render = (child: ReactNode) =>
  act(async () =>
    root.render(
      <StageWorkspace id="verified" uid="owner" space="home">
        {child}
      </StageWorkspace>,
    ),
  );
async function click(text: string) {
  const button = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === text);
  if (!button) throw Error(text);
  await act(async () => button.click());
}
it("reads and updates a Bot under its own space, independent of the private shell", async () => {
  const value = ex.snapshot.personality;
  const presets = PresetNameSchema.options.map((name, i) => ({
    name,
    dims: { ...value, caution: i * 25 },
    source: { ...ex.after.identity, rev: String(i + 1) },
  }));
  respond((_, options) =>
    Response.json({
      mode: {
        value: options.method === "PUT" ? JSON.parse(String(options.body)).dims : value,
        revision: "3",
        presets,
      },
    }),
  );
  await render(<LiveSlot name="ModeEditor" objectId="org-bot" spaceId="org-space" />);
  for (const p of presets) expect(host.textContent).toContain(p.name);
  expect(host.querySelectorAll("input")).toHaveLength(0);
  await click("高级策略（6 维滑块）");
  expect(host.querySelectorAll("input")).toHaveLength(6);
  await click("日常均衡");
  expect(requests.map((r) => [r.method, r.space])).toEqual([
    ["GET", "org-space"],
    ["PUT", "org-space"],
  ]);
  expect(JSON.parse(String(requests[1]?.body))).toMatchObject({
    previous: "3",
    dims: { caution: 25 },
  });
  expect(host.querySelector<HTMLInputElement>('input[aria-label="审慎性"]')?.value).toBe("25");
  await render(<LiveSlot name="ModeEditor" objectId="home-bot" />);
  expect(requests.at(-1)?.space).toBe("home");
});
it("reports a refused mode read instead of silently hiding the editor", async () => {
  respond(() => new Response(null, { status: 403 }));
  await render(<LiveSlot name="ModeEditor" objectId="org-bot" spaceId="org-space" />);
  expect(host.textContent).toContain("无法读取或保存工作模式");
  expect(host.querySelector("input")).toBeNull();
});
it.each(["wrong-message", "wrong-space", "wrong-run"])(
  "refuses a mismatched action %s",
  async (kind) => {
    respond(() =>
      Response.json({
        ...location,
        action: "positionDebug",
        ...(kind === "wrong-message"
          ? { lookupId: "other" }
          : kind === "wrong-space"
            ? { spaceId: "other" }
            : { turnId: "other" }),
      }),
    );
    expect(
      await readReplyAction("message", new AbortController().signal, "org-space", "run"),
    ).toBeNull();
  },
);
it.each(["bubble", "management"])(
  "pins the canonical turn from the assistant message for %s",
  async (entry) => {
    respond((path) => {
      if (path.includes("/replies/"))
        return Response.json({ ...location, action: "positionDebug" });
      const target = { turnId: "run", replyId: "run", inferenceId: "I1", ordinal: 1 };
      return path.includes("inferences/I1")
        ? Response.json({ ...ex.debug, ...target, entry })
        : Response.json([target]);
    });
    if (entry === "bubble")
      await render(
        <LiveSlot name="DebugAction" inMenu objectId="message" runId="run" spaceId="org-space" />,
      );
    else {
      await render(<ManagementDebug />);
      const input = host.querySelector("input")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
          input,
          "message",
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await click("查看本轮调试快照");
    expect(requests[0]?.path).toContain("/replies/message/");
    expect(requests[0]?.space).toBe(entry === "bubble" ? "org-space" : null);
    expect(requests.slice(1).map((r) => r.space)).toEqual(["org-space", "org-space"]);
    expect(requests[2]?.path).toContain("/turns/run/inferences/I1?entry=" + entry + "&replyId=run");
    expect(document.querySelectorAll("dt")).toHaveLength(8);
  },
);
