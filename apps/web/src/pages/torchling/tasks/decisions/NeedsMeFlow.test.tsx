// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act } from "react";
import { BrowserRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../../lib/query/query";
import { createQueryRoot } from "../../../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../../../lib/query/space-rpc";
import { announce } from "../../../../stage-a/live/transport";
import { WorkMessageCards } from "../../../shell/chat/message-cards";
import { TasksPage } from "../TasksPage";
import type { WorkCardRef } from "../types";
import { DecisionInlineReceipt } from "./DecisionInlineReceipt";
import { answerWorkDecision, listWorkDecisions } from "./decisions-api";
import { NeedsMeInbox } from "./NeedsMeInbox";
import type { ExternalWriteback, WorkDecisionRecord } from "./types";
import { toConversationTarget } from "./types";
import { WorkDecisionDrawer } from "./WorkDecisionDrawer";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const source = {
  hostKind: "workbench",
  threadId: "thread-a",
  messageId: "m0",
  botId: "bot-a",
  assignmentId: null,
  groupId: null,
} as const;
const decision: WorkDecisionRecord = {
  decisionId: "d1",
  orgId: "org",
  spaceId: "project",
  spaceName: "投标组",
  workItemId: "w1",
  taskNo: "T-042",
  workTitle: "核对技术响应",
  workflowRunId: null,
  workflowNodeId: null,
  source,
  requesterBot: { id: "bot-a", name: "投标助手", color: "#f59e0b", avatarSet: "organic" },
  targetUser: { id: "me", name: "负责人" },
  question: "采用哪个报价口径？",
  context: "正文与附件要求不同。",
  options: [
    { label: "按正文", summary: "交付快，成本高" },
    { label: "先澄清", summary: "推迟一天，降低风险" },
    { label: "分项报价", summary: "保留选择，需附说明" },
  ],
  recommendedIndex: 1,
  status: "open",
  selectedOptionIndex: null,
  customReply: null,
  answeredBy: null,
  answeredAt: null,
  version: 3,
  canAnswer: true,
  createdAt: "2026-12-19T03:00:00Z",
  updatedAt: "2026-12-19T03:00:00Z",
};
const answered: WorkDecisionRecord = {
  ...decision,
  status: "answered",
  selectedOptionIndex: 0,
  answeredAt: "2026-12-19T04:00:00Z",
  answeredBy: "me",
  version: 4,
  canAnswer: false,
};
const card: WorkCardRef = {
  ...toConversationTarget(decision),
  spaceId: decision.spaceId,
  workId: "w1",
};
const request = vi.fn<typeof fetch>();
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

function list(items: WorkDecisionRecord[], nextCursor: string | null = null) {
  return Response.json({ ok: true, items, nextCursor });
}
function overview(count: number) {
  return Response.json({
    ok: true,
    visibleSpaces: [{ id: "project", name: "投标组" }],
    groups: [],
    counts: {
      total: 1,
      open: 1,
      returned: 0,
      pending_review: 0,
      approved: 0,
      mineDeduplicated: 1,
      myOpenDecisions: count,
    },
    items: [
      {
        workId: "w1",
        spaceId: "project",
        spaceName: "投标组",
        title: decision.workTitle,
        taskNo: "T-042",
        businessState: "open",
        executionState: count ? "needs_human" : "running",
        leadBot: decision.requesterBot,
        allowedActions: ["view"],
        openDecisionCount: count,
      },
    ],
  });
}
async function mount(node: ReactNode, path = "/w/tasks") {
  window.history.replaceState({}, "", path);
  await act(async () =>
    root.render(
      <QueryUserProvider value="me">
        <SpaceRpcProvider spaceId="project">
          <BrowserRouter>{node}</BrowserRouter>
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
}
function button(text: string) {
  const found = [...document.querySelectorAll("button")].find((node) => node.textContent === text);
  if (!found) throw Error(`Missing ${text}`);
  return found;
}
async function click(element: HTMLElement) {
  await act(async () => element.click());
}
function typeReply(text: string) {
  const input = document.querySelector("textarea")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function eventually(check: () => void) {
  await act(async () => {
    await vi.waitFor(check, { timeout: 3000, interval: 20 });
  });
}
function desk(count = 1) {
  return (
    <>
      <section
        data-testid="space-tasks"
        data-work-uid="me"
        data-work-space="project"
        data-work-thread="thread-a"
        data-work-bot="bot-a"
        data-work-assignment=""
      />
      <div data-testid="shell-root" data-target="bot-a">
        <div role="log">
          {Array.from({ length: count }, (_, i) => `m${i}`).map((id) => (
            <div key={id} data-message-id={id}>
              消息
            </div>
          ))}
        </div>
        <div data-testid="composer-bar">
          <textarea defaultValue="保留草稿" />
        </div>
      </div>
    </>
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("CSS", { ...window.CSS, escape: (id: string) => id });
  vi.stubGlobal("fetch", request.mockReset());
  host = document.createElement("div");
  document.body.append(host);
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});

it("leaves no node or gap when the inbox is empty, even under mine=1", async () => {
  await mount(<NeedsMeInbox items={[]} onOpen={vi.fn()} />);
  expect(host.childNodes).toHaveLength(0);
  request.mockImplementation(async (url) =>
    String(url).includes("work-overview") ? overview(0) : list([]),
  );
  await mount(<TasksPage />, "/w/tasks?mine=1");
  expect(host.textContent).toContain(decision.workTitle);
  expect(host.textContent).not.toContain("需我决策");
  expect(host.querySelector('[aria-label="需要我决策"]')).toBeNull();
});

it("opens the entire row, switches cards without saving and submits once against the decision space", async () => {
  const pending = deferred<Response>();
  let done = false;
  request.mockImplementation(async (url, init) => {
    if (init?.method === "POST") return pending.promise;
    if (String(url).includes("work-overview")) return overview(done ? 0 : 1);
    return list(done ? [] : [decision]);
  });
  await mount(<TasksPage />);
  await eventually(() => expect(host.querySelector('[aria-label="需要我决策"]')).not.toBeNull());
  expect(host.textContent).toContain("需我决策 1");
  expect(host.textContent).toContain("等待人工决策");
  const inbox = host.querySelector('[aria-label="需要我决策"]')!;
  expect(inbox.querySelectorAll("button")).toHaveLength(1);
  expect(inbox.textContent).not.toContain("去拍板");
  await click(inbox.querySelector("button")!);
  const options = document.querySelectorAll<HTMLElement>('[role="radio"]');
  expect(options).toHaveLength(3);
  expect(options[1]?.getAttribute("aria-checked")).toBe("true");
  expect(button("采纳方案 2 并续推")).toBeTruthy();
  await click(options[0]!.closest("label")!);
  expect(options[0]?.getAttribute("aria-checked")).toBe("true");
  typeReply("  附上依据  ");
  const writes = () => request.mock.calls.filter(([, init]) => init?.method === "POST");
  expect(writes()).toHaveLength(0);
  const confirm = button("采纳方案 1 并续推");
  act(() => {
    confirm.click();
    confirm.click();
  });
  expect(confirm.disabled).toBe(true);
  expect(writes()).toHaveLength(1);
  const [url, init] = writes()[0]!;
  expect(url).toBe("/api/v1/torchling/work-decisions/d1/answer");
  const headers = new Headers(init?.headers);
  expect(headers.get("x-rakazo-space-id")).toBe("project");
  expect(headers.get("Idempotency-Key")).toMatch(/^[a-f\d-]{36}$/);
  expect(headers.get("content-type")).toBe("application/json");
  expect(JSON.parse(String(init?.body))).toEqual({
    expectedVersion: 3,
    selectedOptionIndex: 0,
    customReply: "附上依据",
  });
  done = true;
  await act(async () => pending.resolve(Response.json({ ok: true, decision: answered })));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.textContent).not.toContain("需我决策");
});

it("refuses missing space and read-only records before fetch", async () => {
  for (const input of [
    { ...decision, spaceId: "" },
    { ...decision, canAnswer: false },
  ]) {
    await expect(
      answerWorkDecision(input, { expectedVersion: 3, selectedOptionIndex: 1, customReply: null }),
    ).rejects.toMatchObject({ status: 403 });
  }
  expect(request).not.toHaveBeenCalled();
});

it("allows a custom-only answer and keeps the same idempotency key on an ambiguous network retry", async () => {
  const close = vi.fn();
  request
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(Response.json({ ok: true, replayed: true, decision: answered }));
  await mount(<WorkDecisionDrawer decision={decision} close={close} />);
  await click(button("清除选择"));
  expect(button("按补充说明拍板并续推").disabled).toBe(true);
  expect(document.querySelector("textarea")?.maxLength).toBe(1200);
  typeReply("先电话确认");
  await click(button("按补充说明拍板并续推"));
  expect(close).not.toHaveBeenCalled();
  await click(button("按补充说明拍板并续推"));
  expect(close).toHaveBeenCalledOnce();
  const [first, second] = request.mock.calls.map(([, init]) =>
    new Headers(init?.headers).get("Idempotency-Key"),
  );
  expect(first).toBe(second);
  expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toEqual({
    expectedVersion: 3,
    selectedOptionIndex: null,
    customReply: "先电话确认",
  });
});

it("reloads after 409 and waits for a fresh confirmation from the task badge", async () => {
  let version = 3;
  request.mockImplementation(async (url, init) => {
    if (init?.method === "POST") {
      if (version === 3) {
        version++;
        return Response.json(
          { code: "VERSION_CONFLICT", currentVersion: version },
          { status: 409 },
        );
      }
      return Response.json({ ok: true, decision: answered });
    }
    return String(url).includes("work-overview") ? overview(1) : list([{ ...decision, version }]);
  });
  await mount(<TasksPage />);
  await eventually(() => expect(host.querySelector('[aria-label="需要我决策"]')).not.toBeNull());
  await click(button("待决策 1"));
  await click(button("采纳方案 2 并续推"));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  const writes = () => request.mock.calls.filter(([, init]) => init?.method === "POST");
  expect(writes()).toHaveLength(1);
  await click(button("待决策 1"));
  await click(button("采纳方案 2 并续推"));
  expect(writes().map(([, init]) => JSON.parse(String(init?.body)).expectedVersion)).toEqual([
    3, 4,
  ]);
});

it("shows a scoped detail entry and a collapsed custom receipt across cursor pages", async () => {
  const params: URLSearchParams[] = [];
  request.mockImplementation(async (url) => {
    const path = new URL(String(url), location.href);
    if (path.pathname.endsWith("/work/w1"))
      return Response.json({
        me: decision.targetUser,
        space: { id: decision.spaceId, name: decision.spaceName },
        work: {
          id: "w1",
          taskNo: decision.taskNo,
          title: decision.workTitle,
          state: "open",
          revision: 1,
          criteriaVersion: 1,
          currentDeliveryId: null,
          creator: decision.targetUser,
          reviewer: decision.targetUser,
          leadBot: decision.requesterBot,
          createdAt: decision.createdAt,
          updatedAt: decision.updatedAt,
          objective: "核对报价",
          scope: "技术要求",
          deliverable: "应答文件",
          criteria: "指标明确",
          source: null,
          reviewerActive: true,
          executionState: "needs_human",
          openDecisionCount: 1,
          allowedActions: ["view"],
        },
        permissions: { canSubmit: false, canReview: false, canSetReviewer: false },
        events: [],
        deliveries: [],
      });
    if (!path.pathname.endsWith("/work-decisions")) return Response.json({ references: [] });
    params.push(path.searchParams);
    return path.searchParams.get("cursor") === "older"
      ? list([
          {
            ...answered,
            decisionId: "older",
            selectedOptionIndex: null,
            customReply: "由采购书面确认",
          },
          { ...decision, decisionId: "other", workItemId: "w2" },
        ])
      : list([decision], "older");
  });
  await mount(<TasksPage />, "/w/tasks?spaceId=project&workId=w1");
  await eventually(() => expect(host.textContent).toContain("历史决策"));
  expect(params.map((p) => p.get("cursor"))).toEqual([null, "older"]);
  for (const p of params)
    expect(Object.fromEntries(p)).toMatchObject({
      status: "all",
      mine: "false",
      spaceId: "project",
      workItemId: "w1",
    });
  expect(host.querySelector('[data-decision-receipt="other"]')).toBeNull();
  const history = host.querySelector('[data-decision-receipt="older"]')?.closest("details");
  expect(history?.open).toBe(false);
  expect(history?.textContent).toContain("已拍板：自定义指示");
  expect(history?.textContent).toContain("由采购书面确认");
  await click(button("去拍板"));
  expect(button("采纳方案 2 并续推")).toBeTruthy();
});

it("targets the exact message after navigation without writing into the composer", async () => {
  expect(toConversationTarget(decision)).toStrictEqual({
    ...source,
    spaceId: "project",
    groupId: undefined,
    assignmentId: undefined,
  });
  const action = vi.fn();
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => frames.push(fn));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  window.addEventListener("torchling:history-action", action, { once: true });
  await mount(
    <>
      {desk()}
      <WorkDecisionDrawer decision={decision} close={vi.fn()} />
    </>,
  );
  await click(document.querySelector<HTMLAnchorElement>("a")!);
  expect(window.location.pathname + window.location.search).toBe("/app/bot-a?spaceId=project&m=m0");
  window.history.replaceState({}, "", "/app/bot-a?spaceId=project");
  act(() => {
    for (const callback of frames.splice(0)) callback(0);
  });
  expect(action.mock.calls[0]?.[0].detail).toEqual({
    uid: "me",
    channel: "thread",
    conversation: "thread-a",
    bot: "bot-a",
    id: "m0",
  });
  expect(host.querySelector("textarea")?.value).toBe("保留草稿");
});

it("batches 41 visible messages, shares the source row with the actual work card and keeps the composer clear", async () => {
  const batches: URLSearchParams[] = [];
  let record = decision;
  request.mockImplementation(async (url) => {
    if (String(url).includes("/work/w1"))
      return Response.json({
        me: { id: "me" },
        space: { id: "project", name: "投标组" },
        permissions: {},
        work: {
          id: "w1",
          state: "open",
          title: decision.workTitle,
          leadBot: decision.requesterBot,
          taskNo: "T-042",
          allowedActions: ["view"],
          dynamicCard: card,
        },
      });
    const params = new URL(String(url), location.href).searchParams;
    batches.push(params);
    return list([
      record,
      { ...record, decisionId: "foreign", spaceId: "wrong" },
      { ...record, decisionId: "stale", source: { ...source, threadId: "elsewhere" } },
    ]);
  });
  await mount(
    <>
      {desk(41)}
      <WorkMessageCards cards={[card]} botId="bot-a" spaceId="project" assignmentId={null} />
    </>,
  );
  const row = host.querySelector('[data-message-id="m0"]')!;
  await eventually(() => expect(row.textContent).toContain("待决策："));
  expect(row.querySelector('[aria-label="任务进度"]')).not.toBeNull();
  expect(host.querySelectorAll("[data-decision-receipt]")).toHaveLength(1);
  expect(batches.map((p) => p.getAll("messageId").length)).toEqual([40, 1]);
  for (const query of batches)
    expect(query.toString()).toMatch(/^status=all&mine=false&threadId=thread-a&messageId=/);
  await click(button("去拍板"));
  expect(button("采纳方案 2 并续推")).toBeTruthy();
  await click(document.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!);
  record = answered;
  await act(async () => announce("refresh", "execution"));
  await eventually(() =>
    expect(row.querySelector('[data-decision-receipt="d1"]')?.textContent).toContain(
      "已拍板：按正文",
    ),
  );
  expect(row.querySelector("time")?.dateTime).toBe(answered.answeredAt);
  const composer = host.querySelector('[data-testid="composer-bar"]')!;
  expect(composer.previousElementSibling).toBe(row.parentElement);
  expect(composer.querySelector("[data-decision-receipt]")).toBeNull();
  await act(async () => announce("revoked", "execution"));
  await eventually(() => expect(row.querySelector("[data-decision-receipt]")).toBeNull());
});

const lead: ExternalWriteback = {
  decisionKind: "lead_review",
  resourceId: "lead-a",
  ifMatchVersion: "v3",
  requiresConfirmIdentity: false,
  requiresDisclaimerAck: true,
  disclaimerText: "平台不提供尽调服务，请自行复核。",
  writebackStatus: "pending_decision",
  conflictNotice: null,
  gate: null,
};
const time = new Date().toISOString();
const scriptSha256 = "a".repeat(64);
const grid: ExternalWriteback = {
  ...lead,
  decisionKind: "microgrid_control",
  requiresConfirmIdentity: true,
  requiresDisclaimerAck: false,
  disclaimerText: null,
  gate: {
    attestationId: crypto.randomUUID(),
    stationId: "station-a",
    scriptSha256,
    diffUnified: "- 100\n+ 90\n<img src=x onerror=alert(1)>",
    staticCheck: { checkId: "check-a", scriptSha256, pass: true, violations: [], checkedAt: time },
    simulation: {
      simId: "sim-a",
      checkId: "check-a",
      scriptSha256,
      pass: true,
      riskLevel: "medium",
      metrics: { peakKW: 95 },
      impactSummary: "削峰 5 kW",
      simulatedAt: time,
    },
    expiresAt: new Date(Date.now() + 300000).toISOString(),
  },
};
function external(data: ExternalWriteback): WorkDecisionRecord {
  return {
    ...(data.writebackStatus === "pending_decision" ? decision : answered),
    recommendedIndex: 0,
    options: [
      { label: "批准", summary: "执行" },
      { label: "驳回", summary: "不执行" },
    ],
    externalWriteback: data,
  };
}
function detail(data: ExternalWriteback) {
  return Response.json({ ok: true, decision: external(data) });
}
const answerCalls = () => request.mock.calls.filter(([url]) => String(url).endsWith("/answer"));
async function openExternal(data: ExternalWriteback) {
  await mount(<WorkDecisionDrawer decision={external(data)} close={vi.fn()} />);
  await eventually(() => expect(button("驳回").disabled).toBe(false));
}
it("sends acknowledgement only for explicit approval and resets it when reopened", async () => {
  request.mockImplementation(async (_, init) =>
    init?.method === "POST" ? detail({ ...lead, writebackStatus: "queued" }) : detail(lead),
  );
  await openExternal(lead);
  const check = () => document.querySelector<HTMLElement>('[role="checkbox"]')!;
  expect(check().getAttribute("aria-checked")).toBe("false");
  expect(button("批准").disabled).toBe(true);
  expect(document.querySelector("textarea")).toBeNull();
  await click(button("批准"));
  expect(answerCalls()).toHaveLength(0);
  await click(check());
  expect(button("批准").disabled).toBe(false);
  await mount(null);
  await openExternal(lead);
  expect(check().getAttribute("aria-checked")).toBe("false");
  await click(check());
  await click(button("批准"));
  expect(answerCalls()).toHaveLength(1);
  expect(JSON.parse(String(answerCalls()[0]?.[1]?.body))).toEqual({
    expectedVersion: 3,
    selectedOptionIndex: 0,
    disclaimerAcknowledged: true,
  });
});
it("rejects without requiring or forwarding any disclaimer fields", async () => {
  const asset = { ...lead, decisionKind: "asset_review" as const, disclaimerText: null };
  request.mockImplementation(async (_, init) =>
    detail(init?.method === "POST" ? { ...asset, writebackStatus: "rejected" } : asset),
  );
  await openExternal(asset);
  expect(document.body.textContent).toContain("平台不提供尽调服务");
  await click(button("驳回"));
  expect(JSON.parse(String(answerCalls()[0]?.[1]?.body))).toEqual({
    expectedVersion: 3,
    selectedOptionIndex: 1,
  });
});
it("whitelists fields even when an external payload includes a forged flag", async () => {
  request.mockResolvedValueOnce(detail({ ...lead, writebackStatus: "queued" }));
  const body = {
    expectedVersion: 3,
    selectedOptionIndex: 0,
    disclaimerAcknowledged: true as const,
    disclaimerPreChecked: false,
    ifMatchVersion: "v4",
  };
  await answerWorkDecision(external(lead), body);
  expect(JSON.parse(String(answerCalls()[0]?.[1]?.body))).toEqual({
    expectedVersion: 3,
    selectedOptionIndex: 0,
    disclaimerAcknowledged: true,
  });
  await expect(
    answerWorkDecision(external(lead), { ...body, disclaimerAcknowledged: undefined }),
  ).rejects.toMatchObject({ code: "DISCLAIMER_ACK_REQUIRED" });
  await expect(
    answerWorkDecision(external(lead), { ...body, customReply: "批准" }),
  ).rejects.toMatchObject({ code: "INVALID_DECISION_SCHEMA" });
  expect(request).toHaveBeenCalledTimes(1);
});
it.each([
  ["批准", 0],
  ["驳回", 1],
] as const)(
  "shows a safe Diff and retries %s once with identical body, session, space and key after confirm-identity",
  async (label, index) => {
    let confirmed = false;
    request.mockImplementation(async (url, init) => {
      if (url === "/api/auth/account-security")
        return Response.json({
          hasPassword: index === 0,
          emailDeletion: index === 1,
          ssoLinked: false,
          sso: null,
          freshOidcAuth: false,
        });
      if (url === "/api/auth/request-identity-code") {
        expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
        expect(init?.body).toBe("{}");
        return Response.json({ success: true });
      }
      if (url === "/api/auth/confirm-identity") {
        expect(JSON.parse(String(init?.body))).toEqual(
          index === 0 ? { password: "fixture" } : { code: "123456" },
        );
        confirmed = true;
        return Response.json({ success: true });
      }
      if (init?.method === "POST")
        return confirmed
          ? detail({ ...grid, writebackStatus: index === 0 ? "queued" : "rejected" })
          : Response.json({ code: "IDENTITY_CONFIRMATION_REQUIRED" }, { status: 403 });
      return detail(grid);
    });
    await openExternal(grid);
    const pre = document.querySelector("pre")!;
    expect(pre.textContent).toBe(grid.gate?.diffUnified);
    expect(pre.querySelector("img")).toBeNull();
    expect(document.body.textContent).toContain("check-a");
    expect(document.body.textContent).toContain("sim-a");
    expect(document.body.textContent).toContain("中风险");
    expect(document.body.textContent).toContain("peakKW");
    await click(button(label));
    if (index === 1) {
      await eventually(() => expect(button("Email me a code")).toBeTruthy());
      await click(button("Email me a code"));
    }
    const selector = index === 0 ? "#confirm-identity-password" : "#confirm-identity-code";
    await eventually(() => expect(document.querySelector(selector)).not.toBeNull());
    expect(answerCalls()).toHaveLength(1);
    const proof = document.querySelector<HTMLInputElement>(selector)!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        proof,
        index === 0 ? "fixture" : "123456",
      );
      proof.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(proof.form!.querySelector("button[type=submit]")!);
    await eventually(() => expect(answerCalls()).toHaveLength(2));
    expect(confirmed).toBe(true);
    const key = new Headers(answerCalls()[0]?.[1]?.headers).get("Idempotency-Key");
    expect(key).toHaveLength(36);
    for (const [url, init] of answerCalls()) {
      expect(url).toBe("/api/v1/torchling/work-decisions/d1/answer");
      expect(init?.credentials).toBe("same-origin");
      const headers = new Headers(init?.headers);
      expect(headers.get("X-Rakazo-Space-Id")).toBe("project");
      expect(headers.get("Idempotency-Key")).toBe(key);
      expect(init?.body).toBe(JSON.stringify({ expectedVersion: 3, selectedOptionIndex: index }));
    }
  },
);
it("keeps a cross-space list on the session space, then switches the detail to the decision space", async () => {
  request.mockResolvedValueOnce(list([external(lead)])).mockResolvedValueOnce(detail(lead));
  const result = await listWorkDecisions(
    { status: "open", mine: true, spaces: ["project"] },
    new AbortController().signal,
    "home",
  );
  await mount(<WorkDecisionDrawer decision={result[0]!} close={vi.fn()} />);
  await eventually(() => expect(button("驳回").disabled).toBe(false));
  expect(
    request.mock.calls.map(([, init]) => new Headers(init?.headers).get("X-Rakazo-Space-Id")),
  ).toEqual(["home", "project"]);
});
it("blocks expired gate approval, retaining rejection", async () => {
  const expired = { ...grid, gate: { ...grid.gate!, expiresAt: "2026-01-01T00:00:00Z" } };
  request.mockImplementation(async () => detail(expired));
  await openExternal(expired);
  expect(button("批准").disabled).toBe(true);
  expect(button("驳回").disabled).toBe(false);
  await expect(
    answerWorkDecision(external(expired), { expectedVersion: 3, selectedOptionIndex: 0 }),
  ).rejects.toMatchObject({ code: "MICROGRID_GATE_INCOMPLETE" });
  expect(answerCalls()).toHaveLength(0);
});
it("does not allow an external answer by another colleague", async () => {
  const other = { ...external(lead), targetUser: { id: "else", name: "同事" } };
  request.mockResolvedValueOnce(Response.json({ ok: true, decision: other }));
  await mount(<WorkDecisionDrawer decision={other} close={vi.fn()} />);
  expect(document.querySelector('[role="checkbox"]')).toBeNull();
  expect(document.body.textContent).not.toContain("批准");
});
it("opens a queued history receipt and refreshes 412 on the live signal without retrying a write", async () => {
  const queued = { ...lead, writebackStatus: "queued" as const };
  let current: ExternalWriteback = queued;
  request.mockImplementation(async () => detail(current));
  await mount(<DecisionInlineReceipt decision={external(queued)} />);
  await click(button("已入队，等待回写"));
  await eventually(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
  expect(document.body.textContent).not.toContain("已安全回写");
  current = {
    ...lead,
    writebackStatus: "conflict_412",
    conflictNotice: "目标资源版本已变更，已停止覆盖。",
  };
  await act(async () => announce("refresh", "execution"));
  await eventually(() =>
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(current.conflictNotice),
  );
  expect(document.querySelector('[role="alert"]')?.className).toContain("text-destructive");
  expect(document.querySelector('[role="checkbox"]')).toBeNull();
  expect(request.mock.calls.length).toBeGreaterThanOrEqual(2);
  for (const [url, init] of request.mock.calls) {
    expect(url).toBe("/api/v1/torchling/work-decisions/d1");
    expect(new Headers(init?.headers).get("X-Rakazo-Space-Id")).toBe("project");
  }
});
it.each([
  ["succeeded", "已安全回写"],
  ["dead_letter", "已转入死信"],
] as const)("distinguishes %s from queueing", async (writebackStatus, label) => {
  const data = { ...lead, writebackStatus };
  request.mockImplementation(async () => detail(data));
  await mount(<WorkDecisionDrawer decision={external(data)} close={vi.fn()} />);
  expect(document.body.textContent).toContain(label);
  expect(document.body.textContent).not.toContain("等待回写");
});

it("keeps the filters and reports every overview retry without allowing duplicate requests", async () => {
  const pending = deferred<Response>();
  let calls = 0;
  request.mockImplementation(async (url) => {
    if (!String(url).includes("work-overview")) return list([]);
    calls++;
    if (calls === 2) return pending.promise;
    if (calls === 3) return overview(0);
    return new Response("404 Not Found", { status: 404 });
  });
  await mount(<TasksPage />, "/w/tasks?scope=project&q=plan");
  expect(host.textContent).toContain("任务服务暂不可用，请重试或联系管理员");
  expect(button("快速补建").disabled).toBe(true);
  expect(host.textContent).toContain("服务暂不可用");
  await click(button("重试"));
  expect(host.textContent).toContain("读取中");
  expect(button("重试中…").disabled).toBe(true);
  await click(button("重试中…"));
  expect(calls).toBe(2);
  await act(async () => pending.resolve(new Response(null, { status: 403 })));
  expect(host.textContent).toContain("再次读取失败。无法访问");
  await click(button("重试"));
  expect(host.textContent).toContain("任务列表已恢复");
  expect(location.search).toBe("?scope=project&q=plan");
  expect(button("快速补建").disabled).toBe(false);
  await click(button("快速补建"));
  expect(location.search).toContain("mode=create&spaceId=project");
});

it("exposes a decision list error even with a zero overview count, retries it independently", async () => {
  const pending = deferred<Response>();
  let calls = 0;
  request.mockImplementation(async (url) => {
    if (String(url).includes("work-overview")) return overview(0);
    calls++;
    if (calls === 2) return pending.promise;
    if (calls === 3) return list([]);
    return new Response(null, { status: 404 });
  });
  await mount(<TasksPage />);
  await eventually(() => expect(host.textContent).toContain("决策读取失败。任务服务暂不可用"));
  await click(button("重试"));
  await eventually(() => expect(button("重试中…").disabled).toBe(true));
  await act(async () => pending.resolve(new Response(null, { status: 503 })));
  await eventually(() => expect(host.textContent).toContain("决策再次读取失败"));
  await click(button("重试"));
  await eventually(() => expect(host.textContent).toContain("决策已恢复"));
  expect(calls).toBe(3);
});

it.each([
  ["", "暂无可用空间"],
  ["?scope=gone", "当前筛选无匹配空间"],
])("explains why quick creation has no target %s", async (filter, hint) => {
  request.mockImplementation(async (url) =>
    String(url).includes("work-overview")
      ? Response.json({
          ok: true,
          visibleSpaces: filter ? [{ id: "other", name: "其他空间" }] : [],
          groups: [],
          items: [],
          counts: { total: 0 },
        })
      : list([]),
  );
  await mount(<TasksPage />, "/w/tasks" + filter);
  const create = button("快速补建");
  expect(create.disabled).toBe(true);
  expect(document.getElementById(create.getAttribute("aria-describedby")!)?.textContent).toBe(hint);
  await click(create);
  expect(location.search).toBe(filter);
});

it("limits quick creation to the still visible part of a stale multi-selection", async () => {
  request.mockImplementation(async (url) =>
    String(url).includes("work-overview") ? overview(0) : list([]),
  );
  await mount(<TasksPage />, "/w/tasks?scope=gone&scope=project");
  expect(host.textContent).not.toContain(decision.workTitle);
  expect(button("快速补建").disabled).toBe(false);
  await click(button("快速补建"));
  const picker = document.querySelector('[role="dialog"]')!;
  expect(picker.textContent).toContain("投标组");
  expect(picker.textContent).not.toContain("gone");
  await click(button("投标组"));
  expect(location.search).toContain("spaceId=project");
});

it.each([500, 503, 599])(
  "preserves overview filters and retries a %i without blaming form input",
  async (status) => {
    let calls = 0;
    request.mockImplementation(async (url) => {
      if (!String(url).includes("work-overview")) return list([]);
      return ++calls === 1 ? new Response(null, { status }) : overview(0);
    });
    await mount(<TasksPage />, "/w/tasks?scope=project&q=plan");
    expect(host.textContent).toContain("任务服务暂时不可用，请稍后点击重试");
    expect(host.textContent).not.toContain("核对内容");
    await click(button("重试"));
    expect(host.textContent).toContain("任务列表已恢复");
    expect(location.search).toBe("?scope=project&q=plan");
  },
);
