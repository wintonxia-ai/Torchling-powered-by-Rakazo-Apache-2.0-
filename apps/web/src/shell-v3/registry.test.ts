import { afterEach, expect, it, vi } from "vitest";
import type { Directory } from "./directory";
import { allMemberBots, nativeManager, publicAudience, workingSpaces } from "./directory";
import {
  auxiliary,
  botConversation,
  capabilities,
  files,
  legacyWorkspaceTarget,
  retiredSpaceTarget,
  tasks,
  workspaceRoute,
} from "./registry";
import { isCustomerPath, phaseZero } from "./runtime";
import { settingsPage, settingsRegistry } from "./settings-registry";

afterEach(() => vi.unstubAllEnvs());

it("normalizes only legacy entry points and leaves panels and deep links intact", () => {
  for (const [path, target] of [
    ["/admin", "/w/manage/permissions"],
    ["/admin/access", "/w/manage/permissions"],
    ["/admin/defaults", "/w/manage/permissions"],
    ["/admin/plugins", "/w/manage/permissions"],
    ["/app", "/w/workbench"],
    ["/app/board", "/w/space/board"],
    ["/app/artifacts", "/w/space/artifacts"],
  ] as const) {
    const params = new URLSearchParams("spaceId=home");
    expect(legacyWorkspaceTarget(path, params)).toBe(target);
    expect(legacyWorkspaceTarget(path + "/", params)).toBe(target);
    expect(legacyWorkspaceTarget(target, params)).toBeUndefined();
  }
  for (const path of [
    "/admin/torchling",
    "/app/plans",
    "/app/import",
    "/app/settings",
    "/app/bot",
    "/app/g/group",
    "/app/project/id",
    "/app/public/id",
    "/app/artifacts/id",
    "/app/c/id",
    "/app/x/id",
    "/app?settings=usage",
    "/app?plans",
    "/app?import",
    "/app?skills",
  ]) {
    const url = new URL(path, "http://localhost");
    expect(legacyWorkspaceTarget(url.pathname, url.searchParams)).toBeUndefined();
  }
});

it.each([
  ["/governance/workspaces", "space/workspaces"],
  ["/governance/appointments", "org/appointments"],
  ["/governance/project-trace", "org/project-trace"],
  ["/app?workflows", "tasks/workflows"],
  ["/app?skills", "capability/skills"],
  ["/app?settings=usage", "manage/usage"],
  ["/app?settings=bot-debug&debugWindow=1", "manage/debug"],
  ["/app?enterprise-rules", "org/norms"],
  ["/app/public/bot", "messages"],
  ["/app/artifacts/file", "space/all"],
  ["/admin/torchling", "manage/collaboration"],
  ["/w/manage/project-admins", "manage/collaboration"],
  ["/w/capability?harness", "capability/harness"],
  ["/w/space/ai-org/team", "space/ai-org/team"],
  ["/w/org/templates", "org/bot-templates"],
  ["/w/org/templates/?q=bot", "org/bot-templates"],
  ["/w/mail", "mail"],
  ["/w/schedule?spaceId=demo", "calendar"],
  ["/w/calendar", "calendar"],
  ["/w/drive", "space/drive"],
  ["/w/drive/missing-doc", "space/drive"],
  ["/w/docs", "space/docs"],
  ["/w/docs/nonexistent-qa-948", "space/docs"],
  ["/torchling/docs/nonexistent-qa-948", "space/docs"],
  ["/w/spaces", "space/all"],
  ["/w/spaces/", "space/all"],
  ["/torchling/spaces", "space/all"],
])("resolves %s without adding another navigation root", (path, target) => {
  const url = new URL(path, "http://localhost");
  expect(workspaceRoute(url.pathname, url.searchParams)).toBe(target);
});

it("redirects the retired plural spaces path to the all-spaces matrix", () => {
  expect(retiredSpaceTarget("/w/spaces")).toBe("/w/space/all");
  expect(retiredSpaceTarget("/torchling/spaces/extra")).toBe("/w/space/all");
  expect(retiredSpaceTarget("/w/space/drive")).toBe("/w/space/board");
});

it("retains the Phase 0 embedded entry groups and settings boundary", () => {
  expect(auxiliary.map((item) => item[1])).toEqual([
    "企业规范",
    "Bot 模板",
    "岗位模板",
    "AI 组织模板",
  ]);
  expect(files.map((item) => item[1])).toEqual(["全部文件", "我创建的"]);
  expect(tasks.map((item) => item[1])).toEqual(["任务", "目标管理", "工作流", "决议与评审"]);
  expect(capabilities.map((item) => item[1])).toEqual([
    "技能中心",
    "应用中心",
    "连接电脑与选择本地工具",
  ]);
  expect(settingsRegistry.map((item) => item[1])).toEqual([
    "通用",
    "账户",
    "模型",
    "保管库",
    "记忆",
    "语音",
    "电脑",
  ]);
  expect(settingsPage("models")).toBe("models");
  expect(settingsPage("bot-debug")).toBeNull();
  expect(settingsPage("usage")).toBeNull();
});

it("does not infer an all-member audience from directory visibility or redaction", () => {
  const data: Directory = {
    uid: "owner",
    admin: true,
    people: [],
    bots: [],
    publicBots: [
      { id: "p", name: "项目", scope: "project", allMembers: true },
      { id: "p2", name: "项目", projectId: "pr", audience: "all" },
      { id: "redacted", name: "已隐藏" },
      { id: "visible", name: "本人可见", scope: "public" },
      { id: "own", name: "本人发布" },
      { id: "all", name: "全员", audience: "all" },
      { id: "subset", name: "指定", recipients: ["owner"], scope: "public" },
    ],
    posts: [
      { id: "own", applicant: "owner", recipients: null },
      { id: "redacted", applicant: "other", recipients: null },
    ],
    spaces: [
      { id: "team", name: "团队", kind: "project" },
      { id: "c", name: "公共", kind: "shared" },
    ],
  };
  expect(allMemberBots(data).map((b) => b.id)).toEqual(["own", "all"]);
  expect(workingSpaces(data).map((s) => s.id)).toEqual(["team"]);
  expect(botConversation("a/b", "p 1")).toEqual("/w/messages?bot=a%2Fb&spaceId=p+1");
});

it("requires an explicit audience even for a visible public directory entry", () => {
  const data: Directory = {
    uid: "member",
    admin: false,
    people: [],
    spaces: [],
    bots: [],
    publicBots: [
      { id: "raw", name: "仅名称" },
      { id: "null", name: "未说明空值含义", recipients: null },
      { id: "target", name: "定向", recipients: ["member"], allMembers: true },
      { id: "pr", name: "项目", projectId: "project", allMembers: true },
      { id: "known", name: "全员", allMembers: true },
      { id: "changed", name: "已取消全员", allMembers: false },
      { id: "revoked", name: "配置变更", allMembers: true },
    ],
    posts: [
      { id: "revoked", applicant: "member", recipients: ["one"] },
      { id: "changed", applicant: "member", recipients: null },
    ],
  };
  expect(data.publicBots.map((bot) => publicAudience(data, bot))).toEqual([
    "unknown",
    "unknown",
    "restricted",
    "restricted",
    "all",
    "restricted",
    "restricted",
  ]);
  expect(allMemberBots(data).map((bot) => bot.id)).toEqual(["known"]);
});

it("does not merge the project grant with native space access", () => {
  const t47 = { manager: false, isProjectAdmin: true };
  expect(nativeManager(t47)).toBe(false);
  expect(nativeManager({ manager: true, nativeManager: false })).toBe(false);
  expect(nativeManager({ manager: true })).toBe(true);
});

it("keeps customer entry and both execution paths closed", () => {
  expect(phaseZero).toEqual({
    customerPortal: false,
    botWorkDelivery: false,
    orcaLocalHost: false,
    remoteGatewayHost: false,
  });
  expect(isCustomerPath("/portal/customer/a")).toBe(true);
  expect(isCustomerPath("/portal/customers")).toBe(false);
});

it("returns to messages after sign-in while honoring an approved destination", async () => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
  vi.stubEnv("VITE_TORCHLING_ISOLATED_GOVERNANCE", "1");
  vi.resetModules();
  const { signedInHome, signInNext, newAccountDestination } = await import(
    "../lib/auth/sign-in-next"
  );
  expect(signedInHome).toBe("/w/messages");
  const { shellOverlaySearch } = await import("../pages/shell/shell-overlay-url");
  expect(shellOverlaySearch(new URLSearchParams("spaceId=team&other=x"))).toBe("?spaceId=team");
  expect(newAccountDestination(null)).toBe("/w/messages");
  for (const target of [
    "/w/messages?bot=a",
    "/w/space/ai-org/t",
    "/governance/workspaces",
    "/app/project/p",
    "/admin/torchling",
  ]) {
    expect(signInNext(target)).toBe(target);
    expect(newAccountDestination(signInNext(target))).toBe(target);
  }
  expect(signInNext("//example.invalid")).toBeNull();
  expect(signInNext("/w/../../elsewhere")).toBeNull();
});
