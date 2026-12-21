// @vitest-environment jsdom

import { ORPCError } from "@orpc/client";
import { deferred, flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), get: vi.fn() }));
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

vi.mock("../../lib/spaces/organizations", () => ({
  useOrganizations: () => ({
    organizations: [organization],
    activeOrganizationId: organization.id,
  }),
}));

import { KnowledgeSection } from "./KnowledgeSection";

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

it("searches knowledge documents through the server and clears back to the full list", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const doc = {
    id: "doc-search",
    scope: "bot",
    botId: "bot-fixture",
    path: "notes/plan.md",
    content: "本项目采用隔离架构与验收闭环。",
    revision: 1,
    updatedAt: "2026-12-14T00:00:00.000Z",
  };
  memoryApi.list.mockReset().mockResolvedValue([doc] as never);
  memoryApi.search.mockReset().mockResolvedValue({
    items: [
      {
        id: doc.id,
        scope: doc.scope,
        botId: doc.botId,
        path: doc.path,
        revision: doc.revision,
        updatedAt: doc.updatedAt,
        snippet: "本项目采用隔离架构与验收闭环。",
      },
    ],
    nextCursor: null,
  } as never);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await show(root, <KnowledgeSection botId="bot-fixture" />);
    const search = host.querySelector<HTMLInputElement>('input[aria-label="搜索知识库"]');
    if (!search) throw new Error("missing knowledge search input");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        search,
        "架构",
      );
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    await vi.waitFor(() => {
      expect(memoryApi.search).toHaveBeenCalledWith(
        { query: "架构", scope: "bot", botId: "bot-fixture", limit: 20 },
        expect.anything(),
      );
      expect(host.textContent).toContain("notes/plan.md");
      expect(host.textContent).toContain("采用隔离架构");
    });
    const clear = [...host.querySelectorAll("button")].find(
      (node) => node.textContent === "清空搜索",
    );
    await act(async () => clear!.click());
    expect(search.value).toBe("");
    expect(host.textContent).toContain("notes/plan.md");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("searches locally while the server search is pending and filters by path or content", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const docs = [
    {
      id: "doc-1",
      scope: "bot",
      botId: "fixture",
      path: "notes/alpha.md",
      content: "alpha content",
      revision: 1,
      updatedAt: "",
    },
    {
      id: "doc-2",
      scope: "bot",
      botId: "fixture",
      path: "notes/beta.md",
      content: "beta content",
      revision: 1,
      updatedAt: "",
    },
  ];
  const pending = deferred<{ items: unknown[]; nextCursor: string | null }>();
  memoryApi.list.mockReset().mockResolvedValue(docs as never);
  memoryApi.search.mockReset().mockReturnValue(pending.promise as never);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await show(root, <KnowledgeSection botId="fixture" />);
    const search = host.querySelector<HTMLInputElement>('input[aria-label="搜索知识库"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        search,
        "beta",
      );
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.textContent).toContain("notes/beta.md");
    expect(host.textContent).not.toContain("notes/alpha.md");
    await act(async () => pending.resolve({ items: [], nextCursor: null }));
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("continues server search with the returned cursor and opens the full document", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const first = {
    id: "doc-first",
    scope: "bot",
    botId: "bot-fixture",
    path: "notes/first.md",
    content: "第一份完整正文",
    revision: 1,
    updatedAt: "2026-12-14T02:00:00.000Z",
  };
  const second = {
    id: "doc-second",
    scope: "bot",
    botId: "bot-fixture",
    path: "notes/second.md",
    content: "第二份完整正文",
    revision: 1,
    updatedAt: "2026-12-14T01:00:00.000Z",
  };
  memoryApi.list.mockReset().mockResolvedValue([first, second] as never);
  memoryApi.search
    .mockReset()
    .mockResolvedValueOnce({
      items: [
        {
          id: first.id,
          scope: first.scope,
          botId: first.botId,
          path: first.path,
          revision: first.revision,
          updatedAt: first.updatedAt,
          snippet: "第一份摘要",
        },
      ],
      nextCursor: "cursor-page-2",
    } as never)
    .mockResolvedValueOnce({
      items: [
        {
          id: second.id,
          scope: second.scope,
          botId: second.botId,
          path: second.path,
          revision: second.revision,
          updatedAt: second.updatedAt,
          snippet: "第二份摘要",
        },
      ],
      nextCursor: null,
    } as never);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await show(root, <KnowledgeSection botId="bot-fixture" />);
    const search = host.querySelector<HTMLInputElement>('input[aria-label="搜索知识库"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        search,
        "摘要",
      );
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(host.textContent).toContain("第一份摘要"));
    expect(host.textContent).not.toContain("第二份摘要");
    const more = [...host.querySelectorAll("button")].find(
      (node) => node.textContent === "继续检索",
    );
    expect(more).toBeDefined();
    await act(async () => more!.click());
    await vi.waitFor(() => {
      expect(memoryApi.search).toHaveBeenLastCalledWith(
        {
          query: "摘要",
          scope: "bot",
          botId: "bot-fixture",
          limit: 20,
          cursor: "cursor-page-2",
        },
        expect.anything(),
      );
      expect(host.textContent).toContain("第二份摘要");
    });
    expect(
      [...host.querySelectorAll("button")].some((node) => node.textContent === "继续检索"),
    ).toBe(false);
    await act(async () => {
      [...host.querySelectorAll("button")]
        .find((node) => node.textContent?.includes("notes/first.md"))!
        .click();
    });
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("第一份完整正文"),
    );
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("pages the 23-document default-page example and opens the remaining two hits by id", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const docs = Array.from({ length: 23 }, (_, index) => {
    const id = `doc-${String(index + 1).padStart(3, "0")}`;
    return {
      id,
      scope: "bot",
      botId: "bot-fixture",
      path: `notes/${id}.md`,
      content: `完整正文 ${id}`,
      revision: 1,
      updatedAt: `2026-12-14T00:00:${String(23 - index).padStart(2, "0")}.000Z`,
    };
  });
  const hit = (doc: (typeof docs)[number]) => ({
    id: doc.id,
    scope: doc.scope,
    botId: doc.botId,
    path: doc.path,
    revision: doc.revision,
    updatedAt: doc.updatedAt,
    snippet: `摘要 ${doc.path}`,
  });
  memoryApi.list.mockReset().mockResolvedValue(docs as never);
  memoryApi.search
    .mockReset()
    .mockResolvedValueOnce({
      items: docs.slice(1, 21).map(hit),
      nextCursor: "cursor-page-2",
    } as never)
    .mockResolvedValueOnce({
      items: docs.slice(21, 23).map(hit),
      nextCursor: null,
    } as never);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await show(root, <KnowledgeSection botId="bot-fixture" />);
    const search = host.querySelector<HTMLInputElement>('input[aria-label="搜索知识库"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        search,
        "摘要",
      );
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => {
      expect(host.textContent).toContain("notes/doc-002.md");
      expect(host.textContent).toContain("notes/doc-021.md");
    });
    expect(host.textContent).not.toContain("notes/doc-022.md");
    const more = [...host.querySelectorAll("button")].find(
      (node) => node.textContent === "继续检索",
    );
    expect(more).toBeDefined();
    await act(async () => more!.click());
    await vi.waitFor(() => {
      expect(memoryApi.search).toHaveBeenLastCalledWith(
        {
          query: "摘要",
          scope: "bot",
          botId: "bot-fixture",
          limit: 20,
          cursor: "cursor-page-2",
        },
        expect.anything(),
      );
      expect(host.textContent).toContain("notes/doc-022.md");
      expect(host.textContent).toContain("notes/doc-023.md");
    });
    expect(
      [...host.querySelectorAll("button")].some((node) => node.textContent === "继续检索"),
    ).toBe(false);
    await act(async () => {
      [...host.querySelectorAll("button")]
        .find((node) => node.textContent?.includes("notes/doc-023.md"))!
        .click();
    });
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("完整正文 doc-023"),
    );
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("creates a knowledge document from the dialog and shows it in the list", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  memoryApi.list.mockReset().mockResolvedValue([] as never);
  memoryApi.create
    .mockReset()
    .mockImplementation(async (input: { path: string; content: string }) => ({
      id: "doc-created",
      scope: "bot",
      botId: "bot-fixture",
      path: input.path,
      content: input.content,
      revision: 1,
      updatedAt: "2026-12-14T00:00:00.000Z",
    }));
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await show(root, <KnowledgeSection botId="bot-fixture" profile />);
    await act(async () =>
      [...host.querySelectorAll("button")].find((node) => node.textContent === "新建文档")!.click(),
    );
    const path = host.querySelector<HTMLInputElement>('input[aria-label="文档路径"]')!;
    const body = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="文档正文"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        path,
        "notes/guide.md",
      );
      path.dispatchEvent(new Event("input", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        body,
        "# 指南\n\n正文",
      );
      body.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      host
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await vi.waitFor(() => {
      expect(memoryApi.create).toHaveBeenCalledWith({
        scope: "bot",
        botId: "bot-fixture",
        path: "notes/guide.md",
        content: "# 指南\n\n正文",
      });
      expect(host.querySelector('[role="dialog"]')).toBeNull();
      expect(host.textContent).toContain("notes/guide.md");
    });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("imports a local markdown file into the form and submits memory.create", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  memoryApi.list.mockReset().mockResolvedValue([] as never);
  memoryApi.create
    .mockReset()
    .mockImplementation(async (input: { path: string; content: string }) => ({
      id: "doc-import",
      scope: "user",
      botId: null,
      path: input.path,
      content: input.content,
      revision: 1,
      updatedAt: "2026-12-14T00:00:00.000Z",
    }));
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await show(root, <KnowledgeSection botId="bot-fixture" profile />);
    const input = host.querySelector<HTMLInputElement>('input[aria-label="导入 Markdown 文件"]')!;
    const file = new File(["# 导入文档\n\n内容"], "导入说明.md", { type: "text/markdown" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLInputElement>('input[aria-label="文档路径"]')?.value).toBe(
        "导入说明.md",
      ),
    );
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="文档正文"]')?.value).toBe(
      "# 导入文档\n\n内容",
    );
    await act(async () =>
      host
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await vi.waitFor(() =>
      expect(memoryApi.create).toHaveBeenCalledWith({
        scope: "bot",
        botId: "bot-fixture",
        path: "导入说明.md",
        content: "# 导入文档\n\n内容",
      }),
    );
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("shows a conflict error when creating a duplicate knowledge document", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  memoryApi.list.mockReset().mockResolvedValue([] as never);
  memoryApi.create
    .mockReset()
    .mockRejectedValue(new ORPCError("CONFLICT", { message: "同名知识文档已存在，请更换路径。" }));
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await show(root, <KnowledgeSection botId="bot-fixture" profile />);
    await act(async () =>
      [...host.querySelectorAll("button")].find((node) => node.textContent === "新建文档")!.click(),
    );
    const path = host.querySelector<HTMLInputElement>('input[aria-label="文档路径"]')!;
    const body = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="文档正文"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        path,
        "notes/dup.md",
      );
      path.dispatchEvent(new Event("input", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        body,
        "内容",
      );
      body.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      host
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await vi.waitFor(() => {
      expect(host.querySelector('[role="dialog"]')).not.toBeNull();
      expect(host.textContent).toContain("同名知识文档已存在");
    });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("says a document changed elsewhere instead of failing the save, and reads the latest", async () => {
  const memory = await openMemory();
  try {
    memoryApi.update.mockRejectedValue(new ORPCError("CONFLICT", { message: "Changed" }));
    memoryApi.list.mockResolvedValue([{ ...memory.doc, content: "Theirs", revision: 2 }] as never);
    await act(async () => memory.button("Save").click());
    await settle();
    expect(memory.host.textContent).toContain("Document changed. Reopen to edit");
    expect(memory.host.textContent).not.toContain("Could not save");
    expect(memoryApi.list).toHaveBeenCalledTimes(2);
    expect(memory.host.querySelector("textarea")?.value).toBe("Edited");
    expect(memory.button("Save").disabled).toBe(true);
  } finally {
    await memory.cleanup();
  }
});
