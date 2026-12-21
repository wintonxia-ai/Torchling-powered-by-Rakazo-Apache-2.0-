// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { AiOrganizations } from "../../pages/role-workbench/ai-organizations";
import { MemberInbox } from "../../pages/role-workbench/member-confirmation";
import { InternalWorkflowPage } from "../../pages/torchling/workflows/internal-gov/InternalWorkflowPage";
import { announce } from "../live/transport";
import { list, Refusal } from "./api";
import { DiffViews, needsExpansion, scopeNames } from "./DiffViews";
import { localLink } from "./EvolutionProposalCard";
import { EvolutionProposalInbox } from "./EvolutionProposalInbox";
import {
  confirmed,
  diffSummary,
  historyPage,
  pendingPage,
  previewSchema,
  recordSchema,
  rejectBody,
} from "./schemas";

const teamId = "11111111-1111-4111-8111-111111111111";
const id = "22222222-2222-4222-8222-222222222222";
const eventId = "33333333-3333-4333-8333-333333333333";
const now = "2026-12-18T00:00:00.000Z";
const baseDigest = "8bb50dd7ff49" + "0".repeat(52);
const diffDigest = "fb43db9bc879" + "0".repeat(52);
const teamName = "我的进化组织";
const row = {
  id,
  kind: "skill",
  state: "pending",
  title: "升级技能：换版真读校验技能",
  summary: "正文更新至 v2 并重挂给进化官",
  targetRef: "skill:cmxrv8ssq000mh4kfdzu0h1a4",
  targetLabel: "换版真读校验技能",
  teamName,
  baseRevision: "1",
  baseDigest,
  diffDigest,
  requiresScopeExpansion: false,
  expiresAt: "2026-12-18T00:30:00.000Z",
  createdAt: now,
  canDecide: true,
};
const page = {
  enabled: true,
  serverNow: now,
  teamId,
  teamName,
  totalPending: 1,
  nextCursor: null,
  items: [row],
};
const skill = {
  kind: "skill",
  mode: "upgrade",
  skillId: "skill",
  skillName: "换版真读校验技能",
  sourceLabel: "组织技能",
  beforeDigest: baseDigest,
  afterDigest: diffDigest,
  fullBodyPreview: "先校验，再记录",
  bodyDiffHunks: [
    { op: "del", line: "记录" },
    { op: "add", line: "先校验，再记录" },
  ],
  scopeBefore: ["本组织"],
  scopeAfter: ["本组织", "质控组"],
  addedSpaces: ["质控组"],
  requiresScopeExpansion: true,
  remount: false,
  targetBots: [
    { botId: "bot", botName: "进化官", currentDigest: baseDigest, effect: "stale_after_upgrade" },
  ],
};
const position = {
  kind: "position",
  targetBotId: "bot",
  targetBotName: "进化官",
  membershipKind: "external_link",
  isLeader: false,
  rationale: "明确审查流程",
  beforeRevision: 3,
  afterRevision: 4,
  beforeDigest: baseDigest,
  afterDigest: diffDigest,
  totalLength: 177,
  maxLength: 8192,
  sixFieldsDiff: [
    "岗位定位",
    "核心职责",
    "边界与禁区",
    "交付与验收标准",
    "必备技能索引",
    "负责人补充口径",
  ].map((label, i) => ({
    index: i + 1,
    label,
    readonly: i === 4,
    changed: i === 1,
    before: "原职责",
    after: i === 1 ? "新职责" : "原职责",
  })),
};
const workflow = {
  kind: "workflow",
  mode: "update",
  workflowId: "wf",
  workflowName: "质检流程",
  purpose: "减少错漏",
  beforeEdition: 3,
  afterEdition: 4,
  routeSourceBefore: "人工分配",
  routeSourceAfter: "按区域分配",
  enabledBefore: false,
  enabledAfter: true,
  nodesDiff: [
    {
      op: "modified",
      nodeId: "one",
      name: "校对",
      assigneeBotId: "bot",
      assigneeBotName: "校对员",
      duty: "核对型号",
      entry: "资料齐全",
      handoff: "提交报告",
      before: { duty: "查收" },
    },
  ],
  inFlightCount: 3,
  inFlightPolicy: "在途锁定旧版，新任务使用新版",
};
const member = {
  kind: "member_bot",
  mode: "attach",
  templateId: "temp",
  templateName: "校对模板",
  templateVersion: 4,
  roleId: "role",
  roleName: "校对专员",
  botId: "bot",
  botName: "校对员",
  initialDuties: "整理材料",
  dataAccessScope: "本组织文档",
  actualTools: ["读取文件", "对照清单"],
  flags: { fleetManagement: false, crossSpaceCommunication: true, dailyCheckIns: true },
  existingPositionSummary: "资料管理",
  modelCostBoundary: {
    orgName: teamName,
    payer: "组织负责人",
    modelPolicy: "组织统一计费",
    quotaPolicy: {
      mode: "explicit_caps",
      currency: "CNY",
      rootCostMicrosCap: "5000",
      payerDayCostMicrosCap: "100000",
      payerMonthCostMicrosCap: "2600000",
      tokensCap: 36000,
      summaryText: "按申请人限额执行",
    },
  },
  targetOrganization: {
    teamId,
    teamName,
    spaceId: "org",
    currentMemberCount: 6,
    memberRevision: 8,
  },
};
const review = {
  status: "pass",
  basisRefs: ["组织纲领"],
  findings: ["符合职责"],
  constraints: ["仅限组织内"],
  responsible: "负责人",
};
const historic = {
  ...row,
  state: "confirmed",
  canDecide: false,
  decision: "confirmed",
  decidedAt: now,
  eventId,
  resultRef: "skill:one",
  linkUrl: "/w/skills",
};
const decision = { replayed: false, proposalId: id, decisionId: id, eventId };
const success = {
  ...decision,
  applied: true,
  kind: "skill",
  readbackStatus: "verified",
  readback: { summary: "已绑定至进化官" },
  rollbackRevision: "1",
  resultRef: "skill:one",
  linkUrl: "/w/skills",
};
const unverified = {
  ...success,
  readbackStatus: "unverified_after_commit",
  readbackDetail: { message: "未核实", retryReadOnly: true },
};

const space = "org",
  leader = "leader",
  user = "owner";
const props = { space, user, teamId };
const auth = { threadId: "thread", space, user, leader, refresh: async () => {} };
const live = { ...row, serverNow: now, targetUrl: "/w/skills", diffSummary: skill };
const json = (data: unknown, status = 200) => Response.json(data, { status });
const problem = (code: string, status: number) =>
  json({ ok: false, code, message: "private" }, status);
const client = new QueryClient();
let host: HTMLDivElement, root: Root;
let handle: (url: string, init: RequestInit) => Response | Promise<Response> | undefined;
const calls: { url: string; init: RequestInit }[] = [];
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const custom = handle(url, init);
    if (custom) return custom;
    if (url.includes("member-confirmations")) return json({ teamId, name: teamName, items: [] });
    if (url.includes("org-changes")) return json({ cards: [] });
    if (url.includes("/history?"))
      return json({ teamId, serverNow: now, total: 0, items: [], nextCursor: null });
    if (url.endsWith("/preview")) return json(live);
    if (url.endsWith("/record"))
      return json({
        ...historic,
        serverNow: now,
        deciderName: "负责人",
        rollbackRevision: "1",
        diffSummary: skill,
      });
    return json(page);
  });
  handle = () => undefined;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  client.clear();
  calls.length = 0;
  vi.unstubAllGlobals();
});
async function draw(node = <EvolutionProposalInbox {...props} />) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value={user}>{node}</QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
  await settle();
}
async function settle() {
  await act(async () => {
    await flush();
    await flush();
  });
}
function button(name: string) {
  const b = [...document.querySelectorAll("button")].find((node) => node.textContent === name);
  if (!b) throw Error(name + " 未找到 " + document.body.textContent);
  return b;
}
async function click(name: string) {
  await act(async () => button(name).click());
  await settle();
}
function checkbox() {
  const box = document.querySelector<HTMLElement>('[role="checkbox"]');
  if (!box) throw Error("缺少核准项");
  return box;
}
const writes = () => calls.filter((c) => c.init.method === "POST");
it("accepts the frozen list and guards both decision responses", () => {
  expect(pendingPage.parse(page)).toEqual(page);
  expect(confirmed.parse(unverified)).toEqual(unverified);
  expect(
    confirmed.safeParse({ ...unverified, readbackDetail: { message: "", retryReadOnly: false } })
      .success,
  ).toBe(false);
  expect(
    confirmed.safeParse({ ...success, readback: { rollbackSnapshot: "secret" } }).success,
  ).toBe(false);
  expect(rejectBody.safeParse({ requestId: id, diffDigest, confirm: true }).success).toBe(false);
  expect(previewSchema.safeParse({ ...live, diffSummary: workflow }).success).toBe(false);
});
it("allows only the five frozen terminal states in history", () => {
  const items = ["confirmed", "rejected", "expired", "revoked", "superseded"].map((state) => ({
    ...historic,
    state,
  }));
  expect(historyPage.parse({ ...page, items, total: 5 }).items).toHaveLength(5);
  expect(
    recordSchema.safeParse({
      ...live,
      ...historic,
      deciderName: null,
      rollbackRevision: null,
      state: "pending",
    }).success,
  ).toBe(false);
});
it("rejects incomplete SHA-256, six-column and length violations", () => {
  expect(diffSummary.safeParse({ ...skill, afterDigest: "a".repeat(63) }).success).toBe(false);
  expect(
    diffSummary.safeParse({
      ...position,
      sixFieldsDiff: position.sixFieldsDiff.map((f) => ({ ...f, readonly: false })),
    }).success,
  ).toBe(false);
  expect(diffSummary.safeParse({ ...position, totalLength: 8193 }).success).toBe(false);
});
it("never trusts an external readback or an absent space", async () => {
  expect(localLink("/app/bot?spaceId=s")).toBe("/w/workbench/bot?spaceId=s");
  expect(localLink("/skills?target=one")).toBe("/w/capability/skills?target=one");
  expect(localLink("/role-workbench?teamId=t")).toBe("/w/org/ai-orgs?teamId=t");
  expect(localLink("//other.example")).toBeUndefined();
  expect(localLink("javascript:alert(1)")).toBeUndefined();
  expect(localLink("/w/roles?bot=one")).toBe("/w/roles?bot=one");
  await expect(list({ ...props, space: "" })).rejects.toMatchObject({ status: 403 });
  expect(calls).toHaveLength(0);
});
const internalValue =
  /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|\b(?:task|cross|enterprise|order)\b/i;

it("shows the organization space on skill approval, readback and frozen scope", async () => {
  const diff = { ...skill, scopeBefore: [], scopeAfter: [id], addedSpaces: [id] };
  handle = (url) => {
    if (url.endsWith("/preview")) return json({ ...live, diffSummary: diff });
    if (url.endsWith("/confirm")) return json({ ...success, readback: { scopeAfter: [id] } });
    if (url.endsWith("/record"))
      return json({
        ...historic,
        serverNow: now,
        deciderName: "负责人",
        rollbackRevision: "1",
        diffSummary: diff,
      });
    return undefined;
  };
  await draw(<EvolutionProposalInbox {...props} space={id} />);
  await click("核对差异");
  const scopeText = () => document.querySelector("[data-evolution-diff]")?.textContent;
  expect.soft(scopeText()).not.toMatch(internalValue);
  expect.soft(scopeText()).toContain("+ 新增　" + teamName);
  await act(async () => checkbox().click());
  await click("确认生效");
  expect.soft(host.textContent).toContain("可用范围　" + teamName);
  expect.soft(host.textContent).not.toMatch(internalValue);
  await click("只读重查");
  expect.soft(scopeText()).toContain("+ 新增　" + teamName);
  expect.soft(scopeText()).not.toMatch(internalValue);
  const fallback = renderToStaticMarkup(
    <DiffViews org={{ space: id, teamName: "" }} diff={diffSummary.parse(diff)} />,
  );
  expect.soft(fallback).toContain("当前组织空间");
  expect.soft(fallback).not.toMatch(internalValue);
});

it.each(["其他已授权空间 1", "品控组织"])(
  "keeps private and previously authorized spaces distinct when expanding from A to A+B (%s)",
  async (label) => {
    if (label === "品控组织")
      client.setQueryData(["torchling", "directory", user], {
        uid: user,
        spaces: [{ id: teamId, name: label }],
      });
    const diff = {
      ...skill,
      sourceLabel: "本人私人工作台",
      scopeBefore: [eventId, teamId],
      scopeAfter: [eventId, teamId, id],
      addedSpaces: [id],
    };
    handle = (url) => {
      if (url.endsWith("/preview")) return json({ ...live, diffSummary: diff });
      if (url.endsWith("/confirm"))
        return json({ ...success, readback: { scopeAfter: diff.scopeAfter } });
      if (url.endsWith("/record"))
        return json({
          ...historic,
          serverNow: now,
          deciderName: "负责人",
          rollbackRevision: "1",
          diffSummary: diff,
        });
      return undefined;
    };
    const before = "本人私人工作台、" + label;
    const after = before + "、" + teamName;
    function checkDiff() {
      const text = document.querySelector("[data-evolution-diff]")?.textContent;
      expect.soft(text).toContain("原方案" + before + "提案" + after + "+ 新增　" + teamName);
      expect.soft(text).not.toContain("当前组织空间");
      expect.soft(text).not.toMatch(internalValue);
    }
    await draw(<EvolutionProposalInbox {...props} space={id} />);
    await click("核对差异");
    checkDiff();
    await act(async () => checkbox().click());
    await click("确认生效");
    expect.soft(host.textContent).toContain("可用范围　" + after);
    expect.soft(host.textContent).not.toContain("当前组织空间");
    expect.soft(host.textContent).not.toMatch(internalValue);
    await click("只读重查");
    checkDiff();
  },
);

it("numbers unnamed spaces by ID across reordered rows and removed entries", () => {
  const diff = diffSummary.parse({
    ...skill,
    scopeBefore: [eventId, teamId],
    scopeAfter: [teamId, id],
    addedSpaces: [id],
  });
  if (diff.kind !== "skill") throw Error("skill");
  const org = { space: id, teamName };
  expect(scopeNames(diff.scopeBefore, org, diff)).toBe("其他已授权空间 2、其他已授权空间 1");
  expect(scopeNames(diff.scopeAfter, org, diff)).toBe("其他已授权空间 1、" + teamName);
  expect(scopeNames([eventId], org, diff)).toBe("其他已授权空间 2");
});
it("shows Chinese workflow routes and review owners on approval and readback", async () => {
  const item = { ...row, kind: "workflow", title: "质检流程", targetLabel: "质检流程" };
  const diff = {
    ...workflow,
    routeSourceBefore: "task",
    routeSourceAfter: "order",
    inFlightPolicy: "cross 仅承接外部转入任务，不授予跨组织启动权。",
  };
  const intentReview = {
    ...review,
    basisRefs: ["enterprise · 1 · " + baseDigest, teamId + " · 3 · " + diffDigest],
  };
  handle = (url) => {
    if (url.endsWith("/preview"))
      return json({ ...live, ...item, intentReview, diffSummary: diff });
    if (url.endsWith("/confirm"))
      return json({ ...success, kind: "workflow", readback: { routeSource: "order" } });
    if (url.endsWith("/record"))
      return json({
        ...historic,
        kind: item.kind,
        serverNow: now,
        deciderName: "负责人",
        rollbackRevision: "3",
        diffSummary: diff,
      });
    if (url.includes("proposals?")) return json({ ...page, items: [item] });
    return undefined;
  };
  await draw();
  await click("核对差异");
  const text = document.querySelector("[data-evolution-diff]")?.textContent;
  expect.soft(text).not.toMatch(internalValue);
  for (const label of ["普通任务", "工作单", "跨组织转入", "企业标准", teamName + " · 3"])
    expect.soft(text).toContain(label);
  await click("确认生效");
  expect.soft(host.textContent).not.toMatch(internalValue);
  for (const label of ["适用范围　工作单", "跨组织转入", teamName])
    expect.soft(host.textContent).toContain(label);
  await click("只读重查");
  const frozen = document.querySelector("[data-evolution-diff]")?.textContent;
  expect(frozen).not.toMatch(internalValue);
  expect(frozen).toContain("适用范围　工作单");
});

it("renders workflow routing, review and the locked edition", () => {
  const html = renderToStaticMarkup(
    <DiffViews diff={diffSummary.parse(workflow)} review={{ ...review, status: "pass" }} />,
  );
  for (const text of ["校对员", "查收", "核对型号", "通过", "按区域分配", "在途锁定旧版"])
    expect(html).toContain(text);
});
it("shows the actual attachment, permissions and payer limits", () => {
  const html = renderToStaticMarkup(<DiffViews diff={diffSummary.parse(member)} />);
  for (const text of ["校对模板", "资料管理", "跨空间通信", "读取文件", "2600000", "拒绝不会创建"])
    expect(html).toContain(text);
});
it("compares all six fields with a read-only fifth field", () => {
  const html = renderToStaticMarkup(<DiffViews diff={diffSummary.parse(position)} />);
  expect(html).toContain("修订 3 → 4");
  expect(html).toContain("177 / 8192");
  expect(html).toContain("必备技能索引　只读联动");
  expect(html.match(/原方案/g)).toHaveLength(6);
  expect(html).not.toMatch(/textarea|<input/);
});
it("checks actual additions even if the expansion flag is absent", () => {
  expect(
    needsExpansion(diffSummary.parse({ ...skill, addedSpaces: [], requiresScopeExpansion: false })),
  ).toBe(true);
});
it("leaves no panel or second counter for a genuinely empty inbox", async () => {
  handle = (url) =>
    url.includes("proposals?") ? json({ ...page, items: [], totalPending: 0 }) : undefined;
  await draw();
  expect(host.childElementCount).toBe(0);
});
it("opens an independent team inbox with no charter and pins the target even from private space", async () => {
  handle = (url) =>
    url.endsWith("/ai-organizations")
      ? json({
          templates: [],
          items: [
            {
              id: teamId,
              name: teamName,
              kind: "evolution",
              leader,
              space,
              revision: 1,
              charter: "核对材料",
              pending: null,
              canManageMembers: true,
              members: [{ id: leader, name: "负责人", template: "lead" }],
            },
          ],
        })
      : undefined;
  await draw(
    <SpaceRpcProvider spaceId="private">
      <AiOrganizations
        surface="embedded"
        readOnly={false}
        refreshSpaces={auth.refresh}
        openChat={() => {}}
      />
    </SpaceRpcProvider>,
  );
  await settle();
  await click("核对差异");
  expect(
    calls
      .filter((c) => c.url.includes("evolution-proposals"))
      .every((c) => new Headers(c.init.headers).get("x-rakazo-space-id") === "org"),
  ).toBe(true);
  expect(calls.some((c) => c.url.includes("teamId=" + teamId))).toBe(true);
});
it("reports a drifted preview and removes the obsolete draft", async () => {
  handle = (url) =>
    url.endsWith("/preview") ? json({ ...live, diffDigest: "a".repeat(64) }) : undefined;
  await draw();
  await click("核对差异");
  await settle();
  expect(host.textContent).toContain("重新提案");
  expect(host.textContent).not.toContain("核对差异");
  expect(writes()).toHaveLength(0);
});
it("returns focus to the independent approval if the server requires a fresh check", async () => {
  handle = (url) =>
    url.endsWith("/confirm") ? problem("SCOPE_EXPANSION_UNCONFIRMED", 400) : undefined;
  await draw();
  await click("核对差异");
  await act(async () => checkbox().click());
  await click("确认生效");
  await settle();
  expect(document.activeElement).toBe(checkbox());
  expect(button("确认生效").disabled).toBe(true);
});
it("drops an open draft and its approval on permission denial", async () => {
  handle = (url) => (url.endsWith("/confirm") ? problem("ACCESS_REVOKED", 403) : undefined);
  await draw();
  await click("核对差异");
  await act(async () => checkbox().click());
  await click("确认生效");
  expect(host.childElementCount).toBe(0);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
it("keeps one conversation proposal when member and charter cards are empty", async () => {
  await draw(<MemberInbox {...auth} />);
  expect(button("核对差异")).toBeTruthy();
  expect(host.querySelectorAll("article")).toHaveLength(1);
  expect(calls.find((c) => c.url.includes("proposals?"))?.url).toContain(
    "spaceId=org&leader=leader&threadId=thread",
  );
  expect(calls.every((c) => new Headers(c.init.headers).get("x-rakazo-space-id") === space)).toBe(
    true,
  );
});
it("keeps the evolution panel outside a legacy forbidden response", async () => {
  handle = (url) => (url.includes("member-confirmations") ? json({}, 403) : undefined);
  await draw(<MemberInbox {...auth} />);
  expect(button("核对差异")).toBeTruthy();
});
it("unchecks scope on closing and re-opening and never submits until checked", async () => {
  await draw();
  await click("核对差异");
  expect(button("确认生效").disabled).toBe(true);
  for (const part of [baseDigest, diffDigest, "本次不重挂", "质控组"])
    expect(document.body.textContent).toContain(part);
  await act(async () => checkbox().click());
  expect(button("确认生效").disabled).toBe(false);
  await click("取消");
  await click("核对差异");
  expect(button("确认生效").disabled).toBe(true);
  expect(writes()).toHaveLength(0);
});
it("invalidates an approved preview when a replacement version arrives", async () => {
  await draw();
  await click("核对差异");
  await act(async () => checkbox().click());
  const next = { ...row, diffDigest: "c".repeat(64) };
  handle = (url) =>
    url.includes("proposals?")
      ? json({ ...page, items: [next] })
      : url.endsWith("/preview")
        ? json({ ...live, ...next })
        : undefined;
  await act(async () => announce("refresh"));
  await settle();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await click("核对差异");
  expect(button("确认生效").disabled).toBe(true);
});
it("binds one confirmed request to a digest and never rewrites after an unverified commit", async () => {
  handle = (url) => (url.endsWith("/confirm") ? json(unverified) : undefined);
  await draw();
  await click("核对差异");
  await act(async () => checkbox().click());
  await act(async () => {
    const b = button("确认生效");
    b.click();
    b.click();
  });
  await settle();
  expect(document.body.textContent).toContain("已提交，生效未核实");
  expect(document.body.textContent).not.toContain("已验证");
  expect(JSON.parse(String(writes()[0]?.init.body))).toEqual({
    requestId: expect.any(String),
    diffDigest,
    confirm: true,
    confirmScopeExpansion: true,
  });
  await click("只读重查");
  expect(calls.at(-1)?.url).toMatch(/\/record$/);
  expect(document.body.textContent).not.toMatch(/已验证|确认生效|重试写/);
  expect(writes()).toHaveLength(1);
});
it("rejects without an approval and never presents a replay as applied", async () => {
  handle = (url) =>
    url.endsWith("/reject") ? json({ ...decision, rejected: true, replayed: true }) : undefined;
  await draw();
  await click("核对差异");
  await click("拒绝");
  expect(host.textContent).toContain("已拒绝");
  expect(host.textContent).not.toContain("已验证");
  expect(JSON.parse(String(writes()[0]?.init.body))).toEqual({
    requestId: expect.any(String),
    diffDigest,
  });
});
it("merges duplicate audit events and the receipt into one read-only event", async () => {
  const event = {
    eventId,
    actor: "负责人",
    target: "技能",
    at: now,
    before: "1",
    after: "2",
    change: "evo_skill",
  };
  handle = (url) => (url.endsWith("/confirm") ? json(success) : undefined);
  await draw();
  await click("核对差异");
  await act(async () => checkbox().click());
  await click("确认生效");
  expect(host.textContent).toContain("回读已验证");
  await draw(<EvolutionProposalInbox {...props} audits={[event, event]} />);
  expect(host.querySelectorAll("article")).toHaveLength(1);
  expect(host.textContent).toContain("技能与挂载变更");
  expect(host.textContent).toContain("查看技能与绑定");
});
it("keeps shutdown history and retrieves the full frozen record without a write", async () => {
  handle = (url) =>
    url.includes("proposals?")
      ? problem("FEATURE_DISABLED", 403)
      : url.includes("history?")
        ? json({ ...page, total: 1, items: [historic] })
        : undefined;
  await draw();
  await click("查看差异");
  expect(document.body.textContent).toContain("提案全文");
  expect(document.querySelector('[role="checkbox"]')).toBeNull();
  expect(document.body.textContent).not.toContain("确认生效");
});
it("clears an open panel immediately after access loss", async () => {
  await draw();
  await click("核对差异");
  await act(async () => announce("revoked"));
  expect(document.body.textContent).not.toContain(row.title);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
it("discards a late preview after switching thread, account and space", async () => {
  const old = deferred<Response>();
  handle = (url) =>
    url.includes("spaceId=new")
      ? json({ ...page, items: [] })
      : url.endsWith("/preview")
        ? old.promise
        : undefined;
  await draw(<EvolutionProposalInbox {...auth} />);
  await click("核对差异");
  await draw(<EvolutionProposalInbox {...auth} space="new" user="new" threadId="next" />);
  await act(async () => old.resolve(json(live)));
  await settle();
  expect(document.body.textContent).not.toContain(row.title);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
it("permits read-only reconciliation after a lost response", async () => {
  handle = (url) => (url.endsWith("/reject") ? Promise.reject(Error("timeout")) : undefined);
  await draw();
  await click("核对差异");
  await click("拒绝");
  await click("只读重查");
  expect(writes()).toHaveLength(1);
  expect(document.body.textContent).not.toContain("确认生效");
});
it("refreshes both entry points on a single decision", async () => {
  handle = (url) => (url.endsWith("/reject") ? json({ ...decision, rejected: true }) : undefined);
  await draw(
    <>
      <EvolutionProposalInbox {...props} />
      <MemberInbox {...auth} />
    </>,
  );
  expect(host.querySelectorAll("article")).toHaveLength(2);
  await click("核对差异");
  await click("拒绝");
  expect(host.textContent).not.toContain("核对差异");
  expect(calls.filter((c) => c.url.includes("proposals?")).length).toBeGreaterThanOrEqual(4);
});
it("coalesces cursor overlap while keeping a partial history error local", async () => {
  handle = (url) =>
    url.includes("history?")
      ? json({}, 500)
      : url.includes("cursor=next")
        ? json({ ...page, items: [row, { ...row, id: eventId }] })
        : json({ ...page, totalPending: 2, nextCursor: "next" });
  await draw();
  await click("更多待确认提案");
  expect(host.querySelectorAll("article")).toHaveLength(2);
  expect(host.textContent).toContain("暂时无法读取提案历史");
});
it.each([
  [400, "SCOPE_EXPANSION_UNCONFIRMED", "勾选"],
  [409, "ALREADY_DECIDED", "已有决定"],
  [409, "BASE_REVISION_DRIFT", "重新提案"],
  [410, "PROPOSAL_EXPIRED", "过期"],
] as const)("shows actionable Chinese for %i %s", (status, code, expected) => {
  const message = new Refusal(status, code).message;
  expect(message).toContain(expected);
  expect(message).not.toContain(code);
});

const audit = {
  eventId,
  actor: "负责人",
  target: "技能",
  at: now,
  before: "1",
  after: "2",
  change: "evo_skill",
};
const history = (state = "confirmed") =>
  json({ ...page, total: 1, items: [{ ...historic, state, decision: state }] });
const directoryTeam = { id: teamId, space, leader };
async function approve() {
  await click("核对差异");
  await act(async () => checkbox().click());
  await click("确认生效");
  await settle();
}
function oneResult() {
  expect(host.querySelectorAll("article")).toHaveLength(1);
  expect(
    [...host.querySelectorAll("button")].filter((b) =>
      /只读重查|查看差异/.test(b.textContent ?? ""),
    ),
  ).toHaveLength(1);
  expect(host.textContent).not.toMatch(/提交结果待核对|核对差异/);
  expect(writes()).toHaveLength(1);
}
it.each(["confirmed", "rejected"])(
  "reconciles a 502 with history first and late duplicate %s events without attributing the winning request",
  async (state) => {
    let saved = false;
    handle = (url) => {
      if (url.endsWith("/confirm")) {
        saved = true;
        return problem("GATEWAY", 502);
      }
      if (saved && url.includes("/history?")) return history(state);
      if (url.endsWith("/record"))
        return json({
          ...historic,
          state,
          decision: state,
          serverNow: now,
          deciderName: "另一负责人",
          rollbackRevision: "1",
          diffSummary: skill,
        });
      return undefined;
    };
    await draw();
    await approve();
    oneResult();
    expect(host.textContent).toContain(state === "confirmed" ? "提案已确认" : "提案已拒绝");
    await draw(<EvolutionProposalInbox {...props} audits={[audit, audit]} />);
    oneResult();
    expect(host.textContent).toContain("技能与挂载变更");
    expect(host.textContent).not.toMatch(/已验证|已提交/);
    if (state === "rejected") expect(host.textContent).not.toContain("本人确认");
    await click("只读重查");
    expect(document.body.textContent).toContain("另一负责人");
    await click("关闭");
    oneResult();
    expect(calls.filter((c) => c.url.endsWith("/record"))).toHaveLength(1);
  },
);
it("uses a frozen record to merge a 502 even before the history page catches up", async () => {
  handle = (url) => (url.endsWith("/confirm") ? problem("GATEWAY", 502) : undefined);
  await draw();
  await approve();
  expect(host.textContent).toContain("提交结果待核对");
  await click("只读重查");
  await click("关闭");
  oneResult();
  await draw(<EvolutionProposalInbox {...props} audits={[audit, audit]} />);
  oneResult();
  expect(host.textContent).toContain("提案已确认");
  expect(host.textContent).not.toMatch(/已验证|已提交/);
});
it("links an early unpaired audit only through the proposal record", async () => {
  handle = (url) => (url.endsWith("/confirm") ? problem("GATEWAY", 502) : undefined);
  await draw();
  await approve();
  await draw(<EvolutionProposalInbox {...props} audits={[audit, audit]} />);
  await settle();
  oneResult();
  expect(host.textContent).toContain("技能与挂载变更");
  expect(calls.filter((c) => c.url.endsWith("/record"))).toHaveLength(1);
  await draw(<EvolutionProposalInbox {...props} audits={[audit]} />);
  expect(calls.filter((c) => c.url.endsWith("/record"))).toHaveLength(1);
});
it("deduplicates an expanded history with an unverified receipt and its audit", async () => {
  handle = (url) =>
    url.endsWith("/confirm")
      ? json(unverified)
      : url.includes("/history?") && writes().length
        ? history()
        : undefined;
  await draw();
  await approve();
  const panel = host.querySelector("details");
  expect(panel).toBeTruthy();
  if (panel) panel.open = true;
  oneResult();
  expect(host.textContent?.match(/已提交，生效未核实/g)).toHaveLength(1);
  await draw(<EvolutionProposalInbox {...props} audits={[audit, audit]} />);
  oneResult();
  await click("只读重查");
  expect(document.body.textContent).not.toMatch(/已验证|查看技能与绑定/);
});
it("keeps a single audit and record entry for history even without a local receipt", async () => {
  handle = (url) => (url.includes("/history?") ? history() : undefined);
  await draw(<EvolutionProposalInbox {...props} audits={[audit, audit]} />);
  expect(host.querySelectorAll("article")).toHaveLength(1);
  await click("查看差异");
  expect(writes()).toHaveLength(0);
});
it("keeps elapsed deadlines across overlapping pages, delayed refetches and focus", async () => {
  let local = Date.parse(now);
  const clock = vi.spyOn(Date, "now").mockImplementation(() => local);
  try {
    const first = { ...row, expiresAt: "2026-12-18T00:00:05.000Z" };
    const slow = { ...row, id: eventId };
    handle = (url) =>
      url.includes("proposals?")
        ? json({
            ...page,
            items: [first, slow],
            nextCursor: url.includes("cursor=") ? null : "next",
            totalPending: 2,
          })
        : undefined;
    await draw();
    local += 5600;
    await click("更多待确认提案");
    const check = () => {
      expect(button("核对差异").disabled).toBe(true);
      expect(host.textContent).toContain("已过期");
      expect(host.textContent).toContain("29 分 55 秒");
    };
    check();
    await act(async () => announce("refresh"));
    await settle();
    check();
    await act(async () => client.getQueryCache().onFocus());
    await settle();
    check();
    expect(writes()).toHaveLength(0);
  } finally {
    clock.mockRestore();
  }
});
it("checks expiry again between preview and submission", async () => {
  let local = Date.parse(now);
  const clock = vi.spyOn(Date, "now").mockImplementation(() => local);
  try {
    handle = (url) =>
      url.endsWith("/preview")
        ? json({ ...live, expiresAt: "2026-12-18T00:00:01.000Z" })
        : undefined;
    await draw();
    await click("核对差异");
    await act(async () => checkbox().click());
    local += 1100;
    await click("确认生效");
    expect(writes()).toHaveLength(0);
    expect(host.textContent).toContain("过期");
  } finally {
    clock.mockRestore();
  }
});
for (const status of [200, 403, 502]) {
  it.each([false, true])(
    `resolves shutdown history for legacy ${status}, clears on history denial %s`,
    async (denied) => {
      handle = (url) => {
        if (url.includes("member-confirmations") && status !== 200) return json({}, status);
        if (url.endsWith("/ai-organizations"))
          return json({
            items: [{ ...directoryTeam, space: "private", id: eventId }, directoryTeam],
          });
        if (url.includes("proposals?")) return problem("FEATURE_DISABLED", 403);
        if (url.includes("/history?")) return denied ? problem("ACCESS_REVOKED", 403) : history();
        return undefined;
      };
      await draw(<MemberInbox {...auth} />);
      await settle();
      await settle();
      expect(calls.filter((c) => c.url.includes("/history?")).map((c) => c.url)).toEqual([
        expect.stringContaining("teamId=" + teamId),
      ]);
      expect(
        calls.every((c) => new Headers(c.init.headers).get("x-rakazo-space-id") === space),
      ).toBe(true);
      expect(host.childElementCount).toBe(0);
      await draw(<EvolutionProposalInbox {...props} view="history" />);
      if (denied) expect(host.childElementCount).toBe(0);
      else {
        await click("查看差异");
        expect(document.body.textContent).toContain("提案全文");
      }
      expect(writes()).toHaveLength(0);
    },
  );
}
it("never pins a shutdown directory link or borrows the previous thread when team resolution becomes ambiguous", async () => {
  let ambiguous = false;
  handle = (url) => {
    if (url.includes("member-confirmations")) return json({}, 403);
    if (url.endsWith("/ai-organizations"))
      return json({
        items: ambiguous ? [directoryTeam, { ...directoryTeam, id: eventId }] : [directoryTeam],
      });
    if (url.includes("proposals?")) return problem("FEATURE_DISABLED", 403);
    if (url.includes("/history?")) return history();
    return undefined;
  };
  await draw(<MemberInbox {...auth} />);
  await settle();
  expect(calls.some((c) => c.url.includes("history?teamId=" + teamId))).toBe(true);
  expect(host.childElementCount).toBe(0);
  ambiguous = true;
  const start = calls.length;
  await draw(<MemberInbox {...auth} threadId="new" />);
  await settle();
  expect(host.childElementCount).toBe(0);
  expect(host.textContent).not.toContain(row.title);
  expect(calls.slice(start).some((c) => c.url.includes("/history?"))).toBe(false);
  expect(writes()).toHaveLength(0);
});
it("offers the directory fallback in a full inbox when no team can be established", async () => {
  handle = (url) => (url.includes("proposals?") ? problem("FEATURE_DISABLED", 403) : undefined);
  await draw(<EvolutionProposalInbox {...auth} />);
  expect(host.querySelector("a")?.getAttribute("href")).toContain("/w/org/ai-orgs");
});

it("leaves no composer element for history, audits, expired or non-actionable proposals", async () => {
  handle = (url) => {
    if (url.includes("proposals?"))
      return json({
        ...page,
        items: [
          { ...row, canDecide: false, id: eventId },
          { ...row, id: teamId, expiresAt: now },
        ],
      });
    if (url.includes("history?")) return history();
    if (url.includes("org-changes"))
      return json({ cards: [audit, { ...audit, change: "add", eventId: id }] });
    return undefined;
  };
  await draw(<MemberInbox {...auth} />);
  await settle();
  expect(host.childElementCount).toBe(0);
  expect(calls.some((c) => c.url.includes("org-changes"))).toBe(false);
});
it.each(["confirm", "reject"])(
  "clears the compact card after %s, even before a stale list catches up",
  async (action) => {
    handle = (url) =>
      url.endsWith("/" + action)
        ? json(action === "confirm" ? success : { ...decision, rejected: true })
        : undefined;
    await draw(<MemberInbox {...auth} />);
    expect(host.querySelectorAll("article")).toHaveLength(1);
    expect(host.querySelector("details, [data-results], [class*=overflow-y]")).toBeNull();
    if (action === "confirm") await approve();
    else {
      await click("核对差异");
      await click("拒绝");
    }
    await settle();
    expect(writes()).toHaveLength(1);
    expect(host.childElementCount).toBe(0);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  },
);
it("keeps a single slot across evolution and older member proposals", async () => {
  handle = (url) => {
    if (url.includes("member-confirmations"))
      return json({
        teamId,
        name: teamName,
        items: [
          {
            id: eventId,
            summary: "新增复核员",
            expiresAt: new Date(Date.now() + 60000).toISOString(),
          },
        ],
      });
    if (url.endsWith("/reject")) return json({ ...decision, rejected: true });
    return undefined;
  };
  await draw(<MemberInbox {...auth} />);
  expect(host.childElementCount).toBe(1);
  expect(host.textContent).not.toContain("新增复核员");
  await click("核对差异");
  await click("拒绝");
  expect(host.childElementCount).toBe(1);
  expect(host.textContent).toContain("新增复核员");
});

it("presents only one actionable proposal at a time and can reach another page", async () => {
  handle = (url) =>
    url.includes("proposals?")
      ? json({
          ...page,
          totalPending: 2,
          ...(url.includes("cursor=")
            ? { items: [{ ...row, id: eventId, title: "另一提案" }] }
            : { nextCursor: "next" }),
        })
      : undefined;
  await draw(<MemberInbox {...auth} />);
  await click("更多待确认提案");
  await click("下一项");
  expect(host.querySelectorAll("article")).toHaveLength(1);
  expect(host.textContent).toContain("另一提案");
  expect(host.textContent).not.toContain(row.title);
});
it("opens the team's frozen diff and audit on the workflow page even without an active workflow", async () => {
  handle = (url) =>
    url.includes("organization-workflows")
      ? json({}, 503)
      : url.includes("/history?")
        ? history()
        : undefined;
  await draw(
    <MemoryRouter>
      <InternalWorkflowPage teamId={teamId} spaceId={space} />
    </MemoryRouter>,
  );
  expect(calls.some((c) => c.url.includes("/history?"))).toBe(false);
  await click("治理提案与审计记录");
  expect(host.textContent).toContain("提案历史");
  expect(host.textContent).toContain("审计详情");
  expect(host.textContent).toContain(eventId);
  expect(calls.some((c) => c.url.includes("proposals?"))).toBe(false);
  await click("查看差异");
  expect(document.body.textContent).toContain("提案全文");
  expect(document.body.textContent).not.toContain("确认生效");
  expect(writes()).toHaveLength(0);
});

it("places single and multiple receipts in the responsive card grid", async () => {
  const other = { ...row, id: eventId };
  handle = (url) => {
    if (url.includes("proposals?")) return json({ ...page, items: [row, other], totalPending: 2 });
    if (url.endsWith("/preview") && url.includes(eventId)) return json({ ...live, id: eventId });
    if (url.endsWith("/confirm"))
      return json(
        url.includes(eventId) ? { ...success, proposalId: eventId, eventId: id } : unverified,
      );
    return undefined;
  };
  await draw();
  await approve();
  const grid = button("只读重查").closest("article")?.parentElement;
  expect(grid?.classList.contains("grid")).toBe(true);
  await approve();
  expect(grid?.querySelectorAll("article")).toHaveLength(2);
  expect(writes()).toHaveLength(2);
});
