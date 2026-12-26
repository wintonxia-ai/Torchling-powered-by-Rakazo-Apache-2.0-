// @vitest-environment jsdom

import { ORPCError } from "@orpc/client";
import type { AgentSkillCatalogEntry } from "@rakazo/contracts";
import { parseSkillMd } from "@rakazo/core";
import { deferred, flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), get: vi.fn(), update: vi.fn() }));
const organization = vi.hoisted(() => ({ id: "org-1", role: "member" }));
const memoryApi = vi.hoisted(() => ({
  list: vi.fn(async () => []),
  remove: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  search: vi.fn(async () => ({ items: [], nextCursor: null })),
  budget: vi.fn(async () => ({
    limitBytes: 32768,
    usedBytes: 0,
    documents: [],
    omitted: [],
  })),
}));
// One space, so no "Available in" choice appears.
vi.mock("../../components/integrations/space-availability", () => ({
  AvailabilityControl: () => null,
  AvailabilityLabel: () => null,
  reachesOtherSpaces: () => false,
  useOwnSpaces: () => [],
}));

vi.mock("../../lib/query/rpc", () => {
  const client = { agentSkills: api, memory: memoryApi };
  return {
    rpc: client,
    rpcForSpace: () => client,
    createSpaceRpc: () => client,
    selectedSpaceId: () => null,
  };
});
vi.mock("../../lib/pages/artifact-open", () => ({ downloadArtifactBytes: vi.fn() }));
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) => String.raw(parts, ...values);
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});
vi.mock("@rakazo/ui-web", () => {
  const Container = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Button: ({ variant: _variant, ...props }: ComponentProps<"button"> & { variant?: string }) => (
      <button {...props} />
    ),
    SectionHeading: ({
      variant: _variant,
      ...props
    }: ComponentProps<"h3"> & { variant?: string }) => <h3 {...props} />,
    Field: Container,
    FieldGroup: Container,
    FieldLabel: ({ htmlFor, children }: ComponentProps<"label">) => (
      <label htmlFor={htmlFor}>{children}</label>
    ),
    Checkbox: ({
      onCheckedChange,
      ...props
    }: ComponentProps<"input"> & { onCheckedChange: (checked: boolean) => void }) => (
      <input
        {...props}
        type="checkbox"
        onChange={(event) => onCheckedChange(event.target.checked)}
      />
    ),
    Textarea: (props: ComponentProps<"textarea">) => <textarea {...props} />,
    Input: (props: ComponentProps<"input">) => <input {...props} />,
    Dialog: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
      open ? <div role="dialog">{children}</div> : null,
    DialogContent: Container,
    DialogFooter: Container,
    DialogHeader: Container,
    DialogTitle: Container,
    Skeleton: Container,
    Tabs: Container,
    TabsList: Container,
    TabsTrigger: Container,
    TabsContent: Container,
    Badge: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
    toast: { error: vi.fn() },
  };
});

import { downloadArtifactBytes } from "../../lib/pages/artifact-open";
import { spaceQueries } from "../../lib/query/query";

vi.mock("../../lib/spaces/organizations", () => ({
  useOrganizations: () => ({
    organizations: [organization],
    activeOrganizationId: organization.id,
  }),
}));

import { AgentSkills, KnowledgeSection } from "./KnowledgeSection";

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
let queryClient = newClient();

afterEach(() => {
  queryClient.clear();
  queryClient = newClient();
});

async function settle() {
  await act(flush);
}

async function show(root: Root, node: ReactNode) {
  await act(async () =>
    root.render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>),
  );
  await settle();
}

function edit(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype =
    field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function fillSkill(host: HTMLElement) {
  edit(host.querySelector<HTMLInputElement>('input[id$="-name"]')!, "我的自定义技能");
  edit(host.querySelector<HTMLInputElement>('input[id$="-purpose"]')!, "整理: 纪要 #1");
  edit(
    host.querySelector<HTMLTextAreaElement>('textarea[id$="-steps"]')!,
    "1. 核实主题\n2. 提取待办",
  );
}

it("disables skill rows while a completed save is refreshing the catalog", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const skill = {
    id: "skill-fixture",
    name: "greeting",
    description: "Greet politely",
    content: "Hello",
  };
  const refresh = deferred<(typeof skill)[]>();
  api.list.mockResolvedValueOnce([skill]).mockReturnValueOnce(refresh.promise);
  api.create.mockResolvedValue(skill);
  api.get.mockResolvedValue(skill);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const button = (text: string) => {
    const found = [...container.querySelectorAll("button")].find((entry) =>
      entry.textContent?.includes(text),
    );
    if (!found) throw new Error(`Missing button: ${text}`);
    return found;
  };
  try {
    await show(root, <AgentSkills />);
    await act(async () => button("New skill").click());
    expect(button("Save").disabled).toBe(true);
    expect(container.textContent).toContain("新建技能");
    expect(container.querySelector('[aria-label="SKILL.md"]')).toBeNull();
    fillSkill(container);
    await act(async () => button("Save").click());
    expect(api.create).toHaveBeenCalledOnce();
    expect(parseSkillMd(api.create.mock.calls[0]![0].content)).toMatchObject({
      name: "我的自定义技能",
      description: "整理: 纪要 #1",
      body: "1. 核实主题\n2. 提取待办",
    });
    expect(api.list).toHaveBeenCalledTimes(2);
    expect(button("greeting").disabled).toBe(true);
    await act(async () => button("greeting").click());
    expect(api.get).not.toHaveBeenCalled();
    await act(async () => refresh.resolve([skill]));
    expect(button("greeting").disabled).toBe(false);
    await act(async () => button("greeting").click());
    expect(container.querySelector("textarea")?.value).toBe("Hello");
  } finally {
    await act(async () => {
      refresh.resolve([skill]);
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("submits the chosen shared scope after losing management permission", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  organization.role = "admin";
  api.list.mockResolvedValue([]);
  api.create.mockRejectedValue(new ORPCError("FORBIDDEN"));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const button = (name: string) =>
    [...container.querySelectorAll("button")].find((entry) => entry.textContent === name)!;
  try {
    await show(root, <AgentSkills />);
    await act(async () => button("New skill").click());
    fillSkill(container);
    await act(async () =>
      container.querySelector<HTMLInputElement>("input[type=checkbox]")!.click(),
    );
    organization.role = "member";
    await show(root, <AgentSkills />);
    await act(async () => button("Save").click());
    expect(api.create).toHaveBeenLastCalledWith({
      content: expect.stringContaining("name: 我的自定义技能"),
      organization: true,
    });
    expect(container.textContent).toContain("Could not save skill");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  }
});

it("badges built-in skills and leaves plugin skills to their plugin", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const catalog: AgentSkillCatalogEntry[] = [
    {
      id: "builtin:Interrogate",
      name: "方案与变更独立审校",
      description: "只读审校变更。",
      source: "builtin",
      readOnly: true,
    },
    {
      id: "plugin:mail",
      name: "Triage mail",
      description: "Sort the inbox",
      source: "plugin",
      readOnly: true,
    },
    {
      id: "user-1",
      name: "greeting",
      description: "Greet politely",
      source: "user",
      readOnly: false,
    },
  ];
  api.list.mockReset();
  api.get.mockReset();
  api.list.mockResolvedValueOnce(catalog);
  api.get.mockImplementation(async ({ skillId }: { skillId: string }) => {
    const entry = catalog.find((skill) => skill.id === skillId);
    if (!entry) throw new Error(`Missing skill: ${skillId}`);
    return {
      ...entry,
      content: [
        "---",
        "name: 指南",
        "description: 测试",
        "---",
        "",
        "文档 https://www.torchling.com/explore/ ，登录 https://www.torchling.com/sign-in 。",
        "",
        "1. 核对",
        "2. 返回",
        "",
        "[危险](javascript:alert(1)) [本地](file:///test) [伪装](https://user@example.org/) ![图片](https://example.org/p.png) <script>alert(1)</script>",
      ].join("\n"),
      createdAt: "",
      updatedAt: "",
    };
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const button = (text: string) => {
    const found = [...container.querySelectorAll("button")].find((entry) =>
      entry.textContent?.includes(text),
    );
    if (!found) throw new Error(`Missing button: ${text}`);
    return found;
  };
  try {
    await show(root, <AgentSkills />);
    expect(button("方案与变更独立审校").textContent).toContain("官方");
    expect(button("方案与变更独立审校").textContent).toContain("只读审校变更。");
    // Plugin skills are listed by their plugin in the Skills dialog, not one by one here.
    expect(container.textContent).not.toContain("Triage mail");
    expect(button("greeting").textContent).toContain("自建");
    expect(button("greeting").textContent).not.toContain("Built-in");
    expect(button("greeting").textContent).not.toContain("Plugin");
    await act(async () => button("方案与变更独立审校").click());
    expect(container.querySelector("textarea,article img,article script")).toBeNull();
    expect(container.querySelectorAll("article ol li")).toHaveLength(2);
    const links = [...container.querySelectorAll("article a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "https://www.torchling.com/explore/",
      "https://www.torchling.com/sign-in",
    ]);
    for (const link of links) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
    const raw = container.querySelector("details")!;
    expect(raw.open).toBe(false);
    raw.querySelector("summary")!.click();
    expect(raw.open).toBe(true);
    expect(raw.querySelector("pre")?.textContent).toContain("name: 指南");
    expect(container.textContent).toContain("官方");
    expect(container.textContent).not.toContain("Delete");
    await act(async () =>
      button(import.meta.env.VITE_TORCHLING_V3 === "1" ? "返回技能列表" : "Close").click(),
    );
    expect(container.querySelector("article")).toBeNull();
    expect(button("New skill")).toBeTruthy();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("deletes a bot memory document after confirmation but never MEMORY.md", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const doc = (id: string, path: string) => ({
    id,
    scope: "bot" as const,
    botId: "bot-fixture",
    path,
    content: `# ${path}`,
    revision: 1,
    updatedAt: "",
  });
  api.list.mockReset();
  api.list.mockResolvedValue([]);
  memoryApi.list.mockResolvedValueOnce([
    doc("memory-index", "MEMORY.md"),
    doc("memory-project", "projects/retired.md"),
  ] as never);
  memoryApi.remove.mockResolvedValue({ ok: true });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const button = (text: string) => {
    const found = [...container.querySelectorAll("button")].find((entry) =>
      entry.textContent?.includes(text),
    );
    if (!found) throw new Error(`Missing button: ${text}`);
    return found;
  };
  try {
    await show(root, <KnowledgeSection botId="bot-fixture" />);
    await act(async () => button("MEMORY.md").click());
    expect(container.textContent).not.toContain("Delete");
    await act(async () => button("projects/retired.md").click());
    await act(async () => button("Delete").click());
    expect(memoryApi.remove).not.toHaveBeenCalled();
    memoryApi.list.mockResolvedValueOnce([doc("memory-index", "MEMORY.md")] as never);
    await act(async () => button("Confirm delete").click());
    await settle();
    expect(memoryApi.remove).toHaveBeenCalledWith({
      documentId: "memory-project",
      botId: "bot-fixture",
    });
    expect(memoryApi.list).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain("projects/retired.md");
    expect(container.textContent).toContain("MEMORY.md");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("downloads only each row’s saved markdown with its own filename", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const doc = {
    id: "memory-fixture",
    scope: "bot",
    botId: "bot-fixture",
    path: "MEMORY.md",
    content: "Fixture memory",
    revision: 1,
    updatedAt: "",
  };
  memoryApi.list
    .mockReset()
    .mockResolvedValue([
      doc,
      { ...doc, id: "other-fixture", path: "projects/notes.md", content: "Other document" },
    ] as never);
  api.list.mockResolvedValue([]);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await show(root, <KnowledgeSection botId="bot-fixture" />);
    const download = container.querySelector<HTMLButtonElement>('[aria-label="Download"]')!;
    expect(download).not.toBeNull();
    expect(download.parentElement?.textContent).toContain("MEMORY.md");
    memoryApi.list.mockResolvedValueOnce([
      { ...doc, content: "Latest saved memory", revision: 2 },
      { ...doc, id: "other-fixture", path: "projects/notes.md", content: "Other document" },
    ] as never);
    await act(async () => download.click());
    expect(memoryApi.list).toHaveBeenCalledTimes(2);
    expect(downloadArtifactBytes).toHaveBeenLastCalledWith(
      "MEMORY.md",
      "text/markdown",
      new TextEncoder().encode("Latest saved memory"),
    );
    const downloads = container.querySelectorAll<HTMLButtonElement>('[aria-label="Download"]');
    await act(async () => downloads[1]!.click());
    expect(downloadArtifactBytes).toHaveBeenLastCalledWith(
      "notes.md",
      "text/markdown",
      new TextEncoder().encode("Other document"),
    );
    expect(container.querySelector("h3")?.textContent).toBe("Memory");
    expect(container.querySelector("textarea")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("hides empty bot memory and limits long lists to five documents", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    memoryApi.list.mockReset().mockResolvedValueOnce([]);
    await show(root, <KnowledgeSection key="empty" botId="fixture" />);
    expect(host.textContent).toBe("");
    memoryApi.list.mockResolvedValueOnce(
      Array.from({ length: 7 }, (_, i) => ({
        id: `doc-${i}`,
        path: `notes/${i}.md`,
        content: "Fixture",
        revision: 1,
        scope: "bot",
        botId: "fixture",
        updatedAt: "",
      })) as never,
    );
    await show(root, <KnowledgeSection key="busy" botId="fixture" />);
    expect(host.textContent).not.toContain("notes/6.md");
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((node) => node.textContent === "Show more")!
        .click(),
    );
    expect(host.textContent).toContain("notes/6.md");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each([" \n", "# Fixture\n\n"])("hides empty memory: %j", async (content) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  memoryApi.list.mockResolvedValueOnce([{ id: "empty", path: "MEMORY.md", content }] as never);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await show(root, <KnowledgeSection botId="fixture" />);
    expect(host.textContent).not.toContain("Memory");
    expect(host.textContent).not.toContain("MEMORY.md");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("keeps the last cleared memory document available to reopen in the session", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const doc = { id: "memory", path: "MEMORY.md", content: "Saved memory", revision: 1 };
  memoryApi.list.mockReset().mockResolvedValueOnce([doc] as never);
  memoryApi.update.mockResolvedValueOnce({ ...doc, content: "", revision: 2 });
  const host = document.createElement("div");
  const root = createRoot(host);
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((node) => node.textContent === text)!;
  try {
    await show(root, <KnowledgeSection botId="fixture" />);
    await act(async () => button("MEMORY.md").click());
    await act(async () => {
      const field = host.querySelector("textarea")!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    memoryApi.list.mockResolvedValueOnce([{ ...doc, content: "", revision: 2 }] as never);
    await act(async () => button("Save").click());
    await settle();
    expect(memoryApi.update).toHaveBeenCalledWith({
      documentId: "memory",
      botId: "fixture",
      content: "",
      expectedRevision: 1,
    });
    expect(host.textContent).toContain("MEMORY.md");
    await act(async () => button("MEMORY.md").click());
    expect(host.querySelector("textarea")?.value).toBe("");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each(["missing", "failed"])(
  "does not export cached memory when the current read is %s",
  async (result) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const doc = { id: "memory", path: "MEMORY.md", content: "Cached memory", revision: 1 };
    memoryApi.list.mockReset().mockResolvedValueOnce([doc] as never);
    vi.mocked(downloadArtifactBytes).mockClear();
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await show(root, <KnowledgeSection botId="fixture" />);
      if (result === "missing") memoryApi.list.mockResolvedValueOnce([]);
      else memoryApi.list.mockRejectedValueOnce(new Error("offline"));
      await act(async () =>
        host.querySelector<HTMLButtonElement>('[aria-label="Download"]')!.click(),
      );
      expect(downloadArtifactBytes).not.toHaveBeenCalled();
      expect(host.textContent).toContain("Could not load");
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);

it("TLP1-15 explains local document formats inside a collapsed disclosure", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  memoryApi.list.mockReset().mockResolvedValue([]);
  try {
    await show(root, <KnowledgeSection botId="fixture" profile />);
    const details = host
      .querySelector<HTMLInputElement>('input[type="file"][accept*=".md"]')
      ?.closest("details");
    expect(details?.open).toBe(false);
    expect(details?.textContent).toContain("200 KB");
    expect(details?.textContent).toContain("预览并保存");
    expect(details?.querySelector("button")?.textContent).toContain("导入 Markdown");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
it("opens skills from the composer's cached list and saves back into it", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const entry = (id: string, name: string): AgentSkillCatalogEntry => ({
    id,
    name,
    description: "",
    source: "user",
    readOnly: false,
  });
  const sharedKey = spaceQueries(null, null).agentSkills.list.queryKey();
  queryClient.setQueryData(sharedKey, [entry("cached", "cached-skill")]);
  const resolveRead = deferred<AgentSkillCatalogEntry[]>();
  api.list
    .mockReset()
    .mockImplementationOnce(() => resolveRead.promise)
    .mockResolvedValueOnce([entry("cached", "cached-skill"), entry("new", "new-skill")]);
  api.create.mockReset().mockResolvedValue(entry("new", "new-skill"));
  const host = document.createElement("div");
  const root = createRoot(host);
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((node) => node.textContent?.includes(text));
  try {
    await show(root, <AgentSkills />);
    expect(button("cached-skill")).toBeTruthy();
    expect(api.list).toHaveBeenCalledTimes(1);
    await act(async () => button("New skill")!.click());
    fillSkill(host);
    await act(async () => button("Save")!.click());
    await settle();
    await act(async () => resolveRead.resolve([entry("cached", "cached-skill")]));
    await settle();
    expect(button("new-skill")).toBeTruthy();
    expect(queryClient.getQueryData(sharedKey)?.map((skill) => skill.id)).toEqual([
      "cached",
      "new",
    ]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("says how much memory no longer reaches the bot", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    memoryApi.list.mockReset().mockResolvedValue([
      {
        id: "doc-1",
        path: "MEMORY.md",
        content: "Fixture memory",
        revision: 1,
        scope: "bot",
        botId: "fixture",
        updatedAt: "",
      },
    ] as never);
    memoryApi.budget.mockResolvedValue({
      limitBytes: 32768,
      usedBytes: 32768,
      documents: [
        {
          scope: "bot",
          path: "MEMORY.md",
          revision: 1,
          totalBytes: 40960,
          includedBytes: 30720,
          truncated: true,
        },
      ],
      omitted: [
        {
          scope: "bot",
          path: "notes/old.md",
          revision: 1,
          totalBytes: 10240,
          includedBytes: 0,
          truncated: false,
        },
      ],
    } as never);

    await show(root, <KnowledgeSection botId="fixture" />);

    expect(host.textContent).toContain("About 20 KB of memory no longer reaches the bot.");
  } finally {
    memoryApi.budget.mockReset().mockResolvedValue({
      limitBytes: 32768,
      usedBytes: 0,
      documents: [],
      omitted: [],
    });
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

async function openMemory() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const doc = { id: "memory", path: "notes/plan.md", content: "Saved", revision: 1 };
  memoryApi.list.mockReset().mockResolvedValue([doc] as never);
  memoryApi.update.mockReset();
  memoryApi.remove.mockReset();
  memoryApi.budget.mockClear();
  const host = document.createElement("div");
  const root = createRoot(host);
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((node) => node.textContent === text)!;
  await show(root, <KnowledgeSection botId="fixture" />);
  await act(async () => button("notes/plan.md").click());
  await act(async () => {
    const field = host.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      field,
      "Edited",
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return {
    doc,
    host,
    button,
    async cleanup() {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

it("saves a memory document once, holds the editor meanwhile, then reads the list and budget again", async () => {
  const memory = await openMemory();
  try {
    const saving = deferred<object>();
    memoryApi.update.mockReturnValue(saving.promise);
    await act(async () => {
      memory.button("Save").click();
      memory.button("Save").click();
    });
    expect(memoryApi.update).toHaveBeenCalledTimes(1);
    expect(memory.host.querySelector("textarea")?.disabled).toBe(true);
    expect(memory.button("Cancel").disabled).toBe(true);
    expect(memory.button("notes/plan.md").disabled).toBe(true);

    const reads = [memoryApi.list.mock.calls.length, memoryApi.budget.mock.calls.length];
    const saved = { ...memory.doc, content: "Edited", revision: 2 };
    memoryApi.list.mockResolvedValue([saved] as never);
    await act(async () => saving.resolve(saved));
    await settle();
    expect(memoryApi.list).toHaveBeenCalledTimes(reads[0]! + 1);
    expect(memoryApi.budget).toHaveBeenCalledTimes(reads[1]! + 1);
    expect(memory.host.querySelector("textarea")).toBeNull();
    expect(memory.button("notes/plan.md").disabled).toBe(false);
  } finally {
    await memory.cleanup();
  }
});

it("says when a memory document was not saved or removed, and offers the editor again", async () => {
  const memory = await openMemory();
  try {
    memoryApi.update.mockRejectedValue(new Error("offline"));
    await act(async () => memory.button("Save").click());
    await settle();
    expect(memory.host.textContent).toContain("Could not save");
    expect(memory.host.querySelector("textarea")?.disabled).toBe(false);
    expect(memory.host.querySelector("textarea")?.value).toBe("Edited");

    memoryApi.remove.mockRejectedValue(new Error("offline"));
    await act(async () => memory.button("Delete").click());
    await act(async () => memory.button("Confirm delete").click());
    await settle();
    expect(memory.host.textContent).toContain("Could not remove");
    expect(memory.host.textContent).not.toContain("Could not save");
    expect(memory.button("Confirm delete").disabled).toBe(false);
    expect(memoryApi.list).toHaveBeenCalledTimes(1);
  } finally {
    await memory.cleanup();
  }
});

it("keeps Markdown metadata, intent and body when switching editors", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.list.mockReset().mockResolvedValue([]);
  api.create.mockReset().mockResolvedValue({});
  const host = document.createElement("div");
  const root = createRoot(host);
  const click = (name: string) =>
    act(async () =>
      [...host.querySelectorAll("button")].find((b) => b.textContent === name)!.click(),
    );
  try {
    await show(root, <AgentSkills />);
    await click("New skill");
    fillSkill(host);
    await click("切换到 Markdown 源码编辑");
    const source = host.querySelector("textarea")!;
    expect(parseSkillMd(source.value)).toMatchObject({
      name: "我的自定义技能",
      description: "整理: 纪要 #1",
    });
    edit(
      source,
      "---\nname: 会议纪要\ndescription: 提取行动项\ntags: [会议]\n---\n\n请列出行动项。",
    );
    await click("返回表单编辑");
    expect(host.querySelector<HTMLInputElement>('input[id$="-name"]')!.value).toBe("会议纪要");
    edit(host.querySelector("textarea")!, "请列出行动项和期限。");
    await click("Save");
    expect(parseSkillMd(api.create.mock.calls[0]![0].content)).toMatchObject({
      name: "会议纪要",
      description: "提取行动项",
      frontmatter: { tags: ["会议"] },
      body: "请列出行动项和期限。",
    });
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("previews partial drafts and never discards invalid source on return", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.list.mockReset().mockResolvedValue([]);
  api.create.mockReset();
  const host = document.createElement("div");
  const root = createRoot(host);
  const button = (name: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === name)!;
  const click = (name: string) => act(async () => button(name).click());
  try {
    await show(root, <AgentSkills />);
    await click("New skill");
    await click("切换到 Markdown 源码编辑");
    expect(host.querySelector("textarea")?.value).toContain("---\nname:");
    expect(button("Save").disabled).toBe(true);
    await click("返回表单编辑");
    edit(host.querySelector<HTMLInputElement>('input[id$="-name"]')!, "保留名称");
    await click("切换到 Markdown 源码编辑");
    expect(host.querySelector("textarea")?.value).toContain("保留名称");
    await click("返回表单编辑");
    expect(host.querySelector<HTMLInputElement>('input[id$="-name"]')?.value).toBe("保留名称");
    await click("切换到 Markdown 源码编辑");
    edit(host.querySelector("textarea")!, "不完整的源码");
    await click("返回表单编辑");
    expect(host.querySelector('[role="alert"]')).toBeTruthy();
    expect(host.querySelector("textarea")?.value).toBe("不完整的源码");
    await click("Save");
    expect(api.create).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("sends expectedUpdatedAt when saving a custom skill opened through displayLane", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const skill = {
    id: "custom-1",
    name: "我的纪要",
    description: "个人纪要",
    source: "user" as const,
    readOnly: false,
    content: "旧正文",
    createdAt: "2026-12-26T00:00:00.000Z",
    updatedAt: "2026-12-26T01:00:00.000Z",
  };
  api.list.mockReset().mockResolvedValue([skill]);
  api.get.mockReset().mockResolvedValue(skill);
  api.update.mockReset().mockResolvedValue({ ...skill, content: "新正文" });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const button = (text: string) => {
    const found = [...container.querySelectorAll("button")].find((entry) =>
      entry.textContent?.includes(text),
    );
    if (!found) throw new Error(`Missing button: ${text}`);
    return found;
  };
  try {
    await show(root, <AgentSkills displayLane="custom" />);
    await act(async () => button("我的纪要").click());
    const editor = container.querySelector("textarea")!;
    edit(editor, "新正文");
    await act(async () => button("Save").click());
    await settle();
    expect(api.update).toHaveBeenCalledWith({
      skillId: "custom-1",
      content: "新正文",
      expectedUpdatedAt: "2026-12-26T01:00:00.000Z",
    });
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("keeps plugin skills out of the enterprise display lane", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.list.mockReset().mockResolvedValue([
    {
      id: "plugin:mail",
      name: "Triage mail",
      description: "Sort the inbox",
      source: "plugin",
      readOnly: true,
    },
    {
      id: "org-upload-1",
      name: "企业上传的设计规范",
      description: "托管规范",
      source: "user",
      organization: true,
      readOnly: false,
    },
  ]);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await show(root, <AgentSkills displayLane="enterprise" />);
    expect(container.textContent).toContain("企业上传的设计规范");
    expect(container.textContent).not.toContain("Triage mail");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
