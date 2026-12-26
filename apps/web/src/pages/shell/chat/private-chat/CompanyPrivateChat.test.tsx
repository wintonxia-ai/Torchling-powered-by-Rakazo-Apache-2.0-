// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import { toast } from "@rakazo/ui-web";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../../lib/query/query";
import { createQueryRoot } from "../../../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../../../lib/query/space-rpc";
import { EnterpriseAccess } from "../../../../shell-v3/enterprise-access";
import { RecallAction } from "../../../../stage-a/live/RecallAction";
import { announce } from "../../../../stage-a/live/transport";
import { CompanyPrivateChat } from "../CompanyPrivateChat";
import { request as chatRequest, consentStatus } from "./history";

vi.mock("../EnterpriseModelPicker", () => ({
  EnterpriseModelPicker: () => <div data-testid="enterprise-picker">已授权目录</div>,
}));
vi.mock("../../../settings/EnterpriseStandardsSettings", () => ({
  BotEnterpriseStandard: () => null,
}));
vi.mock("../../../../lib/calls/voice-consent", () => ({ promptDataConsent: vi.fn() }));
vi.mock("@rakazo/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children: string }) => <div>{children}</div>,
}));

const request = vi.fn<typeof fetch>();
const turn = { id: "5", text: "仅合成历史", answer: "仅合成回复", state: "done" };
const allowed = {
  turns: [turn],
  canSend: true,
  reviewer: false,
  representative: true,
  guide: null,
};
const denied = () => Response.json({ error: "无法访问此私聊" }, { status: 403 });
const page = {
  ...allowed,
  turns: Array.from({ length: 60 }, (_, i) => ({ ...turn, id: String(i + 2) })),
};
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(toast, "error");
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  request.mockReset().mockRejectedValue(new Error("Unexpected offline request"));
  // V3 reads toolbar permissions independently of the ordered chat/consent fixtures.
  vi.stubGlobal("fetch", (url: RequestInfo | URL, init?: RequestInit) =>
    /^\/api\/v1\/torchling\/bots\/[^/]+\/composer$/.test(String(url)) &&
    (!init?.method || init.method === "GET")
      ? Promise.resolve(Response.json({ error: "未开放工具栏" }, { status: 403 }))
      : request(url, init),
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function show(
  bot = "bot",
  uid = "member",
  embedded = false,
  space = "home",
  projectId?: string,
) {
  await act(async () =>
    root.render(
      <QueryUserProvider value={uid}>
        <EnterpriseAccess.Provider value={{ uid, admin: uid === "owner" || uid === "admin" }}>
          <SpaceRpcProvider spaceId={space}>
            <CompanyPrivateChat
              projectId={projectId}
              bot={bot}
              name="测试岗位"
              openMenu={() => {}}
              headerActions={embedded ? <button type="button">工作台入口</button> : undefined}
            />
          </SpaceRpcProvider>
        </EnterpriseAccess.Provider>
      </QueryUserProvider>,
    ),
  );
  await act(async () => {
    await flush();
  });
}
function button(text: string) {
  const item = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === text);
  if (!item) throw Error(`Missing action ${text}`);
  return item;
}
async function click(text: string) {
  await act(async () => button(text).click());
  await act(async () => {
    await flush();
  });
}
it.each(["member", "admin", "owner"])(
  "ADM-01 %s public/project private chat never mounts the bottom model picker",
  async (role) => {
    request.mockResolvedValueOnce(Response.json(allowed));
    await show("bot", role);
    expect(host.querySelector('textarea[aria-label="私聊消息"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="enterprise-picker"]')).toBeNull();
  },
);
it.each(["suspended", "retired"] as const)(
  "opens only explicit %s history without a composer",
  async (reason) => {
    request.mockResolvedValueOnce(
      Response.json({
        ...withFiles(false),
        turns: [
          turn,
          { ...turn, id: "6", state: "pending", answer: null },
          { ...turn, id: "7", state: "pending", answer: null, createdAt: "2025-02-01" },
        ],
        canSend: false,
        readOnly: true,
        readOnlyReason: reason,
        canUpload: false,
      }),
    );
    await show("bot", "member", true);
    expect(host.textContent).toContain(turn.text);
    expect(host.textContent).toContain(reason === "retired" ? "已卸任" : "已暂停");
    expect(host.textContent).not.toMatch(/刷新回复|等待回复|可刷新查看/);
    expect(host.textContent).toContain(turn.answer);
    expect(host.querySelector("form")).toBeNull();
    await click("岗位介绍");
    expect(host.textContent).toContain("查看历史对话");
    expect(host.textContent).not.toContain("继续对话");
  },
);
async function draft() {
  const input = host.querySelector<HTMLTextAreaElement>('[aria-label="私聊消息"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
      input,
      "合成草稿",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function expectClosed() {
  expect(host.textContent).not.toContain(turn.text);
  expect(host.textContent).not.toContain(turn.answer);
  expect(host.textContent).not.toContain("更早消息");
  expect(host.querySelector("form")).toBeNull();
}
function expectDenied() {
  expectClosed();
  expect(toast.error).not.toHaveBeenCalled();
  expect(host.textContent).toContain("当前无法访问此私聊");
  expect(host.textContent).toContain("重新检查");
  expect(host.querySelector('[aria-label="私聊消息"]')).toBeNull();
  expect(host.querySelector("header")).toBeNull();
}
function expectPaused() {
  expectClosed();
  expect(toast.error).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("当前无法访问此私聊");
  expect(host.textContent).not.toContain("重新检查");
  expect(host.textContent).not.toContain("会话查阅");
  expect(host.querySelector("header")?.textContent).toContain("测试岗位");
  expect(host.querySelector('[role="status"]')?.textContent).toContain("重试");
  expect(button("发送").disabled).toBe(true);
  const field = host.querySelector<HTMLTextAreaElement>('[aria-label="私聊消息"]');
  expect(field?.disabled).toBe(true);
  expect(field?.value).toBe("");
}
const unavailable = [
  ["404", () => Response.json({ ...allowed, reviewer: true }, { status: 404 })],
  ["false", () => Response.json({ ...allowed, canSend: false, reviewer: true })],
  ["missing", () => Response.json({ ...allowed, canSend: undefined, reviewer: true })],
] as const;

it.each(unavailable)(
  "keeps the initial frame but rejects private turns on %s",
  async (_, response) => {
    request.mockResolvedValueOnce(response()).mockResolvedValueOnce(Response.json(allowed));
    await show("bot", "member", true);
    expectPaused();
    expect(host.textContent).toContain("工作台入口");
    await click("发送");
    expect(request).toHaveBeenCalledTimes(1);
    const frame = host.querySelector("main");
    await click("重试");
    expect(host.querySelector("main")).toBe(frame);
    expect(host.textContent).toContain(turn.text);
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="私聊消息"]')?.disabled).toBe(
      false,
    );
    expect(request).toHaveBeenCalledTimes(2);
  },
);

it.each([401, 403])(
  "denies an initial history %i and can recover on a new grant",
  async (status) => {
    request
      .mockResolvedValueOnce(Response.json(allowed, { status }))
      .mockResolvedValueOnce(Response.json(allowed));
    await show();
    expectDenied();
    await click("重新检查");
    expect(host.textContent).toContain(turn.text);
    expect(host.querySelector("form")).not.toBeNull();
  },
);
it("rechecks a previously open tab on focus and forgets earlier pages and the draft", async () => {
  request
    .mockResolvedValueOnce(Response.json(page))
    .mockResolvedValueOnce(
      Response.json({ ...allowed, turns: [{ ...turn, id: "1", text: "更早内容" }] }),
    )
    .mockResolvedValueOnce(denied());
  await show();
  await click("更早消息");
  expect(host.textContent).toContain("更早内容");
  await draft();
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await flush();
  });
  expectClosed();
  expect(host.textContent).not.toContain("更早内容");
  expect(request).toHaveBeenCalledTimes(3);
});
it("blocks late pagination results from restoring a refused conversation", async () => {
  const old = deferred<Response>();
  request
    .mockResolvedValueOnce(Response.json(page))
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(denied());
  await show();
  await click("更早消息");
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await flush();
  });
  await act(async () => old.resolve(Response.json({ ...allowed, turns: [{ ...turn, id: "1" }] })));
  expectClosed();
});
it.each([401, 403])(
  "closes on a direct history page denial %i without a focus change",
  async (status) => {
    request
      .mockResolvedValueOnce(Response.json(page))
      .mockResolvedValueOnce(Response.json({}, { status }));
    await show();
    await click("更早消息");
    expectDenied();
  },
);
it.each([401, 403, 404])(
  "pauses on consent %i without sending or denying the entire chat",
  async (status) => {
    request
      .mockResolvedValueOnce(Response.json(allowed))
      .mockResolvedValueOnce(Response.json({}, { status }));
    await show();
    await draft();
    await click("发送");
    expect(request.mock.calls[1]?.[0]).toMatch(/\/consent$/);
    expect(request).toHaveBeenCalledTimes(2);
    expectPaused();
  },
);
it.each([401, 403])("purges local history on send refusal %i", async (status) => {
  request
    .mockResolvedValueOnce(Response.json(allowed))
    .mockResolvedValueOnce(Response.json({ recipients: [] }))
    .mockResolvedValueOnce(Response.json({}, { status }));
  await show();
  await draft();
  await click("发送");
  expect(request.mock.calls[2]?.[1]?.method).toBe("POST");
  expectDenied();
});
it("keeps the separate audit entry but no composer for a verified reader outside the audience", async () => {
  request
    .mockResolvedValueOnce(
      Response.json({ error: "无法访问此私聊", reviewer: true }, { status: 403 }),
    )
    .mockResolvedValueOnce(Response.json({ conversations: [] }));
  await show();
  expectClosed();
  await click("会话查阅");
  expect(request.mock.calls[1]?.[0]).toMatch(/\/directory$/);
  expect(host.textContent).toContain("记录原因并查看");
});
it("binds project history, consent, send and refresh to the selected project", async () => {
  request
    .mockResolvedValueOnce(Response.json({ ...allowed, guide: null }))
    .mockResolvedValueOnce(Response.json({ recipients: [] }))
    .mockResolvedValueOnce(Response.json({ id: "6" }, { status: 202 }))
    .mockResolvedValueOnce(Response.json({ ...allowed, guide: null }));
  await show("bot", "member", true, "project", "project");
  await draft();
  await click("发送");
  expect(request).toHaveBeenCalledTimes(4);
  for (const [, options] of request.mock.calls)
    expect(new Headers(options?.headers).get("x-rakazo-space-id")).toBe("project");
  expect(host.textContent).not.toContain("共享文件");
});
it("keeps the same nonce for an unconfirmed send and reads fresh history on success", async () => {
  request
    .mockResolvedValueOnce(Response.json(allowed))
    .mockResolvedValueOnce(Response.json({ recipients: [] }))
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(Response.json({ recipients: [] }))
    .mockResolvedValueOnce(Response.json({ id: "6" }, { status: 202 }))
    .mockResolvedValueOnce(
      Response.json({ ...allowed, turns: [{ ...turn, id: "6", text: "已送达" }] }),
    );
  await show();
  await draft();
  await click("发送");
  expect(host.textContent).toContain(turn.text);
  expect(toast.error).toHaveBeenCalledTimes(1);
  await click("发送");
  expect(request.mock.calls[4]?.[1]?.body).toBe(request.mock.calls[2]?.[1]?.body);
  expect(host.textContent).toContain("已送达");
});
it("never renders the old account's turns while a replacement account is loading", async () => {
  const next = deferred<Response>();
  request.mockResolvedValueOnce(Response.json(allowed)).mockReturnValueOnce(next.promise);
  await show();
  expect(host.textContent).toContain(turn.text);
  await show("bot", "another");
  expect(host.textContent).not.toContain(turn.text);
  await act(async () => next.resolve(Response.json({ ...allowed, turns: [] })));
});

it("hides a resumed tab until revalidated but preserves an eligible member's draft", async () => {
  const check = deferred<Response>();
  request.mockResolvedValueOnce(Response.json(allowed)).mockReturnValueOnce(check.promise);
  await show();
  await draft();
  await act(async () => {
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    await flush();
  });
  expect(host.querySelector("form")?.closest("[hidden]")).toBeTruthy();
  await act(async () => check.resolve(Response.json(allowed)));
  const field = host.querySelector<HTMLTextAreaElement>('[aria-label="私聊消息"]');
  expect(field?.closest("[hidden]")).toBeNull();
  expect(field?.value).toBe("合成草稿");
  expect(host.textContent).toContain(turn.text);
});
it("invalidates only this user's workbench shortcuts and can reopen after a fresh grant", async () => {
  const own = ["torchling", "directory", "member"];
  const other = ["torchling", "directory", "another"];
  root.queryClient.setQueryData(own, {});
  root.queryClient.setQueryData(other, {});
  request
    .mockResolvedValueOnce(Response.json(allowed))
    .mockResolvedValueOnce(new Response("forbidden", { status: 403 }))
    .mockResolvedValueOnce(Response.json({ ...allowed, turns: [] }));
  await show();
  await draft();
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
  });
  expectClosed();
  expect(root.queryClient.getQueryState(own)?.isInvalidated).toBe(true);
  expect(root.queryClient.getQueryState(other)?.isInvalidated).toBe(false);
  await click("重新检查");
  expect(host.querySelector<HTMLTextAreaElement>('[aria-label="私聊消息"]')?.value).toBe("");
  expect(host.textContent).not.toContain(turn.text);
});
it("does not resume a pending consent flow after the displayed chat has been revoked", async () => {
  const pending = deferred<Response>();
  request
    .mockResolvedValueOnce(Response.json(allowed))
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(denied());
  await show();
  await draft();
  await click("发送");
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await flush();
  });
  await act(async () => pending.resolve(Response.json({ recipients: [] })));
  expectClosed();
  expect(request.mock.calls.map(([, options]) => options?.method)).toEqual(["GET", "GET", "GET"]);
});
it("discards the late successful refresh superseded by a denial", async () => {
  const old = deferred<Response>();
  request
    .mockResolvedValueOnce(Response.json(allowed))
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(denied());
  await show();
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
    await flush();
  });
  await act(async () => old.resolve(Response.json(allowed)));
  expectClosed();
});

const withFiles = (canEdit: boolean) => ({
  ...allowed,
  guide: { canEdit, color: "#667755", description: "演示", revision: 1 },
});
const listing = () =>
  Response.json({
    files: [{ id: "one", name: "模拟资料.pdf", bytes: 40, createdAt: "2026-01-01" }],
  });

async function openFiles(canEdit = false) {
  await show("bot", "member", true);
  await draft();
  expect(host.textContent).not.toContain("规范接口");
  await click("共享文件");
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).not.toContain("正在读取文件");
  });
  expect(request.mock.calls[1]?.[0]).toMatch(/private-chat\/files$/);
  expect(host.textContent?.includes("发布文件")).toBe(canEdit);
}

async function verifyDraft() {
  await click("对话");
  expect(host.textContent).toContain(turn.text);
  expect(host.querySelector<HTMLTextAreaElement>('[aria-label="私聊消息"]')?.value).toBe(
    "合成草稿",
  );
}

it.each([
  ["list", 403],
  ["list", 404],
  ["list", 401],
  ["download", 403],
  ["download", 404],
  ["download", 401],
] as const)(
  "keeps the chat draft on %s refusal %i, rechecking only on 401",
  async (operation, status) => {
    request.mockResolvedValueOnce(Response.json(withFiles(false)));
    if (operation === "download") request.mockResolvedValueOnce(listing());
    request.mockResolvedValueOnce(new Response(null, { status }));
    if (status === 401) request.mockResolvedValueOnce(Response.json(withFiles(false)));
    await openFiles();
    if (operation === "download") await click("下载");
    await vi.waitFor(async () => {
      await act(flush);
      expect(host.textContent).toContain(
        status === 403
          ? "暂无该岗位共享文件查看权限"
          : status === 401
            ? "登录状态已失效"
            : "该共享文件或岗位已不可用",
      );
      expect(host.textContent).not.toContain("重试");
      expect(host.textContent).not.toContain("模拟资料.pdf");
    });
    expect(
      request.mock.calls.filter(([url]) => String(url).endsWith("/private-chat")),
    ).toHaveLength(status === 401 ? 2 : 1);
    expect(request).toHaveBeenCalledTimes(
      (operation === "download" ? 3 : 2) + Number(status === 401),
    );
    await verifyDraft();
  },
);

it.each([401, 403])("closes when file 401 leads to a history %i", async (status) => {
  request
    .mockResolvedValueOnce(Response.json(withFiles(false)))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({}, { status }));
  await openFiles();
  expect(request.mock.calls[2]?.[0]).toMatch(/\/private-chat$/);
  expect(host.textContent).toContain("当前无法访问此私聊");
  expectClosed();
});

it.each([false, true])(
  "gates the first publication on guide.canEdit=%s even after a listing failure",
  async (canEdit) => {
    request
      .mockResolvedValueOnce(Response.json(withFiles(canEdit)))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    await openFiles(canEdit);
    expect(host.textContent).toContain("无法读取岗位共享文件");
    const input = host.querySelector<HTMLInputElement>("input[type=file]");
    if (canEdit) {
      expect(button("发布文件").disabled).toBe(false);
      request
        .mockResolvedValueOnce(new Response(null, { status: 201 }))
        .mockResolvedValueOnce(listing());
      const file = new File(["synthetic"], "初稿.pdf", { type: "application/pdf" });
      Object.defineProperty(input, "files", { value: [file] });
      await act(async () => {
        input?.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await vi.waitFor(async () => {
        await act(flush);
        expect(host.textContent).toContain("模拟资料.pdf");
      });
      expect(request.mock.calls[2]?.[1]?.method).toBe("POST");
      expect(request.mock.calls[2]?.[1]?.body).toBe(file);
      expect(request).toHaveBeenCalledTimes(4);
    } else {
      expect(input).toBeNull();
      expect(request).toHaveBeenCalledTimes(2);
    }
    await verifyDraft();
  },
);

it.each([
  ["DELETE", 403],
  ["POST", 404],
  ["DELETE", 401],
  ["POST", 401],
] as const)("clears refused %s files (%i) without discarding the draft", async (method, status) => {
  request
    .mockResolvedValueOnce(Response.json(withFiles(true)))
    .mockResolvedValueOnce(listing())
    .mockResolvedValueOnce(new Response(null, { status }));
  if (status === 401) request.mockResolvedValueOnce(Response.json(withFiles(true)));
  await openFiles(true);
  if (method === "DELETE") {
    await click("撤下");
    const dialog = document.querySelector('[data-torchling-modal="sm"]');
    expect(dialog?.textContent).toContain("从本岗位撤下");
    await act(async () =>
      dialog?.querySelector<HTMLButtonElement>("footer button:last-child")?.click(),
    );
  } else {
    const input = host.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { value: [new File(["test"], "初稿.pdf")] });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toContain(
      status === 403
        ? "暂无该岗位共享文件查看权限"
        : status === 401
          ? "登录状态已失效"
          : "该共享文件或岗位已不可用",
    );
    expect(
      [...host.querySelectorAll("button")].some((button) => button.textContent?.trim() === "重试"),
    ).toBe(false);
    expect(host.textContent).not.toContain("模拟资料.pdf");
  });
  expect(request.mock.calls[2]?.[1]?.method).toBe(method);
  expect(request).toHaveBeenCalledTimes(status === 401 ? 4 : 3);
  if (status === 401) expect(request.mock.calls[3]?.[0]).toMatch(/\/private-chat$/);
  await verifyDraft();
});

it.each(unavailable)(
  "forgets older pages and draft on focus history %s, then recovers cleanly",
  async (_, response) => {
    request
      .mockResolvedValueOnce(Response.json(page))
      .mockResolvedValueOnce(
        Response.json({ ...allowed, turns: [{ ...turn, id: "1", text: "旧分页" }] }),
      )
      .mockResolvedValueOnce(response())
      .mockResolvedValueOnce(Response.json({ ...allowed, turns: [] }));
    await show();
    await draft();
    await click("更早消息");
    expect(host.textContent).toContain("旧分页");
    const frame = host.querySelector("main");
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expectPaused();
    expect(host.querySelector("main")).toBe(frame);
    expect(host.textContent).not.toContain("旧分页");
    await click("发送");
    expect(request).toHaveBeenCalledTimes(3);
    await click("重试");
    expect(host.querySelector("form")).not.toBeNull();
    expect(host.textContent).not.toContain("旧分页");
    expect(host.textContent).not.toContain(turn.text);
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="私聊消息"]')?.value).toBe("");
    expect(button("发送").disabled).toBe(true);
  },
);

it.each(unavailable)("pauses both history and sending on pagination %s", async (_, response) => {
  request.mockResolvedValueOnce(Response.json(page)).mockResolvedValueOnce(response());
  await show();
  await draft();
  const frame = host.querySelector("main");
  await click("更早消息");
  expect(request.mock.calls[1]?.[0]).toMatch(/\?before=2$/);
  expectPaused();
  expect(host.querySelector("main")).toBe(frame);
  await click("发送");
  expect(request).toHaveBeenCalledTimes(2);
});

it("pauses on send 404 and retries history without replaying the draft", async () => {
  request
    .mockResolvedValueOnce(Response.json(allowed))
    .mockResolvedValueOnce(Response.json({ recipients: [] }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ ...allowed, turns: [] }));
  await show();
  await draft();
  const frame = host.querySelector("main");
  await click("发送");
  expectPaused();
  expect(host.querySelector("main")).toBe(frame);
  await click("发送");
  await click("重试");
  expect(request.mock.calls.map(([, options]) => options?.method)).toEqual([
    "GET",
    "GET",
    "POST",
    "GET",
  ]);
  expect(host.querySelector<HTMLTextAreaElement>('[aria-label="私聊消息"]')?.value).toBe("");
  expect(button("发送").disabled).toBe(true);
});

it.each(unavailable)(
  "checks history after a send acknowledgement and pauses on %s",
  async (_, response) => {
    request
      .mockResolvedValueOnce(Response.json(allowed))
      .mockResolvedValueOnce(Response.json({ recipients: [] }))
      .mockResolvedValueOnce(Response.json({ id: "8" }, { status: 202 }))
      .mockResolvedValueOnce(response());
    await show();
    await draft();
    await click("发送");
    expectPaused();
    expect(request.mock.calls.map(([, options]) => options?.method)).toEqual([
      "GET",
      "GET",
      "POST",
      "GET",
    ]);
  },
);

it.each(unavailable)(
  "file 401 and history %s pause the chat without a whole-page denial",
  async (_, response) => {
    request
      .mockResolvedValueOnce(Response.json(withFiles(false)))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(response());
    await openFiles();
    expect(request.mock.calls[2]?.[0]).toMatch(/\/private-chat$/);
    expectPaused();
    expect(host.querySelector('[aria-label="岗位共享文件"]')).toBeNull();
    await vi.waitFor(() =>
      expect(
        root.queryClient.getQueryCache().findAll({ queryKey: ["torchling", "bot-files"] }),
      ).toHaveLength(0),
    );
  },
);

it("does not consume consent or accept a submit while a focus recheck is unresolved", async () => {
  const consent = deferred<Response>();
  const check = deferred<Response>();
  request
    .mockResolvedValueOnce(Response.json(allowed))
    .mockReturnValueOnce(consent.promise)
    .mockReturnValueOnce(check.promise);
  await show();
  await draft();
  await click("发送");
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(request.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  expect(host.querySelector("form")?.closest("[hidden][inert]")).not.toBeNull();
  await act(async () => consent.resolve(Response.json({ recipients: [] })));
  await act(async () => {
    host
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flush();
  });
  expect(request.mock.calls.map(([, options]) => options?.method)).toEqual(["GET", "GET", "GET"]);
  await act(async () => check.resolve(Response.json({ ...allowed, canSend: false })));
  expectPaused();
});

it.each(["older", "send"] as const)(
  "ignores a late %s result after a newer grant",
  async (operation) => {
    const pending = deferred<Response>();
    request.mockResolvedValueOnce(Response.json(page));
    if (operation === "send") request.mockResolvedValueOnce(Response.json({ recipients: [] }));
    request
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(
        Response.json({ ...allowed, turns: [{ ...turn, text: "新核权结果" }] }),
      );
    await show();
    await draft();
    await click(operation === "older" ? "更早消息" : "发送");
    const previous = request.mock.calls.at(-1)?.[1]?.signal;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(previous?.aborted).toBe(true);
    expect(host.textContent).toContain("新核权结果");
    const old =
      operation === "older"
        ? Response.json({ ...allowed, turns: [{ ...turn, id: "1", text: "迟到分页" }] })
        : new Response(null, { status: 403 });
    await act(async () => pending.resolve(old));
    expect(host.textContent).toContain("新核权结果");
    expect(toast.error).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("迟到分页");
    expect(host.textContent).not.toContain("当前无法访问此私聊");
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="私聊消息"]')?.value).toBe(
      "合成草稿",
    );
  },
);

it("does not restore a stale grant after a later missing-permission response", async () => {
  const prior = deferred<Response>();
  request
    .mockResolvedValueOnce(Response.json(allowed))
    .mockReturnValueOnce(prior.promise)
    .mockResolvedValueOnce(Response.json({ turns: [turn] }));
  await show();
  await draft();
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
    await flush();
  });
  expectPaused();
  await act(async () => prior.resolve(Response.json(allowed)));
  expectPaused();
});

it.each([
  ["bot", "another", "home"],
  ["bot", "member", "other"],
  ["different", "member", "home"],
] as const)("keeps data separate after switching to %s / %s / %s", async (bot, uid, space) => {
  const old = deferred<Response>();
  request
    .mockResolvedValueOnce(Response.json(allowed))
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(Response.json({ ...allowed, turns: [] }));
  await show();
  await draft();
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await show(bot, uid, false, space);
  expect(request.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  await act(async () => old.resolve(Response.json(allowed)));
  expect(host.textContent).not.toContain(turn.text);
  expect(host.textContent).not.toContain(turn.answer);
  expect(host.querySelector<HTMLTextAreaElement>('[aria-label="私聊消息"]')?.value).toBe("");
  expect(button("发送").disabled).toBe(true);
});

it("keeps the same turn in place when before prepends and removes the older button", async () => {
  const first = deferred<Response>();
  request.mockResolvedValueOnce(Response.json(page)).mockReturnValueOnce(first.promise);
  await show();
  const el = host.querySelector<HTMLDivElement>('[aria-label="私聊记录"]')!;
  const previous = el.querySelector("ol > li")!;
  Object.defineProperties(el, { clientHeight: { value: 600 }, scrollHeight: { value: 3000 } });
  vi.spyOn(previous, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, (previous.previousElementSibling ? 145 : 50) - el.scrollTop, 330, 65),
  );
  await click("更早消息");
  el.scrollTop = 25;
  await act(async () => {
    el.dispatchEvent(new Event("scroll"));
  });
  const top = previous.getBoundingClientRect().top;
  await act(async () => {
    first.resolve(Response.json({ ...allowed, turns: [{ ...turn, id: "1", text: "更早一页" }] }));
    await flush();
  });
  expect(request.mock.calls[1]?.[0]).toMatch(/\?before=2$/);
  expect(el.textContent).toContain("更早一页");
  expect(el.textContent).not.toContain("更早消息");
  expect(previous.getBoundingClientRect().top).toBe(top);
  await click("回到最新");
  expect(el.scrollTop).toBe(el.scrollHeight);
});

it("offers a manual read after a slow turn without re-submitting it", async () => {
  request
    .mockResolvedValueOnce(
      Response.json({
        ...allowed,
        turns: [{ ...turn, state: "pending", answer: null, createdAt: "2025-01-01T00:00:00.000Z" }],
      }),
    )
    .mockResolvedValueOnce(Response.json(allowed));
  await show();
  expect(host.textContent).toContain("无需重复发送");
  await click("刷新回复");
  expect(host.textContent).toContain("仅合成回复");
  expect(request).toHaveBeenCalledTimes(2);
  for (const [, init] of request.mock.calls) expect(init?.method).toBe("GET");
});

it("keeps the same visible log through unchanged live updates and clears immediately on a 403", async () => {
  const waiting = {
    ...allowed,
    turns: [{ ...turn, state: "pending", answer: null, createdAt: new Date().toISOString() }],
  };
  const blocked = deferred<Response>();
  request
    .mockResolvedValueOnce(Response.json(waiting))
    .mockReturnValueOnce(blocked.promise)
    .mockResolvedValueOnce(Response.json(waiting))
    .mockResolvedValueOnce(Response.json(waiting))
    .mockResolvedValueOnce(denied());
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () =>
      root.render(
        <QueryUserProvider value="member">
          <SpaceRpcProvider spaceId="home">
            <CompanyPrivateChat bot="bot" name="测试岗位" openMenu={() => {}} />
          </SpaceRpcProvider>
        </QueryUserProvider>,
      ),
    );
    const log = host.querySelector('[role="log"]')!;
    expect(log).toBeTruthy();
    const row = log.querySelector("li");
    const stable = () => {
      expect(host.querySelector('[role="log"]')).toBe(log);
      expect(log.querySelector("li")).toBe(row);
      expect(log.closest("[hidden],[inert]")).toBeNull();
      expect(host.textContent).not.toContain("正在核对会话权限");
    };
    const tick = () =>
      act(async () => {
        announce("refresh");
      });
    await tick();
    stable();
    await tick();
    stable();
    expect(request).toHaveBeenCalledTimes(2);
    await act(async () => blocked.resolve(Response.json(waiting)));
    await tick();
    stable();
    await tick();
    stable();
    await tick();
    expectClosed();
    expect(request).toHaveBeenCalledTimes(5);
  } finally {
    vi.useRealTimers();
  }
});

const origin = { conversationId: "thread", messageId: "m", turnId: "turn", expectedRevision: "1" };
const exitProof = [{ id: "e", rev: "1", digest: "f".repeat(64) }];
const stopped = {
  state: "stopped",
  dispositionId: "d",
  exitProof,
  locksReleased: true,
  retained: [],
  stoppedBranches: [{ runId: "a", exitProof, locksReleased: true }],
  receipts: [],
  pendingRuns: [],
};
it("looks up an uncertain recall with the initial request and only refills after proof", async () => {
  const edit = vi.fn(async () => {});
  request
    .mockResolvedValueOnce(Response.json({ error: "未确认" }, { status: 503 }))
    .mockResolvedValueOnce(Response.json(stopped));
  await act(async () => root.render(<RecallAction origin={origin} edit={edit} />));
  await click("撤回并停止");
  expect(host.textContent).not.toContain("重新编辑");
  expect(button("查看状态").disabled).toBe(false);
  await click("查看状态");
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    "/api/v1/torchling/stage-a/messages/m/recall",
    "/api/v1/torchling/stage-a/messages/m/recall/status",
  ]);
  expect(request.mock.calls[1]?.[1]?.body).toBe(request.mock.calls[0]?.[1]?.body);
  expect(host.textContent).toContain("已停止");
  expect(edit).not.toHaveBeenCalled();
  await click("重新编辑");
  expect(edit).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledTimes(2);
});
it.each([true, false])(
  "restores a persisted operation by status only, matching evidence %s",
  async (matches) => {
    const saved = {
      requestId: "previous",
      dispositionId: "d",
      state: "stopped",
      expectedRevision: "1",
    };
    request.mockResolvedValueOnce(
      Response.json(matches ? stopped : { ...stopped, exitProof: [], locksReleased: false }),
    );
    await act(async () =>
      root.render(<RecallAction origin={origin} edit={async () => {}} persisted={saved} />),
    );
    await act(async () => {
      await flush();
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0]).toMatch(/\/recall\/status$/);
    expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toMatchObject({
      requestId: "previous",
    });
    expect(host.textContent).not.toContain("撤回并停止");
    expect(host.textContent?.includes("重新编辑")).toBe(matches);
  },
);

it.each([200, 403])(
  "rechecks only project history after an SSE 403 (history %i)",
  async (status) => {
    const pending = {
      ...allowed,
      conversationId: "dm",
      turns: [{ ...turn, answer: null, state: "pending" }],
    };
    let first = true;
    request.mockImplementation(async (url) => {
      if (String(url).startsWith("/api/torchling/work-overview")) return Response.json({});
      if (String(url).endsWith("/stream")) return denied();
      if (first) {
        first = false;
        return Response.json(pending);
      }
      return Response.json({ ...allowed, conversationId: "dm" }, { status });
    });
    await show("bot", "member", true, "project", "project");
    await act(flush);
    const calls = request.mock.calls.filter(([url]) =>
      String(url).startsWith("/api/v1/torchling/"),
    );
    expect(calls).toHaveLength(3);
    expect(String(calls[1]?.[0])).toContain("/turns/dm%3A5/stream");
    expect(calls[2]?.[0]).toBe(calls[0]?.[0]);
    for (const [, options] of calls)
      expect(new Headers(options?.headers).get("x-rakazo-space-id")).toBe("project");
    if (status === 403) expectDenied();
    else expect(host.textContent).toContain(turn.answer);
  },
);

const consent503 = () =>
  new Response("Service Unavailable", { status: 503, headers: { "Retry-After": "1" } });
it("shares in-flight consent reads only for this grant and preserves the final HTTP error", async () => {
  const { signal } = new AbortController();
  request.mockImplementation(async () => consent503());
  vi.useFakeTimers();
  try {
    const a = consentStatus("/chat", signal, "project");
    expect(consentStatus("/chat", signal, "project")).toBe(a);
    const rejection = expect(a).rejects.toMatchObject({ status: 503, retryAfter: "1" });
    await vi.advanceTimersByTimeAsync(999);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await rejection;
    expect(request).toHaveBeenCalledTimes(2);
    request.mockResolvedValueOnce(Response.json({ recipients: [] }));
    await consentStatus("/chat", signal, "project");
    expect(request).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});
it("caps consent backoff and never replays either POST after a 503", async () => {
  const { signal } = new AbortController();
  request
    .mockResolvedValueOnce(new Response(null, { status: 503, headers: { "Retry-After": "900" } }))
    .mockResolvedValueOnce(Response.json({ recipients: [] }))
    .mockImplementation(async () => consent503());
  vi.useFakeTimers();
  try {
    const read = consentStatus("/chat", signal);
    await vi.advanceTimersByTimeAsync(1999);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await read;
    for (const url of ["/chat/consent", "/chat"])
      await expect(chatRequest(url, {}, signal)).rejects.toMatchObject({
        status: 503,
        consentRead: false,
      });
    await vi.advanceTimersByTimeAsync(3000);
    expect(request.mock.calls.map(([, opts]) => opts?.method)).toEqual([
      "GET",
      "GET",
      "POST",
      "POST",
    ]);
  } finally {
    vi.useRealTimers();
  }
});

it("retains the draft and a dismissible message after two 503s without posting", async () => {
  request
    .mockResolvedValueOnce(Response.json(allowed))
    .mockResolvedValueOnce(consent503())
    .mockResolvedValueOnce(consent503());
  await show();
  await draft();
  await click("发送");
  await act(async () => {
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledOnce(), { timeout: 2500 });
  });
  expect(request.mock.calls.map(([, opts]) => opts?.method)).toEqual(["GET", "GET", "GET"]);
  expect(host.querySelector("form [role=alert]")?.textContent).toContain("消息未发送");
  await click("关闭");
  expect(host.querySelector("form [role=alert]")).toBeNull();
  expect(host.querySelector<HTMLTextAreaElement>('[aria-label="私聊消息"]')?.value).toBe(
    "合成草稿",
  );
});
it("aborts the consent backoff as soon as the selected bot changes", async () => {
  request
    .mockResolvedValueOnce(Response.json(allowed))
    .mockResolvedValueOnce(consent503())
    .mockResolvedValueOnce(Response.json(allowed));
  await show();
  await draft();
  await click("发送");
  const signal = request.mock.calls[1]?.[1]?.signal;
  await show("other");
  expect(signal?.aborted).toBe(true);
  expect(request.mock.calls.filter(([url]) => String(url).endsWith("/consent"))).toHaveLength(1);
  expect(toast.error).not.toHaveBeenCalled();
});
it("labels a project assistant and keeps the read-only guide without public files tabs", async () => {
  request.mockResolvedValueOnce(
    Response.json({
      ...allowed,
      representative: false,
      project: true,
      guide: {
        description: "协助推进本项目交付",
        color: "blue",
        avatarSet: "rakazo",
        responsibilities: "查询本项目微盘并创建任务",
        collaboration: "",
        example: "",
        revision: 0,
        canEdit: false,
        canManageReaders: false,
      },
    }),
  );
  await show("proj-bot", "member", true, "qa-proj", "qa-proj");
  expect(host.textContent).toContain("项目助手");
  expect(host.textContent).not.toContain("私聊");
  expect(host.querySelector('[data-slot="badge"]')?.textContent ?? host.textContent).toContain(
    "项目助手",
  );
  expect(host.textContent).toContain("岗位介绍");
  expect(host.textContent).not.toContain("共享文件");
  expect(host.querySelector("img,svg")).toBeTruthy();
});
it("shows a specific reason and regeneration for every authorized failed turn", async () => {
  const reasons = {
    busy: "系统繁忙，请点击重新生成",
    unavailable: "模型服务暂时不可用，请稍后重试",
    quota: "可用额度不足",
    denied: "本轮授权已失效",
    policy: "请求未通过策略检查",
    timeout: "回复超时",
    failed: "本次回复未完成",
  };
  const turns = Object.keys(reasons).map((failureCode, i) => ({
    ...turn,
    id: String(i + 1),
    answer: null,
    state: "failed",
    failureCode,
  }));
  request.mockResolvedValueOnce(Response.json({ ...allowed, turns }));
  await show();
  for (const [i, reason] of Object.values(reasons).entries()) {
    const row = host.querySelector(`[data-turn-id="${i + 1}"]`);
    expect(row?.textContent).toContain(reason);
    expect(row?.textContent).toContain("重新生成");
  }
});
