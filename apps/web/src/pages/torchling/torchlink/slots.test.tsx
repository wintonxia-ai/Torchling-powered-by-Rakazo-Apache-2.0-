// @vitest-environment jsdom
import type { Bot } from "@rakazo/contracts";
import { deferred, flush } from "@rakazo/core/test-async";
import { defaultScheduler, notifyManager } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openMailPreview } from "../../../components/rich-preview/PreviewHost";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import type { TorchlingMountHandle } from "../../../vendor/torchlink-mount";
import { RoleWorkbenchPanel } from "../../role-workbench/role-workbench-panel";
import { CalendarSection } from "../connected/CalendarSection";
import { ConnectedPage } from "../connected/ConnectedPage";
import { capabilities } from "./mail-bridge";
import { MailSlot } from "./slots";

vi.mock("../../../lib/query/follow-stream", () => ({ followStream: () => () => {} }));

const bot = {
  id: "b2",
  internalId: "host-2",
  name: "询价助手",
  org: "采购组",
  role: "询价",
  status: "active",
  mailbox: "bot@example.invalid",
  approver: "采购组",
  since: "2026-12-19",
  nationalAicSlot: { status: "unassigned", note: "" },
  acpsSandbox: { formatValid: false, note: "" },
  e2PublicCard: {
    publisherDomain: "example.invalid",
    verificationLevel: "E2",
    selfAssertedNote: "自述名片",
    knownRevocationHistory: [],
  },
  allowed: [],
  forbidden: ["付款"],
  changes: [],
};
const base = "/api/v1/torchlink";
const status = "/api/v1/torchling/torchlink/status";
const request = vi.fn<typeof fetch>();
let host: HTMLDivElement, root: ReturnType<typeof createQueryRoot>;
let configured: boolean;
const date = "2026-12-16",
  tz = "Asia/Shanghai";
const row = {
  spaceId: "home",
  dateVersion: 1,
  canReschedule: true,
  dueLocalDate: date,
  dueSpaceTz: tz,
  plannedLocalDate: date,
  spaceTz: tz,
};
const work = {
  taskDue: [{ ...row, title: "团队任务", workId: "t" }],
  milestones: [{ ...row, title: "设备验收", milestoneId: "m", goalId: "g" }],
  goalDue: [{ ...row, title: "年度目标", goalId: "g" }],
};
function response(url: URL) {
  const path = url.pathname;
  if (path === status)
    return {
      configured,
      authMode: "host_assertion",
      mode: configured ? "connected" : "unconfigured",
    };
  if (path === "/api/torchling/schedule/work-items")
    return { uid: "u", ok: true, viewerTz: url.searchParams.get("viewerTz"), layers: work };
  if (path === `${base}/session/me`)
    return {
      userId: "u",
      principal_id: "u",
      tenant_id: "o",
      roles: ["operator"],
      authorized_project_ids: ["space:home"],
      auth_mode: "host_assertion",
      active_bot_epoch: 1,
      name: "林清",
      title: "采购",
      orgName: "采购组",
      mailboxId: "box",
      mailboxAddress: "me@example.invalid",
      avatarText: "林",
      role: "operator",
    };
  if (path === `${base}/health/control-plane`)
    return {
      status: "healthy",
      lastHeartbeatAt: "now",
      escapeCard: {
        providerName: "团队邮箱",
        webmailUrl: "https://example.invalid",
        adminConsoleUrl: "https://example.invalid",
        emergencySteps: [],
        cachedAt: "now",
        note: "",
      },
    };
  if (path === `${base}/mailboxes/box/sync-health`)
    return {
      mailboxId: "box",
      mailboxAddress: "me@example.invalid",
      overallState: "synced",
      summaryText: "已同步",
      lastSyncedAt: "now",
      directories: [],
    };
  if (path === `${base}/bots`) return [bot];
  if (path === `${base}/calendar/week`) {
    const weekStart = url.searchParams.get("weekStart");
    return {
      weekStart,
      weekEnd: "2026-12-20",
      timezone: tz,
      privateAuthState: "authorized",
      readOnlyDeadlines: [],
      events:
        weekStart === "2026-12-14"
          ? [
              {
                id: "e",
                layer: "work",
                title: "外部技术交流",
                date,
                startTime: "09:00",
                endTime: "10:00",
                timezone: tz,
                status: "confirmed",
                imip_partstat: "ACCEPTED",
                confirmed_status: "confirmed",
                statusLabel: "已确认",
                detail: "交流",
                canSendEmail: true,
              },
            ]
          : [],
    };
  }
  if (path === `${base}/calendar/external-preview`)
    return {
      inviteeEmail: "person@example.invalid",
      inviteeName: "访客",
      timezone: tz,
      privateAuthRevoked: true,
      privacySummary: "",
      slots:
        url.searchParams.get("week_start") === "2026-12-14"
          ? ["unknown", "available"].map((availability, i) => ({
              date,
              dayLabel: "周三",
              startTime: i ? "14:00" : "11:00",
              endTime: i ? "15:00" : "12:00",
              availability,
              displayText: "空闲",
            }))
          : [],
    };
  return [];
}
beforeEach(() => {
  notifyManager.setScheduler((callback) => callback());
  configured = true;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 15, 9));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "fetch",
    request.mockReset().mockImplementation(async (input, init) => {
      if (String(input).endsWith("/reschedules/preview"))
        return Response.json({
          previewToken: "p",
          signedPayload: {
            ...JSON.parse(String(init?.body)),
            spaceId: "home",
            riskLevel: "none",
            previewExpiresAt: "2026-12-20T00:00:00Z",
          },
        });
      if (String(input).endsWith("/reschedules/confirm"))
        return Response.json({ committedItems: [{ itemSeq: 1, afterDateVersion: 2 }] });
      return Response.json(response(new URL(String(input), "https://local.invalid")));
    }),
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  notifyManager.setScheduler(defaultScheduler);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function Location() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}
async function show(node: ReactNode) {
  await act(async () =>
    root.render(
      <QueryUserProvider value="u">
        <MemoryRouter initialEntries={["/w/mail"]}>
          <Location />
          {node}
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
}
async function ready(text: string) {
  await vi.waitFor(
    async () => {
      await act(flush);
      expect(host.textContent).toContain(text);
    },
    { timeout: 12000 },
  );
}
function proxyCalls() {
  return request.mock.calls.filter(([input]) => String(input).startsWith(`${base}/`));
}
const mail = (
  <MailSlot uid="u" spaceId="home">
    旧邮箱
  </MailSlot>
);
it("renders the real embedded mailbox and ledger without the standalone shell or bot administration", async () => {
  await act(async () => {
    await import("./runtime");
  });
  await show(mail);
  await ready("收件箱");
  expect(request.mock.calls[0]?.[0]).toBe(status);
  expect(String(proxyCalls()[0]?.[0])).toBe(`${base}/session/me`);
  const mount = host.querySelector(".torchlink-mount-root")!;
  expect(mount.getAttribute("data-host-mode")).toBe("torchling-embedded");
  expect(mount.querySelectorAll('[data-testid="torchling-embedded-workspace-bar"]')).toHaveLength(
    1,
  );
  const views = mount.querySelector('[role="tablist"][aria-label="邮箱视图"]')!;
  const inbox = views.querySelector<HTMLButtonElement>('button[role="tab"]:first-child')!;
  expect(inbox.textContent).toBe("收件箱");
  const icon = inbox.querySelector("svg");
  expect(icon).toBeTruthy();
  expect(views.children[1]?.textContent).toBe("联系人");
  const label = Array.from(inbox.childNodes).find((node) => node.nodeType === Node.TEXT_NODE)!;
  label.nodeValue = "邮件";
  await vi.waitFor(() => expect(inbox.textContent).toBe("收件箱"));
  expect(inbox.querySelector("svg")).toBe(icon);
  expect(mount.querySelector('header,[class*="w-[68px]"]')).toBeNull();
  const click = async (text: string) =>
    act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === text)!.click();
    });
  await click("企业名片与记录");
  await ready("查看成员详情");
  expect(mount.querySelector("form")).toBeNull();
  expect(mount.textContent).not.toContain("我的 Bot");
  await click("查看成员详情");
  await ready("/w/org/ai-orgs/bots/b2?panel=card");
});

it("keeps the ready mailbox through a pending status reset and drops it on a negative result", async () => {
  await show(mail);
  await ready("收件箱");
  const mount = host.querySelector(".torchlink-mount-root");
  expect(mount).not.toBeNull();
  const probe = deferred<Response>();
  const serve = request.getMockImplementation()!;
  request.mockImplementation((url, init) =>
    String(url) === status ? probe.promise : serve(url, init),
  );
  const queryKey = ["torchling", "u", "torchlink", "home", "status"];
  let reset: Promise<void> | undefined;
  await act(async () => {
    reset = root.queryClient.resetQueries({ queryKey });
    await flush();
  });
  expect(root.queryClient.getQueryState(queryKey)?.status).toBe("pending");
  expect(host.querySelector(".torchlink-mount-root")).toBe(mount);
  expect(host.textContent).not.toMatch(/正在加载邮件|尚未配置/);
  await act(async () => {
    probe.resolve(Response.json({ configured: false }));
    await reset;
  });
  await ready("企业邮箱尚未配置");
  expect(host.querySelector(".torchlink-mount-root")).toBeNull();
});

async function retryMail() {
  const action = host.querySelector<HTMLButtonElement>('[role="alert"] button');
  expect(action?.textContent).toBe("重新加载");
  expect(host.textContent).not.toMatch(/炬联|旧邮箱|正在加载邮件/);
  await act(async () => action!.click());
  await ready("收件箱");
}

it.each([status, `${base}/session/me`, `${base}/mailboxes/box/sync-health`])(
  "bounds the entire startup, cancels %s and opens a fresh mailbox on retry",
  async (path) => {
    await import("./runtime");
    const pending = deferred<Response>();
    const serve = request.getMockImplementation()!;
    let signal: AbortSignal | null | undefined;
    request.mockImplementation((url, init) => {
      if (String(url) !== path || signal) return serve(url, init);
      signal = init?.signal;
      return pending.promise;
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await show(mail);
    await act(async () => vi.advanceTimersByTimeAsync(7999));
    expect(signal?.aborted).toBe(false);
    expect(host.textContent).toContain("正在加载邮件");
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(signal?.aborted).toBe(true);
    expect(host.textContent).toContain("邮件加载超时或暂时无响应");
    vi.useRealTimers();
    await retryMail();
    await act(async () => pending.resolve(Response.json({}, { status: 503 })));
    expect(host.textContent).toContain("收件箱");
  },
);

it.each([status, `${base}/health/control-plane`])(
  "recovers from a failed startup read at %s",
  async (path) => {
    const serve = request.getMockImplementation()!;
    request.mockImplementation((url, init) =>
      String(url) === path
        ? Promise.resolve(new Response(null, { status: 502 }))
        : serve(url, init),
    );
    await show(mail);
    await ready("邮件加载超时或暂时无响应");
    request.mockImplementation(serve);
    await retryMail();
  },
);

it("never falls back to a private mailbox for a shared space without the status route", async () => {
  request.mockResolvedValueOnce(new Response(null, { status: 404 }));
  await show(
    <MailSlot uid="u" spaceId="shared">
      {null}
    </MailSlot>,
  );
  await ready("邮件加载超时或暂时无响应");
  expect(proxyCalls()).toHaveLength(0);
});

it("recovers from an unresolved space without ever sending an unscoped probe", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await show(<MailSlot uid="u">旧邮箱</MailSlot>);
  await act(async () => vi.advanceTimersByTimeAsync(8_000));
  expect(host.textContent).toContain("邮件加载超时或暂时无响应");
  expect(request).not.toHaveBeenCalled();
  vi.useRealTimers();
  await show(mail);
  await ready("收件箱");
});

it("leaves a denied mailbox closed and preserves its permission notice", async () => {
  const serve = request.getMockImplementation()!;
  request.mockImplementation((url, init) =>
    String(url).endsWith("/session/me")
      ? Promise.resolve(Response.json({}, { status: 403 }))
      : serve(url, init),
  );
  await show(mail);
  await ready("暂无访问权限");
  expect(host.textContent).not.toMatch(/旧邮箱|收件箱|加载超时/);
});

it("does not mount an adapter when the probe reports unconfigured", async () => {
  configured = false;
  await show(mail);
  await ready("企业邮箱尚未配置");
  expect(host.querySelector(".torchlink-mount-root")).toBeNull();
  expect(proxyCalls()).toHaveLength(0);
});
it.each([false, true])(
  "gates the project card and mailbox independently (edit=%s)",
  async (edit) => {
    const projectProfile = { skills: [], workflows: [], routines: 0, bound: false };
    const current = {
      id: bot.internalId,
      name: bot.name,
      description: "项目简介",
      spaceId: "home",
      color: "gray",
    };
    await show(
      <RoleWorkbenchPanel
        initial="card"
        bots={[current as Bot]}
        onSelectBot={() => {}}
        positionKind="project"
        projectProfile={projectProfile}
        instance={{
          ...current,
          space: "home",
          kind: "project",
          team: null,
          roles: ["ROLE-002"],
          edit,
          main: false,
          pending: false,
          positionRevision: 0,
          subject: null,
          projectProfile,
        }}
        canEditPassport={false}
      />,
    );
    if (edit) await ready("企业邮箱与电子名片 ·");
    expect(!!host.querySelector("textarea")).toBe(edit);
    expect(!!host.querySelector('[aria-label="修改 Bot 名称"]')).toBe(edit);
    expect(host.querySelector('[data-testid="passport-edit-card-btn"]')).toBeNull();
  },
);
it("never treats a project profile alone as permission to edit", async () => {
  const current = { id: bot.internalId, name: bot.name, spaceId: "home", color: "gray" } as Bot;
  await show(
    <RoleWorkbenchPanel
      initial="card"
      bots={[current]}
      onSelectBot={() => {}}
      projectProfile={{ skills: [], workflows: [], routines: 0, bound: false }}
    />,
  );
  expect(host.querySelector("textarea")).toBeNull();
  expect(host.querySelector('[aria-label="修改 Bot 名称"]')).toBeNull();
});
function panel(canEdit: boolean) {
  const current = {
    name: bot.name,
    id: bot.internalId,
    spaceId: "home",
    description: "原名片",
  } as Bot;
  return (
    <RoleWorkbenchPanel
      initial="card"
      bots={[current]}
      botId={current.id}
      canEditPassport={canEdit}
      onSelectBot={() => {}}
    />
  );
}
it.each([true, false])(
  "keeps slot 7 of 8 and passes edit permission %s to the real passport",
  async (canEdit) => {
    await show(panel(canEdit));
    await ready("企业邮箱与电子名片 ·");
    const tabs = host.querySelectorAll('nav[aria-label="岗位工作台导航"] button');
    expect(tabs).toHaveLength(8);
    expect(tabs[6]?.textContent).toBe("对外邮箱与简介");
    expect(tabs[6]?.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector("textarea")?.value).toBe("原名片");
    expect(!!host.querySelector('[data-testid="passport-edit-card-btn"]')).toBe(canEdit);
  },
);
it("leaves the original collaboration card available offline", async () => {
  configured = false;
  await show(panel(true));
  await ready("对外邮箱与名片尚未配置");
  expect(host.querySelector("textarea")?.value).toBe("原名片");
  expect(proxyCalls()).toHaveLength(0);
});
const calendar = (
  <CalendarSection
    uid="u"
    spaceId="home"
    workSpaces={["home"]}
    onUnauthorized={() => {}}
    account={{ id: "", state: "revoked", displayName: "", providerLabel: "" }}
    contentAvailable={false}
    preview={false}
    heading="日程"
  />
);
it("uses a successful external layer as the calendar status and drops it after revocation", async () => {
  const serve = request.getMockImplementation()!;
  request.mockImplementation(async (url, init) => {
    if (String(url).endsWith("/workspaces"))
      return Response.json({ uid: "u", spaces: [{ kind: "private", id: "home" }] });
    if (String(url).includes("/connected/accounts"))
      return Response.json({
        uid: "u",
        spaceId: "home",
        section: "calendar",
        accounts: [
          { id: "cal", displayName: "工作日历", providerLabel: "个人", state: "connected" },
        ],
        content: { available: false, reason: "no_safe_read_channel" },
      });
    return serve(url, init);
  });
  await show(<ConnectedPage uid="u" section="calendar" />);
  await ready("外部技术交流");
  expect(host.textContent).toContain("外部日程只读");
  expect(host.textContent).not.toMatch(/暂时无法读取日程|未连接日历|尚未开放内容读取/);
  configured = false;
  await act(async () => {
    await root.queryClient.invalidateQueries({
      queryKey: ["torchling", "u", "torchlink", "home", "status"],
    });
    await flush();
  });
  await ready("暂时无法读取日程");
  expect(host.textContent).not.toMatch(/外部技术交流|外部日程只读/);
  await vi.waitFor(() =>
    expect(
      root.queryClient.getQueriesData({
        queryKey: ["torchling", "u", "torchlink", "home", "week"],
      }),
    ).toHaveLength(0),
  );
});

it("overlays only read-only entries, preserves unknown and revoked availability, and toggles independently", async () => {
  await show(calendar);
  await ready("外部忙闲未知");
  const rows = host.querySelectorAll("[data-torchlink-readonly]");
  expect(rows).toHaveLength(3);
  expect(host.textContent).toContain("外部技术交流");
  expect(host.textContent).not.toMatch(/空闲|可约/);
  for (const entry of rows) expect(entry.matches('button,[draggable="true"]')).toBe(false);
  expect(host.querySelectorAll('[aria-label="工作图层"] [role="checkbox"]')).toHaveLength(5);
  await act(async () => host.querySelector<HTMLElement>('[aria-label="外部会议与忙闲"]')!.click());
  expect(host.querySelectorAll("[data-torchlink-readonly]")).toHaveLength(0);
  expect(host.textContent).toContain("团队任务");
});
it.each(["团队任务", "设备验收", "年度目标"])(
  "retains Wave 5 drag rescheduling for %s",
  async (label) => {
    await act(async () => {
      await import("../connected/wave5/ReschedulePreviewDialog");
    });
    await show(calendar);
    await ready("外部技术交流");
    await ready(label);
    const from = host.querySelector<HTMLElement>(
      `button[draggable="true"][aria-label*="${label}"]`,
    )!;
    const target = [...host.querySelectorAll('[aria-label="月视图"] button')].find(
      (e) => e.textContent === "18",
    )!.parentElement!;
    await act(async () => {
      from.dispatchEvent(
        Object.assign(new Event("dragstart", { bubbles: true }), {
          dataTransfer: { setData: vi.fn() },
        }),
      );
      target.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
    });
    const title = label === "年度目标" ? "确认调整目标期限" : "确认改期";
    await vi.waitFor(async () => {
      await act(flush);
      expect(document.body.textContent).toContain(title);
    });
    const preview = request.mock.calls.find(([url]) =>
      String(url).endsWith("/reschedules/preview"),
    );
    expect(String(preview?.[1]?.body)).toContain("2026-12-18");
    await act(async () => {
      [...document.querySelectorAll("button")]
        .find((button) => button.textContent === title)!
        .click();
    });
    await vi.waitFor(async () => {
      await act(flush);
      expect(request.mock.calls.some(([url]) => String(url).endsWith("/reschedules/confirm"))).toBe(
        true,
      );
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(proxyCalls().every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  },
);
it.each([false, true])(
  "leaves the work calendar available with configuration %s and no external data",
  async (connected) => {
    configured = connected;
    if (connected)
      request.mockImplementation(async (input) =>
        String(input).startsWith(`${base}/`)
          ? Response.json({}, { status: 502 })
          : Response.json(response(new URL(String(input), "https://local.invalid"))),
      );
    await show(calendar);
    await ready("团队任务");
    if (connected) await vi.waitFor(() => expect(proxyCalls().length).toBeGreaterThan(0));
    else expect(proxyCalls()).toHaveLength(0);
    expect(host.querySelector("[data-torchlink-readonly]")).toBeNull();
    expect(host.querySelector('[role="alert"]')).toBeNull();
  },
);

it.each([401, 403, 502])(
  "keeps upstream mail diagnostics out of the UI (%i) and recovers",
  async (code) => {
    const serve = request.getMockImplementation()!;
    request.mockImplementation(async (input, init) =>
      String(input).endsWith("/session/me")
        ? Response.json({ message: "SSO Ed25519 signature 断言 failed" }, { status: code })
        : serve(input, init),
    );
    await show(mail);
    await ready(
      code === 403
        ? "暂无访问权限"
        : code === 401
          ? "企业邮箱暂未完成授权连接"
          : "邮件加载超时或暂时无响应",
    );
    expect(host.textContent).not.toMatch(
      /SSO|Ed25519|断言|signature|failed|登录状态|重新登录|401|403/,
    );
    request.mockImplementation(serve);
    await retryMail();
  },
);
it.each([401, 403])(
  "stops after a single denied week probe (%i) until explicit retry",
  async (code) => {
    const serve = request.getMockImplementation()!;
    request.mockImplementation(async (input, init) =>
      String(input).includes("/calendar/week")
        ? Response.json({ message: "denied" }, { status: code })
        : serve(input, init),
    );
    await show(calendar);
    await ready("重试外部日历");
    await ready("团队任务");
    expect(proxyCalls()).toHaveLength(1);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).not.toMatch(/denied|授权失败|外部技术交流/);
    await act(async () =>
      root.queryClient.invalidateQueries({ queryKey: ["torchling", "u", "torchlink", "home"] }),
    );
    expect(proxyCalls()).toHaveLength(1);
    request.mockImplementation(serve);
    await act(async () =>
      [...host.querySelectorAll("button")].find((b) => b.textContent === "重试外部日历")!.click(),
    );
    await ready("外部技术交流");
    expect(proxyCalls()).toHaveLength(13);
  },
);
it("also stops when the first availability request is refused", async () => {
  const serve = request.getMockImplementation()!;
  request.mockImplementation(async (input, init) =>
    String(input).includes("/calendar/external-preview")
      ? Response.json({}, { status: 403 })
      : serve(input, init),
  );
  await show(calendar);
  await ready("重试外部日历");
  expect(proxyCalls()).toHaveLength(2);
  expect(host.querySelector("[data-torchlink-readonly]")).toBeNull();
});
it.each([true, false])(
  "opens the native event editor without writes, connected=%s",
  async (connected) => {
    configured = connected;
    await show(calendar);
    await ready(connected ? "外部技术交流" : "团队任务");
    await act(async () =>
      [...host.querySelectorAll("button")].find((b) => b.textContent === "新建日程")!.click(),
    );
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("新建日程");
    expect(dialog.querySelector("input")).toBeTruthy();
    expect(dialog.textContent).toContain("创建日程");
    expect(dialog.textContent).toContain("已开启：开始前 15 分钟站内提醒");
    expect(request.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(
      true,
    );
    expect(proxyCalls().every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  },
);

it("keeps the same editor and subject after recoverable auto-save and manual draft errors", async () => {
  const serve = request.getMockImplementation()!;
  let saves = 0;
  request.mockImplementation(async (input, init) => {
    if (String(input).endsWith("/mail/drafts") && init?.method === "POST") {
      saves++;
      return Response.json({ message: "private backend diagnostic" }, { status: 503 });
    }
    return serve(input, init);
  });
  await show(mail);
  await ready("收件箱");
  const mount = host.querySelector(".torchlink-mount-root");
  const click = async (label: string) =>
    act(async () => {
      const button = [...document.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === label,
      );
      expect(button).toBeDefined();
      button!.click();
    });
  await click("写邮件");
  const subject = document.querySelector<HTMLInputElement>('input[placeholder="请输入邮件主题"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      subject,
      "未发出的主题",
    );
    subject.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    await vi.waitFor(() => expect(saves).toBe(1), { timeout: 3500 });
  });
  await click("存草稿");
  await act(flush);
  expect(saves).toBe(2);
  expect(host.querySelector(".torchlink-mount-root")).toBe(mount);
  expect(subject.isConnected).toBe(true);
  expect(subject.value).toBe("未发出的主题");
  expect(document.body.textContent).not.toMatch(/暂无访问权限|private backend diagnostic/);
});

it("destroys the mailbox immediately on a later health refusal", async () => {
  const { HttpDataAdapter } = await import("../../../vendor/torchlink-mount");
  const me = vi.spyOn(HttpDataAdapter.prototype, "getSessionMe");
  try {
    await show(mail);
    await ready("收件箱");
    const adapter = me.mock.contexts[0];
    if (!(adapter instanceof HttpDataAdapter)) throw Error("未挂载邮箱");
    const mount = host.querySelector(".torchlink-mount-root");
    request.mockImplementation(async () => Response.json({}, { status: 403 }));
    await act(async () => {
      await expect(adapter.getControlPlaneHealth()).rejects.toThrow();
    });
    expect(mount).not.toBeNull();
    expect(host.querySelector(".torchlink-mount-root")).toBeNull();
    await act(async () => {
      await expect(adapter.getSessionMe()).rejects.toThrow();
    });
    await ready("暂无访问权限");
    expect(host.querySelector(".torchlink-mount-root")).toBeNull();
  } finally {
    me.mockRestore();
  }
});

it("previews by locator only and invalidates the mailbox on a refused segment without a save action", async () => {
  const signal = new AbortController().signal;
  const invalidate = vi.fn();
  const version = "f".repeat(64);
  const get = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        ext: "zip",
        size: 10,
        mime: "application/zip",
        label: "a.zip",
        version,
        revision: "v1",
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  vi.stubGlobal("fetch", get);
  const preview = await openMailPreview({
    request: {
      v: 1,
      type: "mail.saveAttachment",
      requestId: "r",
      nonce: "n",
      issuedAt: new Date().toISOString(),
      threadId: "t",
      messageId: "m",
      revision: "v1",
      payload: { attachmentId: "a", name: "untrusted", body: "private" },
    },
    space: "demo",
    signal,
    invalidate,
  });
  await expect(preview.src.read(1, 4, signal)).rejects.toThrow();
  expect(invalidate).toHaveBeenCalledOnce();
  expect(get.mock.calls.map(([url]) => url)).toEqual([
    "/api/v1/torchling/torchlink/attachment-preview?threadId=t&messageId=m&attachmentId=a",
    "/api/v1/torchling/torchlink/attachment-preview/content?threadId=t&messageId=m&attachmentId=a",
  ]);
  expect(get.mock.calls[1]?.[1]?.headers).toEqual({
    "x-rakazo-space-id": "demo",
    range: "bytes=1-4",
    "if-match": `"${version}"`,
  });
  for (const [, options] of get.mock.calls) {
    expect(options?.body).toBeUndefined();
    expect(options?.method ?? "GET").toBe("GET");
  }
});

it("lists host main and deputy bots when internal-forwarding mail", async () => {
  const thread = {
    id: "t1",
    folder: "inbox",
    unread: false,
    pending: false,
    starred: false,
    labels: [],
    fromName: "供应商",
    fromEmail: "vendor@example.invalid",
    participants: ["me@example.invalid"],
    timeLabel: "09:00",
    subject: "报价",
    snippet: "请核对",
    verificationLevel: "E2",
    verifyLabel: "外部",
    botHandling: false,
    botQueuedAutoReplies: 0,
    humanTakenOver: true,
    noticeType: "none",
    noticeText: "",
    messages: [
      {
        id: "m1",
        outgoing: false,
        senderDisplay: "供应商",
        senderEmail: "vendor@example.invalid",
        timeLabel: "09:00",
        sentAtIso: "2026-12-15T01:00:00Z",
        bodyText: "请核对报价",
        attachments: [],
      },
    ],
    securityDetails: {
      atSendTime: "now",
      currentStatus: "ok",
      coverageGap: "",
      inboundDomainCheck: {
        level: "E2",
        spf: "pass",
        dkim: "pass",
        dmarc: "pass",
        summary: "ok",
      },
    },
  };
  const serve = request.getMockImplementation()!;
  request.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/v1/torchling/workbench")
      return Response.json({
        uid: "u",
        personal: [
          { botId: "main-bot", name: "主 Bot", spaceId: "home", label: "私人主 Bot" },
          { botId: "deputy-bot", name: "副 Bot", spaceId: "home", label: "副 Bot" },
        ],
        organizations: [],
        supervision: [],
      });
    if (url.startsWith(`${base}/mail/threads/t1`)) return Response.json(thread);
    if (url.startsWith(`${base}/mail/threads`)) return Response.json([thread]);
    if (url === `${base}/bots`) return Response.json([]);
    if (url.startsWith(`${base}/mail/drafts`)) return Response.json([]);
    return serve(input, init);
  });
  await show(mail);
  await ready("报价");
  await act(async () =>
    [...host.querySelectorAll("button, [role='button'], div")]
      .find((node) => node.textContent?.includes("报价"))
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true })),
  );
  await ready("内部转发给 Bot");
  const forward = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "内部转发给 Bot",
  )!;
  expect(forward.disabled).toBe(false);
  await act(async () => forward.click());
  await vi.waitFor(() => {
    expect(document.body.textContent).toContain("内部转发给本企业 Bot");
    expect(document.body.textContent).toContain("主 Bot");
    expect(document.body.textContent).toContain("副 Bot");
  });
  expect(document.body.textContent).not.toContain("Fwd:");
  const confirm = [...document.body.querySelectorAll("button")].find(
    (button) => button.textContent === "确认内部转发",
  )!;
  expect(confirm.disabled).toBe(true);
  const deputy = [...document.body.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("副 Bot"),
  )!;
  await act(async () => deputy.click());
  expect(deputy.getAttribute("aria-selected")).toBe("true");
  expect(confirm.disabled).toBe(false);
});

it("lets pickMail list inbox threads that omit message bodies", async () => {
  const thread = {
    id: "t-inbox",
    folder: "inbox",
    unread: false,
    pending: false,
    starred: false,
    labels: [],
    fromName: "供应商",
    fromEmail: "vendor@example.invalid",
    participants: ["me@example.invalid"],
    timeLabel: "09:00",
    subject: "报价确认",
    snippet: "请核对报价单",
    verificationLevel: "E2",
    verifyLabel: "外部",
    botHandling: false,
    botQueuedAutoReplies: 0,
    humanTakenOver: true,
    noticeType: "none",
    noticeText: "",
    messages: [],
    securityDetails: {
      atSendTime: "now",
      currentStatus: "ok",
      coverageGap: "",
      inboundDomainCheck: {
        level: "E2",
        spf: "pass",
        dkim: "pass",
        dmarc: "pass",
        summary: "ok",
      },
    },
  };
  const serve = request.getMockImplementation()!;
  request.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.startsWith(`${base}/mail/threads/t-inbox`))
      return Response.json({
        ...thread,
        messages: [
          {
            id: "m-inbox",
            outgoing: false,
            senderDisplay: "供应商",
            senderEmail: "vendor@example.invalid",
            timeLabel: "09:00",
            sentAtIso: "2026-12-15T01:00:00Z",
            bodyText: "请核对报价单",
            attachments: [],
          },
        ],
      });
    if (url.startsWith(`${base}/mail/threads`)) return Response.json([thread]);
    return serve(input, init);
  });
  const handle: { current: TorchlingMountHandle | null } = { current: null };
  const action = vi.fn(async (req: { requestId: string }) => ({
    v: 1 as const,
    type: "host.action.result" as const,
    requestId: req.requestId,
    status: "created" as const,
    resourceRef: "11111111-1111-4111-8111-111111111111",
  }));
  await show(
    <MailSlot
      uid="u"
      spaceId="home"
      bridge={{
        handle,
        visible: true,
        invalidate: () => {},
        capabilities,
        action,
      }}
    >
      旧邮箱
    </MailSlot>,
  );
  await ready("收件箱");
  await vi.waitFor(() => expect(handle.current).toBeTruthy());
  let picked: Promise<unknown> | undefined;
  await act(async () => {
    picked = handle.current!.pickMail({ requestId: "pick-1", title: "选择引用邮件" });
  });
  await vi.waitFor(() => {
    expect(document.body.querySelector('[data-testid="torchling-pick-mail-dialog"]')).toBeTruthy();
    expect(document.body.textContent).toContain("报价确认");
    expect(document.body.textContent).toContain("供应商");
    expect(document.body.textContent).toContain("请核对报价单");
    expect(document.body.textContent).toContain("写邮件草稿");
  });
  const option = document.body.querySelector<HTMLButtonElement>(
    '[data-testid="pick-mail-option-t-inbox-t-inbox:ref"]',
  )!;
  await act(async () => option.click());
  await picked;
  expect(action).toHaveBeenCalled();
});

it("shows a Chinese message when no authorized bot can receive an internal forward", async () => {
  const thread = {
    id: "t1",
    folder: "inbox",
    unread: false,
    pending: false,
    starred: false,
    labels: [],
    fromName: "供应商",
    fromEmail: "vendor@example.invalid",
    participants: ["me@example.invalid"],
    timeLabel: "09:00",
    subject: "报价",
    snippet: "请核对",
    verificationLevel: "E2",
    verifyLabel: "外部",
    botHandling: false,
    botQueuedAutoReplies: 0,
    humanTakenOver: true,
    noticeType: "none",
    noticeText: "",
    messages: [
      {
        id: "m1",
        outgoing: false,
        senderDisplay: "供应商",
        senderEmail: "vendor@example.invalid",
        timeLabel: "09:00",
        sentAtIso: "2026-12-15T01:00:00Z",
        bodyText: "请核对报价",
        attachments: [],
      },
    ],
    securityDetails: {
      atSendTime: "now",
      currentStatus: "ok",
      coverageGap: "",
      inboundDomainCheck: {
        level: "E2",
        spf: "pass",
        dkim: "pass",
        dmarc: "pass",
        summary: "ok",
      },
    },
  };
  const serve = request.getMockImplementation()!;
  request.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/v1/torchling/workbench")
      return Response.json({ uid: "u", personal: [], organizations: [], supervision: [] });
    if (url.startsWith(`${base}/mail/threads/t1`)) return Response.json(thread);
    if (url.startsWith(`${base}/mail/threads`)) return Response.json([thread]);
    if (url === `${base}/bots`) return Response.json([]);
    if (url.startsWith(`${base}/mail/drafts`)) return Response.json([]);
    return serve(input, init);
  });
  await show(mail);
  await ready("报价");
  await act(async () =>
    [...host.querySelectorAll("button, [role='button'], div")]
      .find((node) => node.textContent?.includes("报价"))
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true })),
  );
  await ready("当前没有可内部转发的授权 Bot");
  const forward = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "内部转发给 Bot",
  )!;
  expect(forward.disabled).toBe(true);
  expect(document.body.textContent).not.toContain("Fwd:");
});

it("PECR-LOG-001 completes internal forward to a deputy bot with 200 and keeps Mail healthy on 403 denial", async () => {
  const thread = {
    id: "t1",
    folder: "inbox",
    unread: false,
    pending: false,
    starred: false,
    labels: [],
    fromName: "供应商",
    fromEmail: "vendor@example.invalid",
    participants: ["me@example.invalid"],
    timeLabel: "09:00",
    subject: "报价",
    snippet: "请核对",
    verificationLevel: "E2",
    verifyLabel: "外部",
    botHandling: false,
    botQueuedAutoReplies: 0,
    humanTakenOver: true,
    noticeType: "none",
    noticeText: "",
    messages: [
      {
        id: "m1",
        outgoing: false,
        senderDisplay: "供应商",
        senderEmail: "vendor@example.invalid",
        timeLabel: "09:00",
        sentAtIso: "2026-12-15T01:00:00Z",
        bodyText: "请核对报价",
        attachments: [],
      },
    ],
    securityDetails: {
      atSendTime: "now",
      currentStatus: "ok",
      coverageGap: "",
      inboundDomainCheck: {
        level: "E2",
        spf: "pass",
        dkim: "pass",
        dmarc: "pass",
        summary: "ok",
      },
    },
  };
  let denyForward = false;
  const serve = request.getMockImplementation()!;
  request.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/v1/torchling/workbench")
      return Response.json({
        uid: "u",
        personal: [{ botId: "deputy-bot", name: "副 Bot", spaceId: "home", label: "副 Bot" }],
        organizations: [],
        supervision: [],
      });
    if (url === `${base}/mail/actions/internal-forward`) {
      if (denyForward)
        return Response.json({ error: "BOT_INTERNAL_FORWARD_FORBIDDEN" }, { status: 403 });
      return Response.json({
        thread: {
          ...thread,
          botHandling: true,
          botId: "deputy-bot",
          botName: "副 Bot",
          internalForwardMeta: {
            isInternalOnly: true,
            sourceThreadId: "t1",
            targetBotId: "deputy-bot",
            targetBotName: "副 Bot",
            targetBotMailbox: "deputy-bot@torchling.local",
            hopCount: 1,
            maxHops: 3,
            visitedBotIds: ["deputy-bot"],
            externalRecipientsStripped: true,
          },
        },
        hopCount: 1,
        maxHops: 3,
        visitedBotIds: ["deputy-bot"],
        externalRecipientsIsolated: true,
        message:
          "已内部转发给「副 Bot」，已写入该 Bot 内部会话（无需对外邮件域名，外部收件人已隔离）。",
      });
    }
    if (url.startsWith(`${base}/mail/threads/t1`)) return Response.json(thread);
    if (url.startsWith(`${base}/mail/threads`)) return Response.json([thread]);
    if (url === `${base}/bots`) return Response.json([]);
    if (url.startsWith(`${base}/mail/drafts`)) return Response.json([]);
    return serve(input, init);
  });

  await show(mail);
  await ready("报价");
  await act(async () =>
    [...host.querySelectorAll("button, [role='button'], div")]
      .find((node) => node.textContent?.includes("报价"))
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true })),
  );
  await ready("内部转发给 Bot");
  const forward = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "内部转发给 Bot",
  )!;
  await act(async () => forward.click());
  await vi.waitFor(() => expect(document.body.textContent).toContain("副 Bot"));
  const deputy = [...document.body.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("副 Bot"),
  )!;
  await act(async () => deputy.click());
  const confirm = [...document.body.querySelectorAll("button")].find(
    (button) => button.textContent === "确认内部转发",
  )!;
  await act(async () => confirm.click());

  await vi.waitFor(() => {
    const handoff = host.querySelector('[data-testid="internal-forward-handoff"]');
    expect(handoff?.textContent).toContain("已内部转发给「副 Bot」");
    expect(handoff?.textContent).toContain("前往与 副 Bot 对话");
  });

  // Negative check: a 403 on internal-forward displays Chinese denial without bricking Mail view.
  denyForward = true;
  await act(async () => forward.click());
  await vi.waitFor(() =>
    expect(
      document.body.querySelector('[data-testid="internal-forward-bot-deputy-bot"]'),
    ).toBeTruthy(),
  );
  await act(async () =>
    document.body
      .querySelector<HTMLButtonElement>('[data-testid="internal-forward-bot-deputy-bot"]')!
      .click(),
  );
  const confirmDenied = [...document.body.querySelectorAll("button")].find(
    (button) => button.textContent === "确认内部转发",
  )!;
  await act(async () => confirmDenied.click());
  await vi.waitFor(() => {
    expect(document.body.textContent).toContain("无权向该 Bot 内部转发");
  });
  expect(host.textContent).not.toContain("无权访问企业邮箱");
});
