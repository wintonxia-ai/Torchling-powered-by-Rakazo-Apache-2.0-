// @vitest-environment jsdom
import { toast } from "@rakazo/ui-web";
import { act, useContext, useLayoutEffect, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import type { MailBridge } from "../pages/torchling/torchlink/mail-bridge";
import { MailContext, MailKeepAlive } from "./MailKeepAlive";
import { MailReference } from "./workbench/MailReference";

const state = vi.hoisted(() => ({
  space: "s",
  user: "u",
  route: "messages",
  epoch: 1,
  permissionEpoch: 0,
  blocked: false,
  spaces: ["s", "s2", "project"],
  spaceKinds: {} as Record<string, string>,
  probes: vi.fn(),
  org: "org",
  denied: false,
  mounts: 0,
  disposed: 0,
  bridge: undefined as MailBridge | undefined,
}));
vi.mock("./workspace-context", () => ({
  useWorkspace: () => ({
    data: {
      uid: state.user,
      spaces: state.spaces.map((id) => ({ id, kind: state.spaceKinds[id] })),
    },
    activeSpaceId: state.space,
    route: state.route,
    denied: state.denied,
  }),
}));
const resets = vi.hoisted(() => new Set<() => void>());
vi.mock("./navigation-cache", () => ({
  useNavigationAccess: () => ({
    uid: state.user,
    org: state.org,
    sessionEpoch: state.epoch,
    permissionEpoch: state.permissionEpoch,
    blocked: state.blocked,
  }),
  onNavigationReset: (listener: () => void) => {
    resets.add(listener);
    return () => resets.delete(listener);
  },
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
    spaceKinds: {},
    mounts: 0,
    disposed: 0,
    bridge: undefined,
  });
  state.probes.mockClear();
  sessionStorage.clear();
});
afterEach(() => {
  document.querySelector("#compose-subject")?.closest("form")?.remove();
  sessionStorage.clear();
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
    expect(state.disposed).toBe(3);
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
    expect(state.disposed).toBe(4);
    expect(host.querySelector("[data-visibility]")).toBeNull();
    state.epoch++;
    await render();
    await act(async () => {
      await state.bridge?.action(ready);
    });
    await act(async () => {
      await state.bridge?.action({ ...ready, mailboxId: "other" });
    });
    expect(state.disposed).toBe(5);
    expect(host.querySelector("[data-visibility]")).toBeNull();
    state.epoch++;
    await render();
    state.denied = true;
    await render();
    expect(state.disposed).toBe(6);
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

function MailSpaceProbe({ space }: { space: string }) {
  const mail = useContext(MailContext);
  return (
    <span
      data-mail-ready={mail ? "yes" : "no"}
      data-mail-allowed={mail?.canUseInSpace(space) ? "yes" : "no"}
    />
  );
}

function mailbox() {
  const host = document.createElement("div");
  const root = createQueryRoot(host);
  const render = () =>
    act(async () =>
      root.render(
        <MemoryRouter initialEntries={[`/w/${state.route}`]}>
          <MailKeepAlive>
            <MailSpaceProbe space={state.space} />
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

it("recovers a direct /w/workbench visit with no initial space, then keeps one panel across personal spaces", async () => {
  state.route = "workbench";
  state.space = "";
  const { host, render, close } = mailbox();
  try {
    await render();
    expect(state.probes).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("@邮件");
    expect(host.textContent).not.toContain("写邮件草稿");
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
    expect(host.querySelector("[data-mail-allowed]")?.getAttribute("data-mail-allowed")).toBe(
      "yes",
    );
    expect(host.textContent).not.toContain("@邮件");
    expect(host.textContent).not.toContain("写邮件草稿");
    state.space = "project";
    await render();
    expect(host.querySelector("[data-space]")?.getAttribute("data-space")).toBe("s");
    expect(host.querySelector("[data-mail-allowed]")?.getAttribute("data-mail-allowed")).toBe(
      "yes",
    );
    expect(state.mounts).toBe(1);
    expect(state.disposed).toBe(0);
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

it("keeps one mailbox panel across private and AI organization spaces and isolates shared enterprise bots", async () => {
  state.route = "workbench";
  state.spaces = ["private-home", "ai-org", "public-bot"];
  state.spaceKinds = {
    "private-home": "private",
    "ai-org": "ai-organization",
    "public-bot": "shared",
  };
  state.space = "private-home";
  const { host, render, close } = mailbox();
  try {
    await render();
    expect(state.probes).toHaveBeenCalledWith("u", "private-home");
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
    expect(host.querySelector("[data-mail-allowed]")?.getAttribute("data-mail-allowed")).toBe(
      "yes",
    );
    state.space = "ai-org";
    await render();
    expect(host.querySelector("[data-space]")?.getAttribute("data-space")).toBe("private-home");
    expect(host.querySelector("[data-mail-allowed]")?.getAttribute("data-mail-allowed")).toBe(
      "yes",
    );
    expect(state.mounts).toBe(1);
    expect(state.disposed).toBe(0);
    state.space = "public-bot";
    await render();
    expect(host.querySelector("[data-space]")?.getAttribute("data-space")).toBe("private-home");
    expect(host.querySelector("[data-mail-allowed]")?.getAttribute("data-mail-allowed")).toBe("no");
    expect(host.querySelector("[data-mail-ref]")).toBeNull();
    expect(host.textContent).not.toContain("外部邮件");
    expect(state.mounts).toBe(1);
    expect(state.disposed).toBe(0);
    state.space = "private-home";
    await render();
    expect(host.querySelector("[data-mail-allowed]")?.getAttribute("data-mail-allowed")).toBe(
      "yes",
    );
    expect(state.mounts).toBe(1);
  } finally {
    await close();
  }
});

function composeForm() {
  const form = document.createElement("form");
  form.innerHTML =
    '<input id="compose-to"><input id="compose-cc"><input id="compose-subject"><textarea id="compose-body"></textarea><button type="button">发送邮件</button>';
  document.body.append(form);
  return form;
}

it("restores a long unsent draft after leaving /w/mail and keeps it scoped to the current user", async () => {
  state.route = "mail";
  const openDraft = vi.fn();
  const { host, render, close } = mailbox();
  try {
    await render();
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
    state.bridge!.handle.current = { openDraft } as never;
    const form = composeForm();
    const body = "长草稿".repeat(3000);
    await act(async () => {
      form.querySelector<HTMLInputElement>("#compose-to")!.value = "a@example.test";
      form.querySelector<HTMLInputElement>("#compose-subject")!.value = "季度方案";
      form.querySelector<HTMLTextAreaElement>("#compose-body")!.value = body;
      form.querySelector("#compose-body")!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    state.route = "calendar";
    await render();
    form.remove();
    expect(
      sessionStorage.getItem(
        Object.keys(sessionStorage).find((key) => key.includes("mail.compose"))!,
      ),
    ).toContain("季度方案");
    state.route = "mail";
    await render();
    expect(openDraft).toHaveBeenCalledWith(
      expect.objectContaining({ subject: "季度方案", body, to: ["a@example.test"] }),
    );
    state.user = "v";
    await render();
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
    expect(openDraft).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("v");
    expect(Object.keys(sessionStorage).filter((key) => key.includes("mail.compose"))).toEqual([]);
  } finally {
    await close();
  }
});

it("shows a Chinese error when a mail subject is oversized or contains script markup", async () => {
  state.route = "mail";
  const { host, render, close } = mailbox();
  try {
    await render();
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
    const form = composeForm();
    const subject = form.querySelector<HTMLInputElement>("#compose-subject")!;
    await act(async () => {
      subject.value = "a".repeat(201);
      subject.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("主题不能超过 200 个字符。");
    await act(async () => {
      subject.value = "<script>alert(1)</script>";
      subject.dispatchEvent(new Event("input", { bubbles: true }));
      form.querySelector("button")!.click();
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      "主题不能包含脚本标签或尖括号。",
    );
    expect(document.querySelector("script")).toBeNull();
  } finally {
    await close();
  }
});

it("clears compose drafts on logout navigation reset and ignores send clicks outside mail", async () => {
  state.route = "mail";
  const { host, render, close } = mailbox();
  try {
    await render();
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
    const form = composeForm();
    await act(async () => {
      form.querySelector<HTMLInputElement>("#compose-subject")!.value = "季度方案";
      form.querySelector<HTMLTextAreaElement>("#compose-body")!.value = "未发送正文";
      form.querySelector("#compose-body")!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(Object.keys(sessionStorage).some((key) => key.includes("mail.compose"))).toBe(true);
    form.querySelector("button")!.click();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await act(async () => {
      for (const listener of resets) listener();
    });
    expect(Object.keys(sessionStorage).filter((key) => key.includes("mail.compose"))).toEqual([]);
  } finally {
    await close();
  }
});

it("accepts mail.toTask via authenticated mailbox backfill without mail.ready and clears pending deadlock across route switches", async () => {
  state.route = "workbench";
  const success = vi.spyOn(toast, "success").mockReturnValue("toast");
  const errorToast = vi.spyOn(toast, "error").mockReturnValue("toast");
  const fetchMock = vi.fn(async () =>
    Response.json({
      source: "external_mail",
      tainted: true,
      resourceRef: "work-1",
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const { render, close } = mailbox();
  try {
    await render();
    expect(state.bridge?.visible).toBe(false);
    // Simulate MailAdapter session handshake completing while hidden, without mail.ready being delivered.
    state.bridge!.authenticatedMailbox!.current = "box-auth";

    state.route = "mail";
    await render();
    expect(state.bridge?.visible).toBe(true);

    // Mismatched mailboxId must still be denied with 0 POST.
    let deniedRes: unknown;
    await act(async () => {
      deniedRes = await state.bridge?.action({
        v: 1,
        type: "mail.toTask",
        requestId: "task-bad",
        nonce: "n",
        issuedAt: new Date().toISOString(),
        mailboxId: "spoofed-box",
        threadId: "thread",
        messageId: "message",
        payload: { subject: "伪造" },
      });
    });
    expect(deniedRes).toMatchObject({ status: "denied" });
    expect(fetchMock).not.toHaveBeenCalled();

    // Open confirm modal for mail.toTask, then navigate away before confirming.
    let firstPending: Promise<unknown> | undefined;
    await act(async () => {
      firstPending = state.bridge?.action({
        v: 1,
        type: "mail.toTask",
        requestId: "task-cancelled",
        nonce: "n",
        issuedAt: new Date().toISOString(),
        mailboxId: "box-auth",
        threadId: "thread",
        messageId: "message",
        payload: { subject: "未确认任务" },
      });
    });
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    state.route = "workbench";
    await render();
    await expect(firstPending).resolves.toMatchObject({
      requestId: "task-cancelled",
      status: "cancelled",
    });

    // Return to /w/mail and verify subsequent click is NOT deadlocked and posts cleanly.
    state.route = "mail";
    await render();
    let secondPending: Promise<unknown> | undefined;
    await act(async () => {
      secondPending = state.bridge?.action({
        v: 1,
        type: "mail.toTask",
        requestId: "task-ok",
        nonce: "n",
        issuedAt: new Date().toISOString(),
        mailboxId: "box-auth",
        threadId: "thread",
        messageId: "message",
        payload: { subject: "季度跟进" },
      });
    });
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    await act(async () => {
      [...dialog.querySelectorAll("button")].find((b) => b.textContent === "确认")!.click();
      await secondPending;
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/torchling/torchlink/host-actions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "x-rakazo-space-id": "s" }),
      }),
    );
    await expect(secondPending).resolves.toMatchObject({
      requestId: "task-ok",
      status: "created",
      resourceRef: "work-1",
    });
    expect(success).toHaveBeenCalledWith("已创建个人任务");
  } finally {
    success.mockRestore();
    errorToast.mockRestore();
    vi.unstubAllGlobals();
    await close();
  }
});

it("routes host-actions to the authorized private space from a shared space and surfaces non-2xx errors via toast", async () => {
  state.route = "mail";
  state.spaces = ["local-shared", "private-home"];
  state.spaceKinds = { "local-shared": "shared", "private-home": "private" };
  state.space = "local-shared";
  const success = vi.spyOn(toast, "success").mockReturnValue("toast");
  const errorToast = vi.spyOn(toast, "error").mockReturnValue("toast");
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        source: "external_mail",
        tainted: true,
        resourceRef: "work-shared-1",
      }),
    )
    .mockResolvedValueOnce(new Response(JSON.stringify({ error: "boom" }), { status: 500 }));
  vi.stubGlobal("fetch", fetchMock);
  const { host, render, close } = mailbox();
  try {
    await render();
    await act(async () => {
      state.bridge?.onMailboxReady?.("box-shared");
    });

    let okPending: Promise<unknown> | undefined;
    await act(async () => {
      okPending = state.bridge?.action({
        v: 1,
        type: "mail.toTask",
        requestId: "task-from-shared",
        nonce: "n",
        issuedAt: new Date().toISOString(),
        mailboxId: "box-shared",
        threadId: "thread",
        messageId: "message",
        payload: { subject: "共享页转任务" },
      });
    });
    const dialog1 = document.querySelector('[role="dialog"]')!;
    await act(async () => {
      [...dialog1.querySelectorAll("button")].find((b) => b.textContent === "确认")!.click();
      await okPending;
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/api/v1/torchling/torchlink/host-actions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "x-rakazo-space-id": "private-home" }),
      }),
    );
    expect(host.textContent).not.toContain("重新验证邮箱");

    // Non-2xx response must surface toast.error and never silently swallow.
    let failPending: Promise<unknown> | undefined;
    await act(async () => {
      failPending = state.bridge?.action({
        v: 1,
        type: "mail.toSchedule",
        requestId: "sch-500",
        nonce: "n",
        issuedAt: new Date().toISOString(),
        mailboxId: "box-shared",
        threadId: "thread",
        messageId: "message",
        payload: { subject: "服务端异常" },
      });
    });
    const dialog2 = document.querySelector('[role="dialog"]')!;
    await act(async () => {
      [...dialog2.querySelectorAll("button")].find((b) => b.textContent === "确认")!.click();
      await failPending;
    });
    await expect(failPending).resolves.toMatchObject({
      requestId: "sch-500",
      status: "denied",
    });
    expect(errorToast).toHaveBeenCalledWith("邮件操作未能完成，请稍后重试");
  } finally {
    success.mockRestore();
    errorToast.mockRestore();
    vi.unstubAllGlobals();
    await close();
  }
});
