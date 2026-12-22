// @vitest-environment jsdom
import type { CapabilityInstall, PluginMarketplaceCatalog } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/spaces/organizations", () => ({
  useOrganizations: () => ({ organizations: [], activeOrganizationId: null }),
}));

const api = vi.hoisted(() => ({
  listen: vi.fn(),
  stop: vi.fn(),
  catalog: vi.fn(),
  installs: vi.fn(),
}));
const installsKey = ["installs"];

vi.mock("../../lib/query/query", () => {
  const queries = {
    marketplace: {
      catalog: {
        queryOptions: () => ({ queryKey: ["catalog"], queryFn: () => api.catalog() }),
      },
    },
    capabilities: {
      key: () => ["capabilities"],
      list: { queryOptions: () => ({ queryKey: installsKey, queryFn: () => api.installs() }) },
    },
    agentSkills: { key: () => ["agentSkills"] },
  };
  return { useSpaceQueries: () => queries, useQueryUserId: () => "viewer" };
});
vi.mock("../../pages/space/KnowledgeSection", () => ({
  AgentSkills: ({
    onViewChange,
    canCreate,
  }: {
    canCreate: boolean;
    onViewChange: (value: boolean) => void;
  }) => (
    <>
      <p>Personal skill fixture</p>
      {canCreate && (
        <button type="button" onClick={() => onViewChange(true)}>
          新建技能
        </button>
      )}
      <button type="button" onClick={() => onViewChange(false)}>
        取消
      </button>
    </>
  ),
}));
vi.mock("../../lib/query/rpc", () => ({ rpc: {}, selectedSpaceId: () => "home" }));
vi.mock("../../lib/query/follow-stream", () => ({
  followStream: (_open: unknown, onFrame: (frame: { type: string }) => void) => {
    api.listen.mockImplementation(onFrame);
    return api.stop;
  },
}));
// One space, so no "Available in" choice appears.
vi.mock("./space-availability", () => ({
  AvailabilityControl: () => null,
  AvailabilityLabel: () => null,
  reachesOtherSpaces: () => false,
  useOwnSpaces: () => [],
}));
vi.mock("@rakazo/chat-ui/web", () => ({
  useLinkFavicon: () => ({ icon: null, unusable: () => undefined }),
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: parts }, ...values),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
  Plural: ({ value, other }: { value: number; other: string }) => other.replace("#", `${value}`),
}));
vi.mock("@rakazo/ui-web", () => {
  const Passthrough = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: Passthrough,
    DialogClose: Passthrough,
    DialogContent: Passthrough,
    DialogHeader: Passthrough,
    DialogTitle: Passthrough,
    Field: Passthrough,
    FieldLabel: Passthrough,
    SectionHeading: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
    Spinner: () => <span role="status" />,
    Button: ({
      variant: _variant,
      size: _size,
      ...props
    }: ComponentProps<"button"> & { variant?: string; size?: string }) => <button {...props} />,
    Input: ({ size: _size, ...props }: ComponentProps<"input"> & { size?: string }) => (
      <input {...props} />
    ),
  };
});

import { EnterpriseAccess } from "../../shell-v3/enterprise-access";
import { SkillsPanel } from "./skills-dialog";

function entry(id: string, displayName: string) {
  return {
    id,
    name: id,
    displayName,
    description: `${displayName} skills`,
    keywords: [],
    category: null,
    logo: null,
    homepage: null,
    domains: [],
    registry: "test",
    source: `https://github.com/example/${id}`,
    installedSource: `https://github.com/example/${id}`,
    hasConnector: false,
    skillCount: 3,
  };
}

const catalog: PluginMarketplaceCatalog = {
  entries: [entry("notes", "Notes"), entry("calendar", "Calendar")],
  unavailableRegistries: [],
  skippedEntries: 0,
};
const NO_INSTALLS = [] as CapabilityInstall[];
const install: CapabilityInstall = {
  id: "installed-notes",
  kind: "plugin",
  name: "Notes",
  source: entry("notes", "Notes").source,
  version: null,
  digest: null,
  secretConfigured: false,
  createdAt: "2026-01-01T00:00:00Z",
  config: {
    format: "agent-plugins",
    name: "Notes",
    version: null,
    description: "A fixture pack",
    author: null,
    homepage: null,
    repository: null,
    license: null,
    keywords: [],
    resolvedSha: "a".repeat(40),
    digest: `sha256:${"b".repeat(64)}`,
    parts: ["skills"],
    skills: [{ name: "write-note", description: "A fixture skill" }],
    mcpServers: [],
    skipped: [],
  },
};

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let client: QueryClient;

function searchInput() {
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Search skills"]');
  if (!input) throw new Error("Missing search input");
  return input;
}

function type(text: string) {
  const input = searchInput();
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setValue?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function render(admin = true, uid = "viewer") {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <EnterpriseAccess.Provider value={{ admin, uid }}>
          <SkillsPanel />
        </EnterpriseAccess.Provider>
      </QueryClientProvider>,
    ),
  );
}

const noMatchLine = "No skills match your search.";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.installs.mockResolvedValue(NO_INSTALLS);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  client.clear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it.each([
  [false, "viewer"],
  [true, "previous-user"],
] as const)(
  "keeps personal skills first without external entry points for admin=%s, uid=%s",
  async (admin, uid) => {
    vi.stubEnv("VITE_TORCHLING_V3", "1");
    await render(admin, uid);
    expect(
      container.querySelector('[data-testid="your-skills"] + details:not([open])'),
    ).toBeTruthy();
    expect(container.textContent).not.toMatch(/三方发现|GitHub|新建技能|高级导入/);
    expect(api.catalog).not.toHaveBeenCalled();
    expect(api.installs).not.toHaveBeenCalled();
  },
);

it("closes a pending import on enterprise role loss", async () => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
  api.catalog.mockResolvedValue(catalog);
  await render();
  const button = () =>
    [...container.querySelectorAll("button")].find((b) => b.textContent === "从 GitHub 导入")!;
  await act(async () => vi.waitFor(() => expect(button().disabled).toBe(false)));
  await act(async () => button().click());
  expect(container.querySelector("#skills-git-url")).toBeTruthy();
  await render(false);
  expect(container.querySelector("#skills-git-url")).toBeNull();
  expect(container.textContent).not.toMatch(/三方发现|GitHub|新建技能/);
});

it("refetches the open skill list on a lifecycle signal and on return to the window", async () => {
  api.catalog.mockResolvedValue(catalog);
  const read = vi
    .fn()
    .mockResolvedValueOnce(["active"])
    .mockResolvedValueOnce([]) // disabled
    .mockResolvedValueOnce(["active"]) // restored
    .mockResolvedValueOnce([]) // archived
    .mockResolvedValue([]);
  const observer = new QueryObserver(client, {
    queryKey: ["agentSkills", "list"],
    queryFn: read,
    staleTime: Infinity,
  });
  const close = observer.subscribe(() => {});
  try {
    await render();
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual(["active"]));
    api.listen({ type: "runs" });
    expect(read).toHaveBeenCalledOnce();
    await act(async () => api.listen({ type: "capabilities" }));
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual([]));
    await act(async () => api.listen({ type: "capabilities" }));
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual(["active"]));
    await act(async () => api.listen({ type: "capabilities" }));
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual([]));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual([]));
    expect(read).toHaveBeenCalledTimes(5);
    await act(async () => root.render(null));
    expect(api.stop).toHaveBeenCalledOnce();
  } finally {
    close();
  }
});

it("shows seven searchable read-only governance guides alongside the official skills", async () => {
  api.catalog.mockResolvedValue(catalog);
  await render();
  const choose = (text: string) =>
    act(() => {
      [...container.querySelectorAll("button")].find((b) => b.textContent === text)!.click();
    });
  await choose("官方与内置");
  const section = container.querySelector('[aria-label="平台内置治理技能"]')!;
  expect(section.hasAttribute("open")).toBe(false);
  expect(section.querySelector("summary")?.textContent).toContain("组织规则与审批说明（只读）");
  const cards = [...section.querySelectorAll("details")];
  expect(cards).toHaveLength(7);
  expect(section.querySelector("button, input, textarea, [contenteditable]")).toBeNull();
  for (const [index, label] of [
    "建立 AI 组织",
    "建立与编入 Bot",
    "设计岗位六栏",
    "企业规范与组织纲领",
    "内部工作流规划与优化",
    "技能编写与换版迭代",
    "结构化决策呈报",
  ].entries()) {
    const card = cards[index]!;
    expect(card.querySelector("summary")?.textContent).toContain(label);
    card.querySelector("summary")!.click();
    expect(card.open).toBe(true);
    expect(card.querySelector("p")?.textContent?.length).toBeGreaterThan(40);
  }
  for (const query of ["建立 Bot", "调整组织纲领", "调整企业规范", "优化内部工作流"]) {
    type(query);
    expect(section.querySelectorAll("details")).toHaveLength(1);
  }
  type("结构化决策呈报");
  expect(section.querySelectorAll("details")).toHaveLength(1);
  expect(section.hasAttribute("open")).toBe(true);
  expect(section.querySelector("details")?.querySelector("summary")?.textContent).toContain(
    "结构化决策呈报",
  );
  const guide = section.querySelector("p")?.textContent;
  expect(guide).toContain("前 6 项治理技能与对应确认卡");
  expect(guide).toContain(
    "work_request_decision 仅用于业务执行分歧、风险取舍与人工拍板节点，二者不可混用",
  );
  await choose("我的技能");
  expect(container.contains(section)).toBe(false);
});

it("explains pending and isolated GitHub imports on a hoverable wrapper", async () => {
  const pending = deferred<PluginMarketplaceCatalog>();
  api.catalog.mockReturnValueOnce(pending.promise);
  await render();
  const button = [...container.querySelectorAll("button")].find(
    (b) => b.textContent === "从 GitHub 导入",
  )!;
  expect(button.disabled).toBe(true);
  expect(button.parentElement?.title).toContain("正在检查");
  await act(async () =>
    pending.resolve({
      ...catalog,
      externalCatalogStatus: "isolated",
    }),
  );
  await vi.waitFor(() => expect(button.title).toContain("尚未启用外部 GitHub 连接"));
  expect(button.parentElement?.title).toBe(button.title);
  expect(document.getElementById(button.getAttribute("aria-describedby")!)?.textContent).toContain(
    "请联系管理员配置后再导入",
  );
  button.click();
  expect(container.querySelector('[data-testid="skills-git-import"]')).toBeNull();
  expect(button.disabled).toBe(true);
});

it("keeps GitHub import usable when the external catalog is available", async () => {
  api.catalog.mockResolvedValue(catalog);
  await render();
  const button = [...container.querySelectorAll("button")].find(
    (b) => b.textContent === "从 GitHub 导入",
  )!;
  const advanced = button.closest("details")!;
  expect(advanced.open).toBe(false);
  expect(advanced.querySelector("summary")?.textContent).toBe("高级导入");
  advanced.querySelector("summary")!.click();
  expect(advanced.open).toBe(true);
  await vi.waitFor(() => expect(button.disabled).toBe(false));
  await act(async () => button.click());
  expect(container.querySelector('[data-testid="skills-git-import"]')).toBeTruthy();
});

describe("SkillsDialog browse search", () => {
  it("says no skills match when a search finds no skill pack", async () => {
    api.catalog.mockResolvedValue(catalog);
    await render();
    await vi.waitUntil(() => container.querySelectorAll('[data-testid="skill-packs"] > *').length);

    type("zzzz");

    await vi.waitFor(() => expect(container.textContent).toContain(noMatchLine));
    expect(container.querySelector('[role="status"]')?.textContent).toBe(noMatchLine);
    expect(container.querySelectorAll('[data-testid="skill-packs"] > *')).toHaveLength(0);
  });

  it("shows the matching pack and not the no-match line", async () => {
    api.catalog.mockResolvedValue(catalog);
    await render();
    await vi.waitUntil(() => container.querySelectorAll('[data-testid="skill-packs"] > *').length);

    type("calendar");

    await vi.waitFor(() =>
      expect(container.querySelectorAll('[data-testid="skill-packs"] > *')).toHaveLength(1),
    );
    expect(container.querySelector('[data-testid="skill-packs"]')?.textContent).toContain(
      "Calendar",
    );
    expect(container.textContent).not.toContain(noMatchLine);
  });

  it("does not claim no match when a registry could not load", async () => {
    api.catalog.mockResolvedValue({ ...catalog, unavailableRegistries: ["test"] });
    await render();
    await vi.waitUntil(() => container.querySelector('[role="alert"]'));
    type("zzzz");
    expect(container.textContent).not.toContain(noMatchLine);
  });

  it("shows no line while the catalog is still loading", async () => {
    const pending = deferred<PluginMarketplaceCatalog>();
    api.catalog.mockReturnValue(pending.promise);
    await render();

    type("zzzz");

    expect(container.querySelector('[role="status"]')).not.toBeNull();
    expect(container.textContent).not.toContain(noMatchLine);
    await act(async () => pending.resolve(catalog));
    await vi.waitFor(() => expect(container.textContent).toContain(noMatchLine));
  });
});

it("lists skill packs without connectors", async () => {
  api.catalog.mockResolvedValue({
    ...catalog,
    entries: [
      entry("notes", "Notes"),
      entry("travel", "Travel"),
      { ...entry("empty", "Empty"), skillCount: 0 },
      { ...entry("mail", "Mail"), hasConnector: true },
    ],
  });
  await render();
  const packs = await vi.waitUntil(() =>
    container.querySelector('[data-testid="skill-packs"]')?.children.length
      ? container.querySelector<HTMLElement>('[data-testid="skill-packs"]')
      : null,
  );
  expect([...packs.children].map((row) => row.textContent)).toEqual([
    expect.stringContaining("Notes"),
    expect.stringContaining("Travel"),
  ]);
});

function alert(message: string) {
  return [...container.querySelectorAll('[role="alert"]')].find((row) =>
    row.textContent?.includes(message),
  );
}

function browse() {
  return container.querySelector('[data-testid="skill-packs"]');
}

const installedLoadError = "Could not load installed skill packs.";

describe("SkillsDialog installed packs", () => {
  it("retries the first installed pack read without touching the healthy catalogue", async () => {
    const retry = deferred<CapabilityInstall[]>();
    api.catalog.mockResolvedValue(catalog);
    api.installs.mockRejectedValueOnce(new Error("offline")).mockReturnValue(retry.promise);
    await render();

    const notice = await vi.waitUntil(() => alert(installedLoadError));
    expect(container.textContent).toContain("Personal skill fixture");
    expect(browse()?.textContent).toContain("Notes");
    expect(notice.querySelector("button")?.textContent).toBe("Retry");
    await act(async () => notice.querySelector("button")?.click());
    await vi.waitFor(() => expect(alert(installedLoadError)).toBeUndefined());
    expect(api.installs).toHaveBeenCalledTimes(2);
    expect(api.catalog).toHaveBeenCalledOnce();

    await act(async () => retry.resolve([install]));
    await vi.waitFor(() =>
      expect(container.querySelector('[data-testid="plugin-skill-set"]')?.textContent).toContain(
        "Notes",
      ),
    );
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(browse()?.textContent).toContain("Added");
  });

  it("preserves the successful empty installed list and existing Browse results", async () => {
    api.catalog.mockResolvedValue(catalog);
    await render();
    await vi.waitFor(() => expect(browse()?.textContent).toContain("Notes"));

    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector('[data-testid="plugin-skill-sets"]')).toBeNull();
    expect(browse()?.textContent).not.toContain("Added");
  });

  it("leaves cached installed pack rows visible after a later refresh failure", async () => {
    api.catalog.mockResolvedValue(catalog);
    api.installs.mockResolvedValueOnce([install]).mockRejectedValue(new Error("offline"));
    await render();
    await vi.waitFor(() => expect(browse()?.textContent).toContain("Added"));
    await act(async () => client.invalidateQueries({ queryKey: installsKey }));

    expect(client.getQueryState(installsKey)?.status).toBe("error");
    expect(api.installs).toHaveBeenCalledTimes(2);
    expect(alert(installedLoadError)).toBeUndefined();
    expect(container.querySelector('[data-testid="plugin-skill-set"]')).not.toBeNull();
    expect(browse()?.textContent).toContain("Added");
  });

  it("leaves a catalogue-only retry independent of installed packs", async () => {
    api.catalog.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(catalog);
    await render();
    const notice = await vi.waitUntil(() => alert("Some plugins could not be loaded."));
    expect(alert(installedLoadError)).toBeUndefined();
    expect(notice.querySelector("button")?.textContent).toBe("Retry");
    await act(async () => notice.querySelector("button")?.click());
    await vi.waitFor(() => expect(browse()?.textContent).toContain("Notes"));

    expect(api.installs).toHaveBeenCalledOnce();
    expect(api.catalog).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});

it("hides the governance and discovery lists while working on a skill", async () => {
  api.catalog.mockResolvedValue(catalog);
  await render();
  const cards = () => container.querySelectorAll('[aria-label="平台内置治理技能"] details');
  const click = (text: string) =>
    act(async () =>
      [...container.querySelectorAll("button")].find((b) => b.textContent === text)!.click(),
    );
  expect(cards()).toHaveLength(7);
  await click("新建技能");
  expect(cards()).toHaveLength(0);
  expect(container.querySelector('[data-testid="skill-packs-section"]')).toBeNull();
  await click("取消");
  expect(cards()).toHaveLength(7);
  expect(container.querySelector('[data-testid="skill-packs-section"]')).toBeTruthy();
});
