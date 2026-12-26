// @vitest-environment jsdom
import type { Bot } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { toast } from "@rakazo/ui-web";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import type { Directory } from "../directory";
import { BotSettingsDialog } from "./bot-manage-dialog";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
let directory: Directory;
const refreshDirectory = vi.fn();
vi.mock("../workspace-context", () => ({
  useWorkspace: () => ({
    refreshDirectory,
    activeSpaceId: "home",
    data: directory,
  }),
}));
vi.mock("../../pages/role-workbench/BotSkillControlPanel", () => ({
  BotSkillControlPanel: ({ embeddedInWorkbench }: { embeddedInWorkbench?: boolean }) => (
    <p data-testid="bot-skill-control" data-embedded={embeddedInWorkbench ? "true" : "false"}>
      技能槽
    </p>
  ),
}));
vi.mock("../../pages/role-workbench/capability-details", () => ({
  BotApps: () => <p>应用连接</p>,
}));
vi.mock("../../pages/torchling/permissions/GrokOrgPermissionsPanel", () => ({
  HarnessControls: () => <p>终端权限</p>,
}));
vi.mock("../../components/settings/ApprovalRulesSettings", () => ({
  ApprovalRulesSettings: () => <p>工具级审批规则</p>,
}));
vi.mock("../../pages/shell/bots/instruction-settings", () => ({
  InstructionSettings: () => <p>个人偏好</p>,
}));
vi.mock("../../components/voice/BotVoiceCard", () => ({
  BotVoiceCard: () => <p>对话声音</p>,
}));
vi.mock("./BotMemoryListCard", () => ({
  BotMemoryListCard: () => <p>长期记忆</p>,
}));
const runtime = vi.hoisted(() => ({
  data: { spaceId: "home", data: { owned: true, rules: [], audit: {} } },
  revoked: false,
  isError: false,
  refetch: vi.fn(),
}));
vi.mock("./use-insight", () => ({ useInsight: () => runtime }));
vi.mock("./public-bot-details", () => ({
  extractPublicBotSkills: () => [],
  usePublicBotComposerSkills: () => undefined,
}));

const bot = {
  id: "main",
  color: "gray",
  spaceId: "home",
  threadId: "t",
  name: "私人主助手",
  description: "",
  instructions: "",
  updatedAt: "2026-12-26T00:00:00Z",
  createdAt: "2026-12-14T00:00:00Z",
} as Bot;

const catalog = {
  uid: "u",
  org: "org",
  createCompany: false,
  spaces: [
    {
      id: "disk-private",
      name: "私人微盘",
      kind: "private",
      permission: "manage",
      authority: true,
      owner_access: true,
      native: "home",
      used: 0,
      quota: 1,
    },
  ],
};
const roster = {
  uid: "u",
  spaces: [
    {
      id: "home",
      name: "个人",
      kind: "private",
      humans: [],
      bots: [
        {
          id: "main",
          name: "私人主助手",
          status: "idle",
          category: "main",
          duties: "",
          eligible: true,
        },
      ],
    },
  ],
};

let root: ReturnType<typeof createQueryRoot>, host: HTMLDivElement;
let memberRole: "access" | "manage" | null = null;
const calls: { op: string; body: Record<string, unknown> }[] = [];
const other = { id: "other", name: "旧助手", identityClass: "personal_external" } as const;
let identityResponse: () => Response;

function fileOp(url: string) {
  const match = url.match(/\/api\/v1\/torchling\/file-spaces\/([^/?]+)/u);
  return match?.[1] ?? "";
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  memberRole = null;
  runtime.revoked = false;
  runtime.data.data.owned = true;
  directory = {
    uid: "u",
    admin: false,
    people: [{ id: "u", name: "本人", externalBot: null }],
    publicBots: [],
    bots: [
      { id: bot.id, name: bot.name, isMain: true },
      { ...other, isMain: false },
    ],
    spaces: [{ id: "home", kind: "private", name: "个人" }],
  };
  identityResponse = () => Response.json({ ok: true, version: 2 });
  refreshDirectory.mockReset();
  calls.length = 0;
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  root.queryClient.clear();
  vi.unstubAllGlobals();
});

async function renderDialog(
  editable: boolean,
  selected = bot,
  options: Pick<ComponentProps<typeof BotSettingsDialog>, "teamId" | "focus"> = {},
  onSaved = vi.fn(),
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const op = fileOp(url);
      if (url.startsWith("/api/v1/torchling/stage-a/modes/"))
        return Response.json({ mode: { presets: [], value: {} } });
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      if (url === "/api/v1/torchling/workspaces" && init?.method === "POST") {
        calls.push({ op: "identity", body });
        return identityResponse();
      }
      if (op) calls.push({ op, body });
      if (!editable && op) {
        return new Response(JSON.stringify({ error: "无权访问" }), { status: 403 });
      }
      if (op === "catalog") return Response.json(catalog);
      if (op === "overview") return Response.json(roster);
      if (op === "members") {
        return Response.json({
          targets: [
            {
              id: "main",
              name: "私人主助手",
              kind: "bot",
              role: memberRole,
              officer: false,
            },
          ],
        });
      }
      if (op === "grant") {
        memberRole = body.role === "revoke" ? null : (body.role as "access" | "manage");
        return Response.json({ ok: true });
      }
      return Response.json({ json: { ...bot, instructionHistory: [] } });
    }),
  );
  await act(async () =>
    root.render(
      <QueryUserProvider value="u">
        <MemoryRouter>
          <SpaceRpcProvider spaceId="home">
            <BotSettingsDialog
              bot={selected}
              open
              editable={editable}
              isMain
              onOpenChange={vi.fn()}
              onSaved={onSaved}
              {...options}
            />
          </SpaceRpcProvider>
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
  await act(flush);
}

const identityWrites = () => calls.filter(({ op }) => op === "identity").map(({ body }) => body);
function action(label: string) {
  return [...document.querySelectorAll("button")].find((button) => button.textContent === label);
}
async function press(label: string) {
  await act(async () => {
    action(label)!.click();
    await flush();
  });
}

it("requires an explicit unbind of the current assistant and a separate bind after directory refresh", async () => {
  directory.people[0]!.externalBot = other;
  const invalidate = vi.spyOn(root.queryClient, "invalidateQueries");
  await renderDialog(true);
  expect(action("绑定对外身份")).toBeUndefined();
  await press("换绑对外身份");
  const dialog = document.querySelector('[role="alertdialog"]')!;
  expect(dialog.textContent).toContain("先解绑再绑定");
  expect(dialog.textContent).toContain(other.name);
  expect(dialog.textContent).toContain(bot.name);
  expect(identityWrites()).toEqual([]);
  await press("确认解绑");
  expect(identityWrites()).toEqual([{ action: "unbindExternalBot", bot: "other" }]);
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["torchling", "directory", "u"] });
  expect(action("绑定对外身份")).toBeUndefined();
  directory.people[0]!.externalBot = null;
  await renderDialog(true);
  await press("绑定对外身份");
  expect(identityWrites()).toHaveLength(1);
  await press("确认绑定");
  expect(identityWrites()).toEqual([
    { action: "unbindExternalBot", bot: "other" },
    { action: "bindExternalBot", bot: "main" },
  ]);
  directory.people[0]!.externalBot = { ...other, id: bot.id, name: bot.name };
  await renderDialog(true);
  expect(document.body.textContent).toContain("个人对外身份 Bot");
  await press("解绑对外身份");
  await press("确认解绑");
  expect(identityWrites().at(-1)).toEqual({ action: "unbindExternalBot", bot: "main" });
});

it("closes a pending unbind when a fresh directory names a different assistant", async () => {
  directory.people[0]!.externalBot = other;
  await renderDialog(true);
  await press("换绑对外身份");
  directory.people[0]!.externalBot = { ...other, id: bot.id, name: bot.name };
  await renderDialog(true);
  expect(action("确认解绑")).toBeUndefined();
  expect(identityWrites()).toEqual([]);
});

it.each([
  [409, {}],
  [400, { code: "P0409" }],
] as const)(
  "explains a conflicting binding (%i) without retrying or replacing it",
  async (status, body) => {
    const warn = vi.spyOn(toast, "error").mockReturnValue("toast");
    identityResponse = () =>
      status === 409 ? new Response(null, { status }) : Response.json(body, { status });
    await renderDialog(true);
    await press("绑定对外身份");
    await press("确认绑定");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("先解绑再绑定"));
    expect(refreshDirectory).toHaveBeenCalledOnce();
    expect(identityWrites()).toEqual([{ action: "bindExternalBot", bot: "main" }]);
  },
);

it.each([401, 403])("withdraws identity actions on a %i refusal", async (status) => {
  vi.spyOn(toast, "error").mockReturnValue("toast");
  identityResponse = () => new Response(null, { status });
  await renderDialog(true);
  await press("绑定对外身份");
  await press("确认绑定");
  expect(action("绑定对外身份")).toBeUndefined();
  expect(identityWrites()).toHaveLength(1);
});

it.each(["public", "project", "foreign", "archived", "other account"])(
  "hides all identity controls for a %s bot even with an editable flag",
  async (kind) => {
    if (kind === "public") directory.publicBots = [{ id: bot.id, name: bot.name }];
    if (kind === "project") directory.spaces[0]!.kind = "project";
    if (kind === "foreign") directory.bots = [];
    if (kind === "other account") directory.uid = directory.people[0]!.id = "someone-else";
    await renderDialog(true, kind === "archived" ? { ...bot, archivedAt: bot.updatedAt } : bot);
    expect(document.body.textContent).not.toContain("对外身份");
    expect(identityWrites()).toEqual([]);
  },
);

const personalBot = { ...bot, parentBotId: null, archivedAt: null, dailyCheckIns: false };

it("lets an owner enable daily check-ins from the runtime tab and forwards the saved bot", async () => {
  const saved = vi.fn();
  await renderDialog(true, personalBot, { focus: { uid: directory.uid, bot: bot.id } }, saved);
  await press("运行与规范");
  const toggle = document.querySelector<HTMLElement>('[role="switch"]')!;
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  const updated = { ...personalBot, dailyCheckIns: true };
  const send = vi.fn().mockResolvedValue(Response.json({ json: updated }));
  vi.stubGlobal("fetch", send);
  await act(async () => toggle.click());
  const [request] = send.mock.calls[0]!;
  expect((await request.json()).json).toEqual({ botId: bot.id, dailyCheckIns: true });
  expect(saved).toHaveBeenCalledExactlyOnceWith(updated);
});

it.each([401, 403])("rolls back a %i refusal without publishing a saved bot", async (status) => {
  vi.spyOn(toast, "error").mockReturnValue("toast");
  const saved = vi.fn();
  await renderDialog(true, personalBot, {}, saved);
  await press("运行与规范");
  const toggle = document.querySelector<HTMLElement>('[role="switch"]')!;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ code: "FORBIDDEN" }, { status })),
  );
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(saved).not.toHaveBeenCalled();
});

it.each([
  "public",
  "project",
  "project focus",
  "revoked",
  "not owned",
  "ai-organization",
  "team",
  "service",
  "assignment",
  "restricted",
  "wrong owner",
  "wrong bot",
  "read only",
])("does not offer daily check-ins to a %s target", async (kind) => {
  if (kind === "public") directory.publicBots = [{ id: bot.id, name: bot.name }];
  if (kind === "project" || kind === "ai-organization") directory.spaces[0]!.kind = kind;
  runtime.revoked = kind === "revoked";
  runtime.data.data.owned = kind !== "not owned";
  await renderDialog(kind !== "read only", personalBot, {
    teamId: kind === "team" ? "team" : null,
    focus: {
      uid: kind === "wrong owner" ? "other" : directory.uid,
      bot: kind === "wrong bot" ? "other" : bot.id,
      assignment: kind === "assignment" ? "assigned" : undefined,
      project: kind === "project focus" ? "project" : undefined,
      service: kind === "service",
      restricted: kind === "restricted",
    },
  });
  await press("运行与规范");
  expect(document.body.textContent).not.toContain("每日主动卡点巡检");
  expect(document.querySelector('[role="switch"]')).toBeNull();
});

async function openSkills() {
  const dialog = document.querySelector<HTMLElement>('[data-testid="bot-settings-dialog"]')!;
  const tab = [...dialog.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    (node) => node.textContent === "技能与权限",
  )!;
  await act(async () => {
    tab.click();
    await flush();
  });
  return dialog;
}

it("lets the personal main assistant grant manage-file access from the skills tab", async () => {
  await renderDialog(true);
  const dialog = await openSkills();
  expect(
    dialog.querySelector('[data-testid="bot-skill-control"]')?.getAttribute("data-embedded"),
  ).toBe("true");
  await vi.waitFor(() => {
    expect(dialog.querySelector('[data-testid="bot-drive-access"]')).toBeTruthy();
    expect(dialog.textContent).toContain("空间微盘访问权限");
    expect(dialog.textContent).toContain("选择「管理文件」");
  });
  const trigger = await vi.waitFor(() => {
    const node = dialog.querySelector<HTMLElement>('[role="combobox"][aria-label$="权限"]');
    expect(node).toBeTruthy();
    expect(node?.hasAttribute("disabled") || node?.getAttribute("aria-disabled") === "true").toBe(
      false,
    );
    return node!;
  });
  await act(async () => trigger.click());
  const option = await vi.waitFor(() => {
    const node = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (item) => item.textContent === "管理文件",
    );
    expect(node).toBeTruthy();
    return node!;
  });
  await act(async () => {
    option.click();
    await flush();
  });
  await vi.waitFor(() => {
    expect(calls.some((call) => call.op === "grant" && call.body.role === "manage")).toBe(true);
  });
  expect(calls.find((call) => call.op === "grant")?.body).toMatchObject({
    space: "disk-private",
    subject: "main",
    type: "bot",
    role: "manage",
  });
});

it("does not render drive write controls or send file-space requests for a read-only bot", async () => {
  await renderDialog(false);
  expect(document.body.textContent).not.toContain("对外身份");
  const dialog = await openSkills();
  await act(flush);
  expect(dialog.querySelector('[data-testid="bot-drive-access"]')).toBeNull();
  expect(dialog.querySelector('[role="combobox"][aria-label$="权限"]')).toBeNull();
  expect(dialog.textContent).not.toContain("空间微盘访问权限");
  expect(dialog.textContent).toContain("技能与权限沿用所属组织或管理员配置，当前仅支持查看。");
  expect(calls.filter((call) => call.op)).toEqual([]);
});
