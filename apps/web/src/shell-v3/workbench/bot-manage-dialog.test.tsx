// @vitest-environment jsdom
import type { Bot } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { BotSettingsDialog } from "./bot-manage-dialog";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../workspace-context", () => ({
  useWorkspace: () => ({
    refreshDirectory: vi.fn(),
    activeSpaceId: "home",
    data: {
      uid: "u",
      admin: false,
      publicBots: [],
      bots: [{ id: "main", isMain: true }],
      spaces: [{ id: "home", kind: "private", name: "个人" }],
    },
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
vi.mock("./use-insight", () => ({
  useInsight: () => ({ data: undefined, isError: false, refetch: vi.fn() }),
}));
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

async function renderDialog(editable: boolean) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const op = fileOp(url);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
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
              bot={bot}
              open
              editable={editable}
              isMain
              onOpenChange={vi.fn()}
              onSaved={vi.fn()}
            />
          </SpaceRpcProvider>
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
  await act(flush);
}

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
  const dialog = await openSkills();
  await act(flush);
  expect(dialog.querySelector('[data-testid="bot-drive-access"]')).toBeNull();
  expect(dialog.querySelector('[role="combobox"][aria-label$="权限"]')).toBeNull();
  expect(dialog.textContent).not.toContain("空间微盘访问权限");
  expect(dialog.textContent).toContain("技能与权限沿用所属组织或管理员配置，当前仅支持查看。");
  expect(calls.filter((call) => call.op)).toEqual([]);
});
