// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { closeAiOrgRoundtable } from "./AiOrgRoundtableDialog";
import { AvatarGrid, directoryGroups } from "./avatar-grid";
import type { Card, Roster } from "./target";

vi.mock("../KeepAliveHost", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../KeepAliveHost")>();
  return { ...actual, useKeepAliveActive: () => true };
});

const main: Card = {
  name: "小炬",
  mode: "private",
  botId: "one",
  label: "私人主 Bot",
  workspace: "小林的私人空间",
  spaceId: "home",
  serviceSpaceId: null,
  leader: true,
  teamId: null,
  assignmentId: null,
  avatarSet: "rakazo",
  color: "blue",
  avatarUrl: null,
  unread: 1,
  shape: null,
  lastVisibleActivityAt: "2026-12-12T06:53:00Z",
  preview: "下周计划已更新",
};
const service: Card = {
  ...main,
  mode: "supervision",
  name: "文档助手",
  botId: "doc",
  leader: false,
  spaceId: "resource1",
  label: "公共岗",
  assignmentId: "post",
  workspace: "星辰的工作空间",
  business: "company",
};
const roster: Roster = {
  uid: "reader",
  personal: [main],
  supervision: [
    service,
    { ...service, name: "设计助手", botId: "art", assignmentId: "art-post", spaceId: "resource2" },
    {
      ...service,
      name: "项目经理",
      botId: "pm",
      assignmentId: "p",
      business: "project",
      workspace: "远帆的工作空间",
    },
  ],
  organizations: [],
};

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let client: QueryClient;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  closeAiOrgRoundtable();
  await act(() => root.unmount());
  client.clear();
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function publicHeaderButton(cabin: Element) {
  return cabin.querySelector("button")!;
}

async function render(filter = "", data = roster, selected = main) {
  await act(() =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value={data.uid}>
          <MemoryRouter>
            <aside>
              <AvatarGrid filter={filter} roster={data} selected={selected} close={() => {}} />
            </aside>
          </MemoryRouter>
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
}

it("groups separate service resources by business space and searches the displayed title", () => {
  const groups = directoryGroups(roster, "星辰");
  expect(groups.map((g) => g.cards.map((c) => c.name))).toEqual([["文档助手", "设计助手"]]);
});

it("temporarily reveals a matching tile without losing the collapsed space", async () => {
  await render();
  const heading = host.querySelector("button")!;
  await act(() => heading.click());
  expect(heading.getAttribute("aria-expanded")).toBe("false");
  await render("设计");
  expect(host.querySelectorAll("[data-bot]")).toHaveLength(1);
  expect(host.querySelector("mark")?.textContent).toBe("设计");
  await render();
  expect(heading.getAttribute("aria-expanded")).toBe("false");
});

it("preserves the avatar node when selecting a different space", async () => {
  await render();
  const portrait = host.querySelector('[data-bot="doc"] img');
  expect(portrait).toBeTruthy();
  await render("", roster, service);
  expect(host.querySelector('[aria-current="page"] img')).toBe(portrait);
});

it("delays the tooltip and removes it immediately when the grant disappears", async () => {
  vi.useFakeTimers();
  await render();
  const anchor = host.querySelector('[data-bot="doc"]')!;
  const tip = () => document.body.querySelector('[role="tooltip"]');
  await act(() => {
    anchor.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
  });
  await act(() => {
    vi.advanceTimersByTime(119);
  });
  expect(tip()).toBeNull();
  await act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(tip()?.parentElement).toBe(document.body);
  expect(tip()?.textContent).toContain(service.preview);
  await render("", { ...roster, supervision: [] });
  expect(tip()).toBeNull();
});

it("keeps role and space accessible without a visible second label", async () => {
  await render();
  const card = host.querySelector('[data-bot="one"]')!;
  expect(card.querySelector(".sr-only")?.textContent).toContain(main.label);
  expect(card.querySelector(".sr-only")?.textContent).toContain(main.workspace);
  expect(card.querySelector('[title="私人主 Bot"]')).toBeNull();
  expect(card.querySelector('[role="img"][aria-label="私人主 Bot"]')).toBeTruthy();
});

it("orders enterprise, project, private and AI spaces, ignoring empty groups", () => {
  const data = {
    ...roster,
    supervision: [{ ...service, botId: "pr", business: "pr", spaceId: "pr" }, service],
    organizations: [
      { teamId: "empty", spaceId: "e", name: "空", bots: [] },
      { teamId: "ai", spaceId: "ai", name: "组织", bots: [{ ...main, teamId: "ai" }] },
    ],
  };
  expect(directoryGroups(data, "").map((g) => g.id)).toEqual([
    "work/company",
    "work/pr",
    "personal",
    "team/ai",
  ]);
  expect(directoryGroups({ ...data, personal: [] }, "").map((g) => g.id)).toEqual([
    "work/company",
    "work/pr",
    "team/ai",
  ]);
});

it("places collapsible enterprise public bots at the top and deduplicates overlapping supervision bots", async () => {
  const pubOnly: Card = {
    ...main,
    mode: "public",
    botId: "pub-only",
    name: "资产包审核岗",
    workspace: "企业公共 Bot",
    spaceId: "",
    label: "公共 Bot",
    leader: false,
    assignmentId: null,
  };
  const pubSupervised: Card = {
    ...pubOnly,
    botId: service.botId,
    name: service.name,
  };
  const mergedRoster: Roster = {
    ...roster,
    publicBots: [pubSupervised, pubOnly],
    supervision: [
      service,
      {
        ...service,
        name: "项目经理",
        botId: "pm",
        assignmentId: "p",
        business: "pr",
        spaceId: "pr",
      },
    ],
  };

  const groups = directoryGroups(mergedRoster, "");
  expect(groups.map((g) => g.id)).toEqual(["public-bots", "work/pr", "personal"]);
  expect(groups[0]?.cards.map((c) => `${c.botId}:${c.mode}`)).toEqual([
    "doc:supervision",
    "pub-only:public",
  ]);

  await render("", mergedRoster, main);
  expect(host.querySelectorAll('[data-bot="doc"]')).toHaveLength(1);
  expect(
    host.querySelector('[data-bot="doc"] [data-testid="supervision-badge"]')?.textContent,
  ).toBe("监管");
  expect(host.querySelector('[data-bot="pub-only"]')?.getAttribute("href")).toBe(
    "/w/workbench?publicBot=pub-only",
  );

  const pubHeader = host.querySelector(
    '[data-testid="public-bots-group"] button',
  ) as HTMLButtonElement;
  expect(pubHeader.getAttribute("aria-expanded")).toBe("true");
  await act(() => pubHeader.click());
  expect(pubHeader.getAttribute("aria-expanded")).toBe("false");
  expect(host.querySelector('[data-bot="pub-only"]')).toBeNull();
  await render("资产包", mergedRoster, main);
  expect(host.querySelectorAll('[data-bot="pub-only"]')).toHaveLength(1);
});

it("keeps public-bot titles on the same left edge and drops redundant workspace suffixes", async () => {
  const data = {
    ...roster,
    publicBots: [
      {
        ...main,
        mode: "public" as const,
        botId: "pub-only",
        name: "综合副驾",
        workspace: "企业公共 Bot",
        spaceId: "",
        label: "公共 Bot",
        leader: false,
      },
    ],
    projectBots: [
      {
        ...main,
        mode: "project" as const,
        botId: "proj-1",
        name: "储能交付项目助手",
        workspace: "[QA-PROJ] 储能交付",
        spaceId: "qa-proj",
        label: "项目助手",
        leader: false,
      },
    ],
    organizations: [
      {
        teamId: "ai",
        spaceId: "ai",
        name: "我的组织",
        bots: [{ ...main, teamId: "ai", workspace: undefined, spaceId: "ai" }],
      },
    ],
  };
  const groups = directoryGroups(data, "");
  expect(groups.map((g) => g.id)).toEqual([
    "public-bots",
    "work/company",
    "work/project",
    "work/qa-proj",
    "personal",
    "team/ai",
  ]);
  expect(groups.find((g) => g.id === "work/qa-proj")?.name).toBe("[QA-PROJ] 储能交付");
  expect(groups.find((g) => g.id === "team/ai")?.name).toBe("组织");
  expect(groups.find((g) => g.id === "team/ai")?.name).not.toContain("的工作空间");
  const personal = { ...main, name: "Torchling · 乙" };
  await render("", { ...data, personal: [personal] }, personal);
  for (const bot of [personal, ...data.projectBots]) {
    const row = host.querySelector(`[data-bot="${bot.botId}"]`)!;
    const name = row.querySelector(`[title="${bot.name}"]`)!;
    expect(row.parentElement?.classList).toContain("grid-cols-1");
    expect(row.classList).not.toContain("flex-col");
    expect(name.textContent).toBe(bot.name);
    expect(name.classList).toContain("min-w-0");
    expect(name.classList).toContain("flex-1");
  }
  const publicHeader = host.querySelector('[data-testid="public-bots-group"] button')!;
  const personalHeader = host.querySelector('section[aria-label="小林的私人空间"] button')!;
  expect(publicHeader.querySelectorAll("svg")).toHaveLength(
    personalHeader.querySelectorAll("svg").length,
  );
  expect(publicHeader.textContent).toContain("企业公共 Bot");
  expect(host.querySelector('[data-bot="proj-1"]')?.getAttribute("href")).toBe(
    "/w/workbench?projectBot=proj-1&spaceId=qa-proj",
  );
});

it("W4B-A-UX-01 renders enterprise public bots as a single-column row list with full role names while keeping grids for other groups", async () => {
  const longPublicBot: Card = {
    ...main,
    mode: "public",
    botId: "nexus-parking",
    name: "NexusOne 行政物业与园区综合服务专员",
    workspace: "企业公共 Bot",
    spaceId: "",
    label: "公共 Bot",
    leader: false,
    assignmentId: null,
  };
  const longSupervisedPublicBot: Card = {
    ...service,
    botId: "nexus-finance",
    name: "NexusOne 财务报销与预算审核专员",
  };
  const nextRoster: Roster = {
    ...roster,
    publicBots: [
      {
        ...longPublicBot,
        botId: longSupervisedPublicBot.botId,
        name: longSupervisedPublicBot.name,
      },
      longPublicBot,
    ],
    supervision: [longSupervisedPublicBot],
  };

  await render("", nextRoster, main);

  const publicList = host.querySelector('[data-testid="public-bots-list"]')!;
  expect(publicList).toBeTruthy();
  expect(publicList.className).toContain("flex-col");
  expect(publicList.className).not.toContain("grid");

  const pubRow = publicList.querySelector('[data-bot="nexus-parking"]')!;
  expect(pubRow.className).toContain("items-center");
  expect(pubRow.className).not.toContain("flex-col");
  const titleSpan = pubRow.querySelector<HTMLElement>(
    '[title="NexusOne 行政物业与园区综合服务专员"]',
  )!;
  expect(titleSpan.textContent).toBe("NexusOne 行政物业与园区综合服务专员");
  expect(titleSpan.className).toContain("min-w-0");
  expect(titleSpan.className).toContain("flex-1");
  expect(titleSpan.className).toContain("truncate");

  const supervisedBadge = publicList.querySelector(
    '[data-bot="nexus-finance"] [data-testid="supervision-badge"]',
  )!;
  expect(supervisedBadge.textContent).toBe("监管");
  expect(supervisedBadge.className).toContain("shrink-0");

  const personalSection = host.querySelector('section[aria-label="小林的私人空间"]')!;
  expect(personalSection.querySelector("div.grid")).toBeTruthy();
});

it("offers a roundtable entry on a private AI organization heading", async () => {
  const org: Card = {
    ...main,
    mode: "organization",
    botId: "lead",
    name: "进化官",
    teamId: "ai",
    spaceId: "org-space",
    assignmentId: null,
    leader: true,
    label: "牵头席",
    workspace: "进化组织",
  };
  await render("", {
    ...roster,
    organizations: [{ teamId: "ai", spaceId: "org-space", name: "进化组织", bots: [org] }],
  });
  const roundtables = host.querySelectorAll<HTMLButtonElement>('[aria-label="圆桌讨论"]');
  expect(roundtables).toHaveLength(1);
  expect(roundtables[0]?.getAttribute("type")).toBe("button");
  expect(roundtables[0]?.textContent).toContain("圆桌讨论");
  expect(host.querySelector('[aria-label="前往组织管理页"]')).toBeNull();
});

it("hides the roundtable entry on a delegated organization assignment", async () => {
  const org: Card = {
    ...main,
    mode: "organization",
    botId: "lead",
    name: "进化官",
    teamId: "ai",
    spaceId: "org-space",
    assignmentId: "delegated-post",
    leader: true,
    label: "牵头席",
    workspace: "进化组织",
  };
  await render("", {
    ...roster,
    organizations: [{ teamId: "ai", spaceId: "org-space", name: "进化组织", bots: [org] }],
  });
  expect(host.querySelectorAll('[aria-label="圆桌讨论"]')).toHaveLength(0);
});

it("opens the roundtable dialog from a visible entry without hover", async () => {
  const org: Card = {
    ...main,
    mode: "organization",
    botId: "lead",
    name: "进化官",
    teamId: "ai",
    spaceId: "org-space",
    assignmentId: null,
    leader: true,
    label: "牵头席",
    workspace: "进化组织",
  };
  await render("", {
    ...roster,
    organizations: [{ teamId: "ai", spaceId: "org-space", name: "进化组织", bots: [org] }],
  });
  const roundtables = host.querySelectorAll<HTMLButtonElement>('[aria-label="圆桌讨论"]');
  expect(roundtables).toHaveLength(1);
  const roundtable = roundtables[0]!;
  expect(roundtable.className).not.toContain("opacity-0");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ items: [], templates: [], meetings: [] })),
  );
  await act(async () => {
    roundtable.click();
  });
  await vi.waitFor(() => {
    expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();
    expect(document.body.textContent).toContain("圆桌讨论");
  });
});

it("nests private AI organizations in a dashed zone inside hard-isolation cabins", async () => {
  const org: Card = {
    ...main,
    mode: "organization",
    botId: "lead",
    name: "进化官",
    teamId: "ai",
    spaceId: "org-space",
    assignmentId: null,
    leader: true,
    label: "牵头席",
    workspace: "我的 AI 进化组织",
  };
  const custom: Card = {
    ...org,
    botId: "custom-lead",
    name: "自建席",
    teamId: "custom",
    spaceId: "custom-space",
    workspace: "自建组织",
  };
  const data = {
    ...roster,
    publicBots: [
      {
        ...main,
        mode: "public" as const,
        botId: "pub-only",
        name: "综合副驾",
        workspace: "企业公共 Bot",
        spaceId: "",
        label: "公共 Bot",
        leader: false,
      },
    ],
    projectBots: [
      {
        ...main,
        mode: "project" as const,
        botId: "proj-1",
        name: "储能交付项目助手",
        workspace: "[QA-PROJ] 储能交付",
        spaceId: "qa-proj",
        label: "项目助手",
        leader: false,
      },
    ],
    organizations: [
      { teamId: "ai", spaceId: "org-space", name: "我的 AI 进化组织", bots: [org] },
      { teamId: "custom", spaceId: "custom-space", name: "自建组织", bots: [custom] },
    ],
  };
  await render("", data, main);

  const rail = host.querySelector(".space-y-1")!;
  const topLabels = [...rail.querySelectorAll(":scope > section")].map((node) =>
    node.getAttribute("aria-label"),
  );
  expect(topLabels).toEqual([
    "企业公共 Bot",
    "星辰的工作空间",
    "远帆的工作空间",
    "[QA-PROJ] 储能交付",
    "小林的私人空间",
  ]);
  expect(topLabels).not.toContain("我的 AI 进化组织");
  expect(topLabels).not.toContain("自建组织");

  const publicCabin = host.querySelector('[data-testid="public-bots-group"]')!;
  expect(publicCabin.getAttribute("data-cabin")).toBe("hard");
  expect(publicCabin.className).toContain("border-solid");
  expect(publicCabin.textContent).toContain("企业公共 Bot");
  expect(publicCabin.textContent).toContain("🔒 硬隔离 企业公共");

  const projectCabin = host.querySelector('section[aria-label="[QA-PROJ] 储能交付"]')!;
  expect(projectCabin.getAttribute("data-cabin")).toBe("hard");
  expect(projectCabin.className).toContain("border-solid");
  expect(projectCabin.textContent).toContain("🔒 硬隔离 项目成员");

  const personalCabin = host.querySelector('section[aria-label="小林的私人空间"]')!;
  expect(personalCabin.getAttribute("data-cabin")).toBe("hard");
  expect(personalCabin.className).toContain("border-solid");
  expect(personalCabin.textContent).toContain("我的私人空间");
  expect(personalCabin.textContent).toContain("🔒 仅本人 单物理盘");

  const zone = personalCabin.querySelector('[aria-label="私人 AI 组织专区"]')!;
  expect(zone.className).toContain("border-dashed");
  expect(zone.textContent).toContain("┈ 私人 AI 组织专区");
  expect(zone.textContent).toContain("🔗 共用私人盘");
  expect(zone.querySelector('section[aria-label="我的 AI 进化组织"]')).toBeTruthy();
  expect(zone.querySelector('section[aria-label="自建组织"]')).toBeTruthy();
  expect(zone.querySelectorAll('[aria-label="圆桌讨论"]')).toHaveLength(2);
  expect(host.querySelector('[aria-label="前往组织管理页"]')).toBeNull();
  expect(host.querySelector("a svg.lucide-external-link")).toBeNull();
  expect(publicCabin.className).toContain("min-w-0");
  expect(publicCabin.className).toContain("overflow-hidden");
  expect(zone.className).toContain("min-w-0");
  expect(zone.className).toContain("overflow-hidden");
  expect(publicHeaderButton(publicCabin).textContent).not.toContain("🔒");
  expect(publicCabin.querySelector("p")?.textContent).toBe("🔒 硬隔离 企业公共");
  expect(personalCabin.querySelector('[data-testid="personal-bots-count"]')?.textContent).toBe("3");
});

it("counts nested private AI org seats when search only matches those seats", async () => {
  const org: Card = {
    ...main,
    mode: "organization",
    botId: "lead",
    name: "进化官",
    teamId: "ai",
    spaceId: "org-space",
    assignmentId: null,
    leader: true,
    label: "牵头席",
    workspace: "我的 AI 进化组织",
  };
  await render("进化官", {
    ...roster,
    organizations: [{ teamId: "ai", spaceId: "org-space", name: "进化组织", bots: [org] }],
  });
  const personalCabin = host.querySelector('section[aria-label="小林的私人空间"]')!;
  expect(personalCabin.querySelector('[data-bot="one"]')).toBeNull();
  expect(personalCabin.querySelector('[data-bot="lead"]')).toBeTruthy();
  expect(personalCabin.querySelector('[data-testid="personal-bots-count"]')?.textContent).toBe("1");
  expect(personalCabin.querySelector("button")?.textContent).toContain("我的私人空间");
  expect(personalCabin.querySelector("button")?.textContent).not.toContain("🔒");
});
