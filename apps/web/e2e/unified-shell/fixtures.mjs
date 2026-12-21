import { connectedFixture } from "./connected.mjs";

// All values are synthetic. Never forward API or RPC traffic to Vite's proxies.
const people = [
  { id: "ta", name: "林清" },
  { id: "tb", name: "周辰" },
  { id: "tc", name: "方晓" },
];
const createdAt = "2026-12-12T03:10:00Z";
const bots = [
  {
    id: "personal",
    name: "私人助理",
    spaceId: "home",
    isMain: true,
    color: "#aa8800",
    title: "",
    description: "个人事务与工作安排",
    instructions: "",
    pinned: true,
    threadId: "t1",
    status: "idle",
    preview: "本周进展已整理",
    updatedAt: createdAt,
    createdAt,
    computerMode: "off",
    disabledBuiltinTools: [],
  },
];
const space = {
  id: "home",
  name: "私人工作空间",
  personalVault: true,
  bots,
  kind: "private",
  groups: [],
};
const group = {
  groupId: "group",
  threadId: "th",
  name: "产品协同群",
  active: true,
  role: "member",
  cursor: { readSeq: 0, pinned: false, muted: false },
  unread: 3,
};
const report = {
  id: "report",
  name: "模拟计划.txt",
  botId: null,
  runId: null,
  groupId: null,
  version: 1,
  description: null,
  mimeType: "text/plain",
  size: 14,
  createdAt,
};
const marked = { id: "allbot", name: "企业知识助手", allMembers: true };

export async function isolate(ctx, origin, record, role) {
  const admin = role === "admin";
  const isProjectAdmin = role === "t47";
  const state = { denied: false, minimal: false, file: report };
  const spaces = [
    space,
    { id: "pr", name: "产品开发", kind: "project", manager: isProjectAdmin, nativeManager: false },
    {
      id: "company",
      kind: "shared",
      name: "企业公共空间",
      privateBotChats: true,
      canRename: admin,
    },
    { id: "team", kind: "ai-organization", name: "产品设计组" },
  ].map((s) => ({ groups: [], botSections: [], bots: [], ...s }));
  const directory = {
    uid: "ta",
    people,
    bots,
    spaces,
    requests: [],
    posts: [],
    projects: [],
    admin,
    isProjectAdmin,
  };
  const me = {
    userId: "ta",
    spaceId: "home",
    name: "林清",
    email: "tester@example.invalid",
    isAdmin: admin,
    isDeploymentOwner: false,
    needsModel: false,
    defaultProvider: null,
    defaultModel: null,
    hostCredentialProvider: null,
    hostCredentialSource: null,
    computerHost: null,
    labsAvailable: [],
    onboardingComplete: true,
    timezone: "Asia/Shanghai",
    chatPreferences: {},
    computerSettingsEnabled: false,
  };
  // Retain StrictMode's aborted attempts alongside the completed reads.
  const traces = new WeakMap();
  ctx.on("requestfailed", (request) => {
    const entry = traces.get(request);
    if (entry) entry.failure = request.failure()?.errorText;
  });
  await ctx.route("**/*", async (route) => {
    const request = route.request();
    const u = new URL(request.url());
    const path = u.pathname;
    if (u.origin !== origin || path.startsWith("/openhands-access")) {
      record.blocked++;
      return route.abort();
    }
    if (!/^\/(api|rpc)\b/.test(path)) return route.continue();
    const spaceId = request.headers()["x-rakazo-space-id"] || "home";
    const entry = { path, method: request.method(), spaceId };
    traces.set(request, entry);
    if (request.failure()) entry.failure = request.failure().errorText;
    if (path.endsWith("/calendar"))
      entry.range = `${u.searchParams.get("from")}/${u.searchParams.get("to")}`;
    record.requests.push(entry);
    const send = (json, status = 200) => {
      entry.status = status;
      return route.fulfill({ json, status });
    };
    const refuse = () =>
      send({ json: { code: "FORBIDDEN", status: 403, defined: false, message: "模拟撤权" } }, 403);
    if (path.endsWith("/get-session"))
      return send({
        user: { id: "ta", name: "林清", email: me.email },
        session: { id: "offline", userId: "ta", createdAt },
      });
    if (path.endsWith("/capabilities")) return send({ billing: false, providers: [] });
    if (path.endsWith("/org/tree") || path.endsWith("/org/design")) {
      const design = path.endsWith("/design");
      entry.boundSpace = request.headers()["x-rakazo-space-id"] ?? null;
      if (entry.boundSpace !== "home" || (design && !admin)) return refuse();
      return send({
        mode: design ? "design" : "readonly",
        tabs: ["enterprise", "ai-orgs", "roles"],
        nodes: [
          { id: "root", parentId: null, kind: "enterprise", name: "模拟企业" },
          { id: "tb", parentId: "root", kind: "human", name: "周辰" },
          { id: "design", parentId: "root", kind: "aiOrg", name: "设计协作组" },
          { id: "bot", parentId: "design", kind: "bot", name: "设计助手" },
          { id: "position", parentId: "bot", kind: "position", name: "设计评审" },
        ],
        ...(design ? { teams: [] } : {}),
      });
    }
    if (path.endsWith("/workspaces"))
      return send({
        ...directory,
        publicBots: state.minimal
          ? [{ id: "unknown", name: "未标记助手" }]
          : [
              marked,
              { id: "unknown", name: "未标记助手" },
              { id: "direct", name: "定向助手", recipients: ["ta"] },
              { id: "projectbot", name: "项目助理", scope: "project", projectId: "pr" },
            ],
      });
    if (path.endsWith("/project-admins/me")) return send({ isProjectAdmin });
    if (path.endsWith("/projects")) return send({ projects: [] });
    if (path.endsWith("/dialogues"))
      return send({
        uid: "ta",
        items: [
          { id: "tb", createdAt, summary: "本周复盘安排在周五下午", pinned: true },
          { id: "tc", createdAt, summary: "材料已整理完成", unread: 2 },
        ],
      });
    if (path.includes("/dialogues/"))
      return send({
        messages: [
          { id: "1", mine: false, createdAt, body: "本周复盘安排在周五下午" },
          {
            id: "2",
            mine: true,
            createdAt,
            body: "收到，会议资料如下\n/app/artifacts/report?spaceId=home",
          },
        ],
      });
    if (path.endsWith("/groups"))
      return send({ me: people[0], space, items: [group], invitations: [] });
    if (path.endsWith("/groups/group"))
      return send({
        me: people[0],
        space,
        group,
        members: people.map((p, i) => ({
          ...p,
          kind: "human",
          role: "member",
          participantId: `p${i}`,
        })),
        pending: [],
        permissions: {
          canSend: true,
          canInviteHuman: false,
          canManage: false,
          canSetRole: false,
          canLeave: true,
        },
      });
    if (path.endsWith("/groups/group/options"))
      return send({
        humans: people,
        bots: [{ ...marked, botKind: "public" }],
        ownPrivateBots: [],
        shares: [],
      });
    if (path.endsWith("/groups/group/messages")) return send({ items: [], nextBeforeSeq: null });
    if (path.endsWith("/devices"))
      return send({
        space,
        devices: [],
        bots: [],
        runtime: { enabled: false, reason: "UNVERIFIED_RUNTIME" },
      });
    if (path.endsWith("/work"))
      return send({
        me: people[0],
        space,
        items: [
          {
            id: "task1",
            title: "复核需求清单",
            state: "open",
            leadBot: bots[0],
            creator: people[0],
            reviewer: people[1],
            updatedAt: createdAt,
          },
        ],
      });
    if (path.endsWith("/workflow-drafts"))
      return send({ items: [{ id: "draft", name: "演示草稿", category: "设计", revision: 2 }] });
    if (path.endsWith("/skill-center")) return send({ items: [], canReview: admin });
    if (path.endsWith("/bot-debug"))
      return admin
        ? send({
            allowed: true,
            canView: true,
            canExport: false,
            conversations: [],
            captureUntil: null,
          })
        : refuse();
    if (path.endsWith("/router"))
      return admin
        ? send({
            config: { base: null, revision: 1, version: "1" },
            models: [],
            versions: [],
            candidates: [],
          })
        : refuse();
    if (path.endsWith("/enterprise-standards"))
      return send({
        publication: {
          version: "1",
          revision: 1,
          content: "模拟企业规范",
          publisher: "合规组",
          publishedAt: createdAt,
        },
      });
    if (path.endsWith("/positions")) return send({ proposals: [], canPublish: admin });
    if (path.endsWith("/ai-organizations"))
      return send({
        items: [],
        templates: [
          { id: "BOT-002", name: "协调员", role: "模拟组织协调", skills: [], workflow: [] },
        ],
      });
    if (path.endsWith("/appointments"))
      return send({ subjects: [], positions: [], requests: [], next: null });
    if (path.startsWith("/api/v1/torchling/connected/")) return send(connectedFixture(u));
    if (state.fileStatus && path.includes("/private-chat/files"))
      return send({ error: "模拟文件不可用" }, state.fileStatus);
    if (path.endsWith("/private-chat"))
      return state.denied
        ? refuse()
        : send({
            canSend: true,
            turns: [{ id: "one", text: "模拟旧内容", state: "done", answer: "模拟答复" }],
            guide: { canEdit: admin, color: "#667755", description: "演示", revision: 1 },
            representative: false,
            reviewer: false,
          });
    if (path.endsWith("/files"))
      return state.denied
        ? refuse()
        : send({ files: [{ id: "1", name: "排期.pdf", bytes: 170, createdAt }] });
    if (path.startsWith("/rpc/")) {
      const rpc = path.slice(5);
      if (rpc.includes("subscribe") || (state.denied && rpc.startsWith("artifacts/")))
        return refuse();
      const file = state.file;
      const data = {
        me: { ...me, spaceId },
        bootstrap: {
          me: { ...me, spaceId },
          bots,
          spaces,
          groups: [],
          botSections: [],
          thread: {
            threadId: "t1",
            botId: "personal",
            messages: [],
            run: null,
            cursor: 0,
            olderCursor: null,
          },
        },
        "bots/list": bots,
        "bots/templates": [
          {
            id: "offline",
            name: "模拟团队助手",
            summary: "协助梳理工作安排",
            sample: "本周进展",
            apps: [],
            skills: [],
            routines: [],
            instructions: "模拟指引",
          },
        ],
        "spaces/list": { spaces },
        "groups/list": [],
        "notifications/list": [],
        "organizations/list": {
          organizations: [
            {
              id: "tenant",
              name: "模拟组织",
              spaceIds: ["home"],
              role: admin ? "admin" : "member",
            },
          ],
        },
        "marketplace/catalog": { entries: [], unavailableRegistries: [] },
        "models/credentials": [],
        "models/role": { primary: null, backups: [] },
        "autoReview/get": {
          mode: "ask",
          enabled: false,
          skipApprovals: false,
          checkerAvailable: true,
        },
        "models/forRole": [],
        "models/deployment/get": { providers: [], keySaved: false, provider: null, modelId: null },
        "models/media": {
          image: { options: [], selected: null },
          video: { options: [], selected: null },
        },
        "usage/breakdown": {
          range: "30d",
          bots: [],
          modelOptions: [],
          totals: {
            runs: 0,
            modelCalls: 0,
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            costUsd: 0,
          },
          models: [],
          routines: [],
          overTimeUnit: "day",
          overTime: [],
        },
        "artifacts/listSpace": { items: [file], nextCursor: null },
        "artifacts/listVersions": [file],
        "artifacts/getById": {
          ...file,
          contentBase64: file.contentBase64 ?? Buffer.from("offline-report").toString("base64"),
        },
      }[rpc];
      if (data != null) return send({ json: data });
      if (rpc.endsWith("/list") || rpc.endsWith("/catalog")) return send({ json: [] });
    }
    return send({}, 404);
  });
  return state;
}
