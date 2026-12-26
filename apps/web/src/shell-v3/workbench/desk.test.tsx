// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import type { Directory } from "../directory";
import { Workbench } from "./desk";
import type { Card, Roster } from "./target";

const workspaceState = vi.hoisted(() => ({
  data: {
    uid: "employee",
    admin: false,
    spaces: [],
    people: [],
    bots: [],
    publicBots: [],
    posts: [],
  } as Directory,
  activeSpaceId: "home" as string | null,
}));

const serviceStatusState = vi.hoisted(() => ({
  states: new Map<string, "active" | "retired" | "suspended" | "revoked">(),
  overview: { isLoading: false, isError: false, isEnabled: false, refetch: vi.fn() },
}));

vi.mock("../workspace-context", () => ({
  useWorkspace: () => ({
    data: workspaceState.data,
    activeSpaceId: workspaceState.activeSpaceId,
  }),
}));

vi.mock("../service-status", () => ({
  useServiceStatus: () => ({
    states: serviceStatusState.states,
    overview: serviceStatusState.overview,
  }),
}));

vi.mock("../../pages/shell/chat/CompanyPrivateChat", () => ({
  CompanyPrivateChat: ({
    bot,
    name,
    headerActions,
    projectId,
  }: {
    bot: string;
    name: string;
    headerActions?: React.ReactNode;
    projectId?: string;
  }) => (
    <div
      data-testid="mock-company-private-chat"
      data-bot-id={bot}
      data-project-id={projectId ?? ""}
    >
      <span>{name}</span>
      {headerActions}
    </div>
  ),
}));

vi.mock("./public-bot-details", () => ({
  PublicBotWorkbenchRail: ({ bot, name }: { bot: string; name: string }) => (
    <div data-testid="mock-public-bot-rail" data-bot-id={bot}>
      <span data-testid="public-bot-detail-name">{name}</span>
      公共 Bot 活台账
    </div>
  ),
  PublicBotManageDialog: () => null,
}));

vi.mock("./supervision", () => ({
  Supervision: ({ assignment, card }: { assignment: string; card: Card }) => (
    <div data-testid="mock-supervision" data-assignment={assignment} data-bot-id={card.botId}>
      {card.name}
    </div>
  ),
}));

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="location-probe">{loc.pathname + loc.search}</output>;
}

function makeCard(overrides: Partial<Card> & Pick<Card, "botId" | "name">): Card {
  return {
    mode: "private",
    spaceId: "home",
    serviceSpaceId: null,
    assignmentId: null,
    teamId: null,
    label: "私人主 Bot",
    workspace: "私人空间",
    leader: true,
    color: "blue",
    avatarSet: "rakazo",
    shape: null,
    avatarUrl: null,
    lastVisibleActivityAt: null,
    preview: "",
    unread: 0,
    ...overrides,
  };
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Workbench collapsible enterprise public bots", () => {
  let el: HTMLDivElement;
  let root: ReturnType<typeof createQueryRoot>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    workspaceState.data = {
      uid: "employee",
      admin: false,
      spaces: [{ id: "home", kind: "private", name: "私人空间" }],
      people: [],
      bots: [],
      publicBots: [],
      posts: [],
    };
    workspaceState.activeSpaceId = "home";
    serviceStatusState.states = new Map();
    serviceStatusState.overview = {
      isLoading: false,
      isError: false,
      isEnabled: false,
      refetch: vi.fn(),
    };
    el = document.body.appendChild(document.createElement("div"));
    root = createQueryRoot(el);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    root.queryClient.clear();
    el.remove();
    vi.unstubAllGlobals();
  });

  async function mount(roster: Roster, initialEntry = "/w/workbench") {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(roster)),
    );
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={[initialEntry]}>
          <LocationProbe />
          <Workbench renderChat={() => <div data-testid="private-chat">私人对话</div>} />
        </MemoryRouter>,
      ),
    );
  }

  it("removes the /w/space/company jump button, hides the public group when 0 active public bots exist, and shows fallback links", async () => {
    await mount({ uid: "employee", personal: [], supervision: [], organizations: [] });
    await act(async () =>
      vi.waitFor(() =>
        expect(el.querySelector('a[href="/w/messages"]')?.textContent).toBe("加入团队协作"),
      ),
    );
    expect(el.querySelector('aside a[href="/w/space/company"]')).toBeNull();
    expect(el.querySelector('[data-testid="public-bots-group"]')).toBeNull();
    expect(el.querySelector('a[href="/w/tasks"]')?.textContent).toContain("选择空间");
    expect(el.querySelector('a[href*="mode=create"]')).toBeNull();
    expect(el.querySelector('[data-testid="space-tasks"]')).toBeNull();
    expect(el.querySelector('button[aria-label="在当前空间新建任务"]')).toBeNull();
  });

  it.each([
    { role: "admin", admin: true, detailTestId: "mock-public-bot-rail" },
    { role: "member", admin: false, detailTestId: "mock-public-bot-rail" },
  ])(
    "shows active public bots for $role when supervision is empty, filters out retired/suspended bots, toggles collapse in place, and opens CompanyPrivateChat in place",
    async ({ admin, detailTestId }) => {
      workspaceState.data = {
        uid: "xwt",
        admin,
        spaces: [{ id: "home", kind: "private", name: "私人空间" }],
        people: [],
        bots: [{ id: "priv-1", name: "Torchling · xwt", isMain: true }],
        publicBots: [
          { id: "pub-1", name: "NexusOne 企业空间综合副驾" },
          { id: "pub-2", name: "停车租赁审核岗" },
          { id: "pub-retired", name: "[QA-TEST] 统筹参谋公共岗" },
          { id: "pub-suspended", name: "已暂停公共岗" },
        ],
        posts: [],
      };
      serviceStatusState.states = new Map([
        ["pub-1", "active"],
        ["pub-2", "active"],
        ["pub-retired", "retired"],
        ["pub-suspended", "suspended"],
      ]);
      await mount({
        uid: "xwt",
        personal: [makeCard({ botId: "priv-1", name: "Torchling · xwt" })],
        supervision: [],
        organizations: [],
      });

      await act(async () =>
        vi.waitFor(() =>
          expect(el.querySelector('[data-testid="public-bots-group"]')).toBeTruthy(),
        ),
      );

      expect(el.querySelector('aside a[href="/w/space/company"]')).toBeNull();
      const group = el.querySelector<HTMLElement>('[data-testid="public-bots-group"]')!;
      expect(group.querySelector('[data-testid="public-bots-count"]')?.textContent).toBe("2");
      expect(group.textContent).toContain("NexusOne 企业空间综合副驾");
      expect(group.textContent).toContain("停车租赁审核岗");
      expect(group.textContent).not.toContain("[QA-TEST] 统筹参谋公共岗");
      expect(group.textContent).not.toContain("已暂停公共岗");

      const headerBtn = group.querySelector("button")!;
      expect(headerBtn.getAttribute("aria-expanded")).toBe("true");
      await act(async () => headerBtn.click());
      expect(headerBtn.getAttribute("aria-expanded")).toBe("false");
      expect(group.querySelectorAll("[data-bot]")).toHaveLength(0);
      expect(el.querySelector('[data-testid="location-probe"]')?.textContent).toBe("/w/workbench");

      await act(async () => headerBtn.click());
      expect(headerBtn.getAttribute("aria-expanded")).toBe("true");
      expect(group.querySelectorAll("[data-bot]")).toHaveLength(2);

      const botLink = group.querySelector<HTMLAnchorElement>('[data-bot="pub-1"]')!;
      await act(async () => botLink.click());
      expect(el.querySelector('[data-testid="location-probe"]')?.textContent).toBe(
        "/w/workbench?publicBot=pub-1",
      );
      expect(
        el.querySelector('[data-testid="mock-company-private-chat"]')?.getAttribute("data-bot-id"),
      ).toBe("pub-1");
      expect(el.querySelector(`[data-testid="${detailTestId}"]`)?.getAttribute("data-bot-id")).toBe(
        "pub-1",
      );
      expect(el.querySelector('[data-testid="private-chat"]')).toBeNull();
    },
  );

  it("deduplicates overlapping supervision and publicBots by botId while preserving the supervision badge and route", async () => {
    workspaceState.data = {
      uid: "ding",
      admin: false,
      spaces: [{ id: "home", kind: "private", name: "私人空间" }],
      people: [],
      bots: [],
      publicBots: [
        { id: "pub-1", name: "停车租赁审核岗" },
        { id: "pub-2", name: "商用充电问答助手" },
      ],
      posts: [],
    };
    serviceStatusState.states = new Map([
      ["pub-1", "active"],
      ["pub-2", "active"],
    ]);
    await mount({
      uid: "ding",
      personal: [],
      supervision: [
        makeCard({
          mode: "supervision",
          botId: "pub-1",
          name: "停车租赁审核岗",
          assignmentId: "assign-pub-1",
          spaceId: "res-1",
          business: "shared-1",
          workspace: "共享空间",
          label: "公共岗",
          leader: false,
        }),
      ],
      organizations: [],
    });

    await act(async () =>
      vi.waitFor(() => expect(el.querySelector('[data-testid="public-bots-group"]')).toBeTruthy()),
    );

    const pub1Links = el.querySelectorAll<HTMLAnchorElement>('aside [data-bot="pub-1"]');
    expect(pub1Links).toHaveLength(1);
    expect(pub1Links[0]?.getAttribute("href")).toBe("/w/workbench/supervision/assign-pub-1");
    expect(pub1Links[0]?.querySelector('[data-testid="supervision-badge"]')?.textContent).toBe(
      "监管",
    );

    const pub2Links = el.querySelectorAll<HTMLAnchorElement>('aside [data-bot="pub-2"]');
    expect(pub2Links).toHaveLength(1);
    expect(pub2Links[0]?.getAttribute("href")).toBe("/w/workbench?publicBot=pub-2");
    expect(pub2Links[0]?.querySelector('[data-testid="supervision-badge"]')).toBeNull();
  });

  it("drops stale owned seats after a fresh load without their AI organization space", async () => {
    workspaceState.data.spaces = [
      { id: "home", kind: "private", name: "私人空间" },
      { id: "current", kind: "ai-organization", name: "可见组织" },
      { id: "replaced", kind: "project", name: "项目" },
    ];
    await mount({
      uid: "employee",
      personal: [],
      supervision: [],
      organizations: ["missing", "replaced", "current"].map((spaceId) => ({
        spaceId,
        teamId: spaceId,
        name: spaceId,
        bots: [
          makeCard({
            botId: spaceId,
            name: `${spaceId}-seat`,
            mode: "organization",
            teamId: spaceId,
            spaceId,
          }),
        ],
      })),
    });
    await act(async () => vi.waitFor(() => expect(el.textContent).toContain("current-seat")));
    expect(el.textContent).not.toMatch(/missing-seat|replaced-seat/);
    const label = el.querySelector('[title="current-seat"]');
    expect(label?.classList.contains("min-w-0")).toBe(true);
    expect(label?.classList.contains("truncate")).toBe(true);
  });

  it("filters enterprise public bots, private space, and AI organization bots simultaneously via the top search input", async () => {
    workspaceState.data = {
      uid: "xwt",
      admin: true,
      spaces: [
        { id: "home", kind: "private", name: "私人空间" },
        { id: "org-1", kind: "ai-organization", name: "我的 AI 进化组织" },
      ],
      people: [],
      bots: [{ id: "priv-1", name: "微网私人助手", isMain: true }],
      publicBots: [
        { id: "pub-1", name: "微网安全审核岗" },
        { id: "pub-2", name: "停车租赁审核岗" },
      ],
      posts: [],
    };
    serviceStatusState.states = new Map([
      ["pub-1", "active"],
      ["pub-2", "active"],
    ]);
    await mount({
      uid: "xwt",
      personal: [makeCard({ botId: "priv-1", name: "微网私人助手" })],
      supervision: [],
      organizations: [
        {
          teamId: "evo",
          name: "我的 AI 进化组织",
          spaceId: "org-1",
          bots: [
            makeCard({
              mode: "organization",
              botId: "evo-1",
              name: "微网进化官",
              spaceId: "org-1",
              teamId: "evo",
              workspace: "我的 AI 进化组织",
              label: "组织负责人",
            }),
            makeCard({
              mode: "organization",
              botId: "evo-2",
              name: "进化评测官",
              spaceId: "org-1",
              teamId: "evo",
              workspace: "我的 AI 进化组织",
              label: "组织成员",
              leader: false,
            }),
          ],
        },
      ],
    });

    await act(async () =>
      vi.waitFor(() => expect(el.querySelectorAll("aside [data-bot]")).toHaveLength(5)),
    );

    const search = el.querySelector<HTMLInputElement>('input[aria-label="搜索工作台"]')!;
    await act(async () => setInputValue(search, "微网"));

    const visibleIds = [...el.querySelectorAll("aside [data-bot]")].map((node) =>
      node.getAttribute("data-bot"),
    );
    expect(visibleIds).toEqual(["pub-1", "priv-1", "evo-1"]);
  });

  it("keeps ?publicBot=<id> active across reload and gently falls back to the default bot if the publicBot is unavailable", async () => {
    workspaceState.data = {
      uid: "xwt",
      admin: false,
      spaces: [{ id: "home", kind: "private", name: "私人空间" }],
      people: [],
      bots: [{ id: "priv-1", name: "Torchling · xwt", isMain: true }],
      publicBots: [{ id: "pub-1", name: "资产包审核岗" }],
      posts: [],
    };
    serviceStatusState.states = new Map([["pub-1", "active"]]);
    const roster: Roster = {
      uid: "xwt",
      personal: [makeCard({ botId: "priv-1", name: "Torchling · xwt" })],
      supervision: [],
      organizations: [],
    };

    await mount(roster, "/w/workbench?publicBot=pub-1");
    await act(async () =>
      vi.waitFor(() =>
        expect(
          el
            .querySelector('[data-testid="mock-company-private-chat"]')
            ?.getAttribute("data-bot-id"),
        ).toBe("pub-1"),
      ),
    );
    expect(el.querySelector('[data-testid="location-probe"]')?.textContent).toBe(
      "/w/workbench?publicBot=pub-1",
    );

    await act(async () => root.unmount());
    root = createQueryRoot(el);
    await mount(roster, "/w/workbench?publicBot=retired-missing");
    await act(async () =>
      vi.waitFor(() => expect(el.querySelector('[data-testid="private-chat"]')).toBeTruthy()),
    );
    expect(el.querySelector('[data-testid="mock-company-private-chat"]')).toBeNull();
    expect(el.querySelector('[data-testid="location-probe"]')?.textContent).toBe("/w/workbench");
  });

  it("closes the mobile drawer when selecting a public bot from the collapsible group", async () => {
    workspaceState.data = {
      uid: "employee",
      admin: false,
      spaces: [],
      people: [],
      bots: [],
      publicBots: [{ id: "pub-1", name: "商用充电问答助手" }],
      posts: [],
    };
    serviceStatusState.states = new Map([["pub-1", "active"]]);
    await mount({ uid: "employee", personal: [], supervision: [], organizations: [] });
    await act(async () =>
      vi.waitFor(() => expect(el.querySelector('[data-testid="public-bots-group"]')).toBeTruthy()),
    );

    const openBtn = [...el.querySelectorAll("button")].find((node) =>
      node.textContent?.includes("选择会话"),
    )!;
    await act(async () => openBtn.click());
    expect(el.querySelector('button[aria-label="收起会话目录"]')).toBeTruthy();

    const botLink = el.querySelector<HTMLAnchorElement>('[data-bot="pub-1"]')!;
    await act(async () => botLink.click());
    expect(el.querySelector('button[aria-label="收起会话目录"]')).toBeNull();
    expect(el.querySelector('[data-testid="location-probe"]')?.textContent).toBe(
      "/w/workbench?publicBot=pub-1",
    );
    expect(
      el.querySelector('[data-testid="mock-company-private-chat"]')?.getAttribute("data-bot-id"),
    ).toBe("pub-1");
  });

  it("shows member project assistants after public bots and opens the project workbench view", async () => {
    workspaceState.data = {
      uid: "yi",
      admin: false,
      spaces: [
        { id: "home", kind: "private", name: "私人空间" },
        { id: "qa-proj", kind: "project", name: "[QA-PROJ] 储能交付" },
      ],
      people: [],
      bots: [{ id: "priv-1", name: "Torchling · yi", isMain: true }],
      publicBots: [{ id: "pub-1", name: "综合副驾" }],
      posts: [],
    };
    serviceStatusState.states = new Map([["pub-1", "active"]]);
    await mount({
      uid: "yi",
      personal: [makeCard({ botId: "priv-1", name: "Torchling · yi" })],
      supervision: [],
      organizations: [],
      projectBots: [
        makeCard({
          mode: "project",
          botId: "proj-1",
          name: "储能交付项目助手",
          spaceId: "qa-proj",
          workspace: "[QA-PROJ] 储能交付的工作空间",
          label: "项目助手",
          leader: false,
        }),
      ],
    });
    await act(async () =>
      vi.waitFor(() => expect(el.querySelector('[data-bot="proj-1"]')).toBeTruthy()),
    );
    const headings = [...el.querySelectorAll("section[aria-label]")].map((node) =>
      node.getAttribute("aria-label"),
    );
    expect(headings.indexOf("企业公共 Bot")).toBeLessThan(headings.indexOf("[QA-PROJ] 储能交付"));
    expect(headings.indexOf("[QA-PROJ] 储能交付")).toBeLessThan(headings.indexOf("私人空间"));
    expect(el.textContent).not.toContain("的工作空间");
    const link = el.querySelector<HTMLAnchorElement>('[data-bot="proj-1"]')!;
    expect(link.getAttribute("href")).toBe("/w/workbench?projectBot=proj-1&spaceId=qa-proj");
    await act(async () => link.click());
    expect(el.querySelector('[data-testid="location-probe"]')?.textContent).toBe(
      "/w/workbench?projectBot=proj-1&spaceId=qa-proj",
    );
    expect(
      el.querySelector('[data-testid="mock-company-private-chat"]')?.getAttribute("data-bot-id"),
    ).toBe("proj-1");
    expect(
      el
        .querySelector('[data-testid="mock-company-private-chat"]')
        ?.getAttribute("data-project-id"),
    ).toBe("qa-proj");
    expect(el.querySelector('[data-testid="public-bot-detail-name"]')?.textContent).toBe(
      "储能交付项目助手",
    );
    expect(el.textContent).toContain("项目助手");
  });

  it("keeps the workbench ErrorBoundary key independent of threadId", () => {
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "desk.tsx"), "utf8");
    const key = source.match(/<ErrorBoundary[\s\S]*?key=\{JSON\.stringify\(\[([\s\S]*?)\]\)\}/);
    expect(key?.[1]).toBeTruthy();
    expect(key?.[1]).not.toContain("threadId");
  });
});
