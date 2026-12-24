// @vitest-environment jsdom
import { toast } from "@rakazo/ui-web";
import { act, useLayoutEffect, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import type { MailBridge } from "../pages/torchling/torchlink/mail-bridge";
import { MailKeepAlive } from "./MailKeepAlive";
import { MailReference } from "./workbench/MailReference";

const state = vi.hoisted(() => ({
  space: "s",
  user: "u",
  route: "messages",
  epoch: 1,
  permissionEpoch: 0,
  blocked: false,
  spaces: ["s", "s2", "project"],
  probes: vi.fn(),
  org: "org",
  denied: false,
  mounts: 0,
  disposed: 0,
  bridge: undefined as MailBridge | undefined,
}));
vi.mock("./workspace-context", () => ({
  useWorkspace: () => ({
    data: { uid: state.user, spaces: state.spaces.map((id) => ({ id })) },
    activeSpaceId: state.space,
    route: state.route,
    denied: state.denied,
  }),
}));
vi.mock("./navigation-cache", () => ({
  useNavigationAccess: () => ({
    uid: state.user,
    org: state.org,
    sessionEpoch: state.epoch,
    permissionEpoch: state.permissionEpoch,
    blocked: state.blocked,
  }),
}));
vi.mock("../pages/torchling/torchlink/slots", () => ({
  MailSlot: ({ bridge, uid, spaceId }: { bridge: MailBridge; uid: string; spaceId: string }) => {
    state.probes(uid, spaceId);
    state.bridge = bridge;
    useLayoutEffect(() => {
      state.mounts++;
      return () => {
        state.disposed++;
      };
    }, []);
    const [reading] = useState("正在阅读：季度方案");
    return (
      <div data-space={spaceId} data-visibility={String(bridge.visible)} data-reading={reading}>
        {state.user}
      </div>
    );
  },
}));
beforeEach(() => {
  Object.assign(state, {
    route: "messages",
    user: "u",
    org: "org",
    epoch: 1,
    permissionEpoch: 0,
    denied: false,
    blocked: false,
    space: "s",
    spaces: ["s", "s2", "project"],
    mounts: 0,
    disposed: 0,
    bridge: undefined,
  });
  state.probes.mockClear();
});

it("prewarms once, keeps the same instance hidden, and destroys it on changed scope, invalidation or revoked access", async () => {
  const host = document.createElement("div");
  const root = createQueryRoot(host);
  const render = () =>
    act(async () =>
      root.render(
        <MemoryRouter>
          <MailKeepAlive>
            <span>shell</span>
          </MailKeepAlive>
        </MemoryRouter>,
      ),
    );
  try {
    await render();
    expect(state.mounts).toBe(1);
    expect(state.bridge?.visible).toBe(false);
    const ready = {
      v: 1 as const,
      type: "mail.ready" as const,
      requestId: "start",
      nonce: "n",
      issuedAt: new Date().toISOString(),
      mailboxId: "box",
    };
    await act(async () => {
      await state.bridge?.action(ready);
      expect(state.bridge?.capabilities.calendarInvite).toBe(true);
      expect(
        await state.bridge?.action({
          ...ready,
          type: "mail.inviteStatus",
          payload: { ignored: true },
        }),
      ).toBeUndefined();
    });
    expect(state.mounts).toBe(1);
    state.route = "mail";
    await render();
    expect(state.bridge?.visible).toBe(true);
    state.route = "calendar";
    await render();
    expect(state.bridge?.visible).toBe(false);
    expect(state.mounts).toBe(1);
    state.space = "s2";
    await render();
    state.org = "o2";
    await render();
    state.user = "v";
    await render();
    state.epoch++;
    await render();
    expect(state.disposed).toBe(4);
    expect(host.querySelector("[data-visibility]")?.textContent).toBe("v");
    await act(async () => {
      await state.bridge?.action({
        v: 1,
        type: "mail.sessionInvalid",
        requestId: "x",
        nonce: "n",
        issuedAt: new Date().toISOString(),
      });
    });
    expect(state.disposed).toBe(5);
    expect(host.querySelector("[data-visibility]")).toBeNull();
    state.epoch++;
    await render();
    await act(async () => {
      await state.bridge?.action(ready);
    });
    await act(async () => {
      await state.bridge?.action({ ...ready, mailboxId: "other" });
    });
    expect(state.disposed).toBe(6);
    expect(host.querySelector("[data-visibility]")).toBeNull();
    state.epoch++;
    await render();
    state.denied = true;
    await render();
    expect(state.disposed).toBe(7);
  } finally {
    await act(async () => root.unmount());
  }
});
it("keeps the open message after hiding for the workbench and returning to mail", async () => {
  state.route = "mail";
  const host = document.createElement("div");
  const root = createQueryRoot(host);
  const render = () =>
    act(async () =>
      root.render(
        <MemoryRouter>
          <MailKeepAlive>
            <span>shell</span>
          </MailKeepAlive>
        </MemoryRouter>,
      ),
    );
  try {
    await render();
    expect(state.mounts).toBe(1);
    const reading = host.querySelector("[data-reading]")?.getAttribute("data-reading");
    expect(reading).toBe("正在阅读：季度方案");
    expect(host.textContent).not.toMatch(/正在加载/);
    state.route = "workbench";
    state.space = "project";
    await render();
    expect(state.bridge?.visible).toBe(false);
    expect(state.mounts).toBe(1);
    expect(state.disposed).toBe(0);
    expect(host.querySelector("[data-reading]")?.getAttribute("data-reading")).toBe(reading);
    state.route = "mail";
    state.space = "s";
    await render();
    expect(state.bridge?.visible).toBe(true);
    expect(state.mounts).toBe(1);
    expect(state.disposed).toBe(0);
    expect(host.textContent).not.toMatch(/正在加载/);
    expect(host.querySelector("[data-reading]")?.getAttribute("data-reading")).toBe(
      "正在阅读：季度方案",
    );
  } finally {
    await act(async () => root.unmount());
  }
});
it("shows the saved schedule time and a jump to that date after converting mail", async () => {
  state.route = "mail";
  const success = vi.spyOn(toast, "success").mockReturnValue("toast");
  const fetchMock = vi.fn(async () =>
    Response.json({
      source: "external_mail",
      tainted: true,
      resourceRef: "evt-1",
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const host = document.createElement("div");
  const root = createQueryRoot(host);
  try {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <MailKeepAlive>
            <span>shell</span>
          </MailKeepAlive>
        </MemoryRouter>,
      ),
    );
    await act(async () => {
      await state.bridge?.action({
        v: 1,
        type: "mail.ready",
        requestId: "start",
        nonce: "n",
        issuedAt: new Date().toISOString(),
        mailboxId: "box",
      });
    });
    let pending: Promise<unknown> | undefined;
    await act(async () => {
      pending = state.bridge?.action({
        v: 1,
        type: "mail.toSchedule",
        requestId: "sch-1",
        nonce: "n",
        issuedAt: new Date().toISOString(),
        mailboxId: "box",
        threadId: "thread",
        messageId: "message",
        payload: { subject: "外部评审" },
      });
    });
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("已开启：开始前 15 分钟站内提醒");
    const start = dialog.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        start,
        "2027-01-05T09:30",
      );
      start.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      [...dialog.querySelectorAll("button")].find((b) => b.textContent === "确认")!.click();
      await pending;
    });
    expect(success).toHaveBeenCalledWith(
      expect.stringContaining("2027年1月5日 09:30"),
      expect.objectContaining({
        action: expect.objectContaining({ label: "查看日程" }),
      }),
    );
  } finally {
    success.mockRestore();
    vi.unstubAllGlobals();
    await act(async () => root.unmount());
  }
});

function mailbox() {
  const host = document.createElement("div");
  const root = createQueryRoot(host);
  const render = () =>
    act(async () =>
      root.render(
        <MemoryRouter initialEntries={["/w/" + state.route]}>
          <MailKeepAlive>
            <MailReference thread="thread" space={state.space} />
          </MailKeepAlive>
        </MemoryRouter>,
      ),
    );
  return { host, render, close: () => act(async () => root.unmount()) };
}

it.each([
  ["account", { user: "v" }],
  ["organization", { org: "other" }],
  ["session epoch", { epoch: 2 }],
  ["permission epoch", { permissionEpoch: 1 }],
  ["lost membership", { spaces: ["spaceB"] }],
  ["denied workspace", { denied: true }],
  ["blocked navigation", { blocked: true }],
] as const)("drops spaceA before any workbench probe after a change in %s", async (_, change) => {
  state.route = "mail";
  state.spaces = ["spaceA", "spaceB"];
  state.space = "spaceA";
  const { host, render, close } = mailbox();
  try {
    await render();
    expect(state.probes).toHaveBeenCalledWith("u", "spaceA");
    const old = state.bridge;
    state.probes.mockClear();
    Object.assign(state, change, { route: "workbench", space: "spaceB" });
    await render();
    expect(state.disposed).toBe(1);
    if (state.denied || state.blocked) {
      expect(state.probes).not.toHaveBeenCalled();
      expect(host.querySelector("[data-space]")).toBeNull();
      state.denied = state.blocked = false;
      await render();
    }
    expect(state.probes).toHaveBeenCalledWith(state.user, "spaceB");
    expect(
      state.probes.mock.calls.every(([user, space]) => user === state.user && space === "spaceB"),
    ).toBe(true);
    expect(state.bridge).not.toBe(old);
    expect(host.querySelector("[data-space]")?.getAttribute("data-space")).toBe("spaceB");
  } finally {
    await close();
  }
});

it("recovers a direct /w/workbench visit with no initial space, then enables @邮件 and the same panel", async () => {
  state.route = "workbench";
  state.space = "";
  const { host, render, close } = mailbox();
  try {
    await render();
    expect(state.probes).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("@邮件");
    state.space = "s";
    await render();
    expect(state.probes).toHaveBeenCalledWith("u", "s");
    await act(async () => {
      await state.bridge?.action({
        v: 1,
        type: "mail.ready",
        requestId: "start",
        nonce: "n",
        issuedAt: new Date().toISOString(),
        mailboxId: "box",
      });
    });
    expect(host.textContent).toContain("@邮件");
    state.space = "project";
    await render();
    expect(host.querySelector("[data-space]")?.getAttribute("data-space")).toBe("s");
    expect(host.textContent).not.toContain("@邮件");
    state.route = "mail";
    state.space = "s";
    await render();
    expect(state.bridge?.visible).toBe(true);
    expect(state.mounts).toBe(1);
    expect(state.disposed).toBe(0);
  } finally {
    await close();
  }
});
