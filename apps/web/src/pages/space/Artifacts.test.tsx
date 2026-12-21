// @vitest-environment jsdom

import { deferred, flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { authorizedArtifact, waitHost } from "../../components/doc-host/artifact-host-fixture";

const api = vi.hoisted(() => ({
  listSpace: vi.fn(),
  remove: vi.fn(),
  create: vi.fn(),
  listVersions: vi.fn(),
  getById: vi.fn(),
  copy: vi.fn(),
}));
vi.mock("../../lib/copy-text", () => ({ useCopyText: () => [false, api.copy] }));
const rpcClient = vi.hoisted(() => ({ artifacts: api, bootstrap: vi.fn() }));
const uiLocale = vi.hoisted(() => ({ current: "en" }));
const bootstrap = vi.hoisted(() => ({ bots: [] as unknown[] }));
vi.mock("../../lib/query/rpc", () => ({
  rpc: rpcClient,
  rpcForSpace: () => rpcClient,
  createSpaceRpc: () => rpcClient,
  selectedSpaceId: () => null,
}));
vi.mock("../../lib/bootstrap", () => ({
  takeInitialBootstrap: vi.fn(async () => ({ bots: bootstrap.bots })),
}));
vi.mock("../../lib/pages/artifact-open", () => ({
  decodeArtifactBase64: (source: string) => new TextEncoder().encode(atob(source)),
  downloadArtifactBytes: vi.fn(),
}));
vi.mock("../../lib/locale/relative-time", () => ({ formatRelativeTime: () => "just now" }));
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => text + part + (values[index] ?? ""), "");
  return {
    useLingui: () => ({ t, i18n: { locale: uiLocale.current } }),
    Trans: ({ children }: { children: ReactNode }) => children,
  };
});
vi.mock("@rakazo/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@rakazo/ui-web", () => {
  const Container = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    DialogDescription: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
    AlertDialog: ({ children }: { children?: ReactNode }) => (
      <div role="alertdialog">{children}</div>
    ),
    AlertDialogAction: ({
      variant: _variant,
      ...props
    }: ComponentProps<"button"> & { variant?: string }) => <button {...props} />,
    AlertDialogCancel: Container,
    AlertDialogContent: Container,
    AlertDialogDescription: Container,
    AlertDialogFooter: Container,
    AlertDialogHeader: Container,
    AlertDialogTitle: Container,
    BotAvatar: () => <span />,
    CopyTextFallback: () => null,
    Spinner: (props: ComponentProps<"svg">) => <svg role="status" {...props} />,
    Button: (props: ComponentProps<"button">) => <button {...props} />,
    buttonVariants: () => "",
    Dialog: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
      open ? <div role="dialog">{children}</div> : null,
    DialogContent: ({ children, role, onKeyDown }: ComponentProps<"dialog">) => (
      <dialog open role={role} onKeyDown={onKeyDown}>
        {children}
      </dialog>
    ),
    DialogFooter: Container,
    DialogHeader: Container,
    DialogTitle: Container,
    Field: Container,
    FieldError: ({ children }: { children?: ReactNode }) => <div role="alert">{children}</div>,
    FieldGroup: Container,
    FieldLabel: ({ children }: ComponentProps<"label">) => <span>{children}</span>,
    Input: (props: ComponentProps<"input">) => <input {...props} />,
    Textarea: (props: ComponentProps<"textarea">) => <textarea {...props} />,
    Empty: Container,
    EmptyDescription: Container,
    EmptyHeader: Container,
    EmptyMedia: Container,
    EmptyTitle: Container,
    ListSearchInput: ({
      query,
      setQuery,
      label,
    }: {
      query: string;
      setQuery: (query: string) => void;
      label: string;
    }) => (
      <input aria-label={label} value={query} onChange={(event) => setQuery(event.target.value)} />
    ),
    OptionSelect: ({
      options,
      value,
      onValueChange,
      "aria-label": label,
    }: {
      options: { value: string; label: string }[];
      value: string;
      onValueChange: (value: string) => void;
      "aria-label": string;
    }) => (
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    ),
    SectionHeading: Container,
    Select: Container,
    SelectContent: Container,
    SelectGroup: Container,
    SelectItem: Container,
    SelectTrigger: Container,
    SelectValue: () => null,
    ToggleGroup: Container,
    ToggleGroupItem: Container,
    Tooltip: Container,
    TooltipContent: () => null,
    TooltipTrigger: ({ render }: { render: ReactNode }) => render,
    toast: { error: vi.fn() },
  };
});

import { ArtifactsPage } from "./Artifacts";

function artifact(name: string, id: string, createdAt = new Date().toISOString()) {
  return {
    id,
    botId: null,
    groupId: null,
    runId: null,
    name,
    description: null,
    mimeType: "text/markdown",
    size: 128,
    version: 1,
    createdAt,
    versionCount: 1,
  };
}

function typeSearch(container: HTMLElement, value: string) {
  const input = container.querySelector("input[aria-label='Search artifacts']");
  if (!(input instanceof HTMLInputElement)) throw new Error("missing search input");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

let queryClient: QueryClient;
beforeEach(() => {
  uiLocale.current = "en";
  bootstrap.bots = [{ id: "bot-1", name: "Helper" }];
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

async function renderArtifacts(
  entry = "/app/artifacts",
  options: React.ComponentProps<typeof ArtifactsPage> = {},
) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const rerender = () =>
    act(async () =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[entry]}>
            <Routes>
              <Route path="/app/artifacts/:artifactId?" element={<ArtifactsPage {...options} />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      ),
    );
  await rerender();
  // Let query results reach the screen.
  if (vi.isFakeTimers()) {
    await act(async () => vi.advanceTimersByTimeAsync(0));
  } else {
    await act(flush);
  }
  return {
    container,
    rerender,
    async cleanup() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

it("opens the Artifacts screen and lists what listSpace returns", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.listSpace.mockResolvedValue({
    items: [artifact("Q3 Content Calendar", "artifact-1")],
    nextCursor: null,
  });
  const page = await renderArtifacts();
  try {
    expect(page.container.textContent).toContain("Artifacts");
    expect(page.container.textContent).toContain("Q3 Content Calendar");
    expect(page.container.querySelector("a[href='/app']")?.getAttribute("aria-label")).toBe("Back");
    expect(page.container.querySelector("[data-testid='app-rail']")).toBeNull();
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("keeps loading later pages when search hides the current snapshot", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.listSpace.mockImplementation(async (input: { cursor?: string }) => {
    if (!input.cursor) {
      return { items: [artifact("Alpha notes", "artifact-1")], nextCursor: "artifact-1" };
    }
    return { items: [artifact("Beta report", "artifact-2")], nextCursor: null };
  });
  const page = await renderArtifacts();
  try {
    expect(page.container.textContent).toContain("Alpha notes");
    const search = page.container.querySelector<HTMLButtonElement>('button[aria-label="Search"]');
    expect(search).toBeTruthy();
    await act(async () => {
      search?.click();
    });
    await act(async () => {
      typeSearch(page.container, "Beta");
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(page.container.textContent).toContain("Beta report");
      });
    });
    expect(page.container.textContent).not.toContain("Alpha notes");
    expect(api.listSpace).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: "artifact-1" }),
      expect.anything(),
    );
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("finds an accented name typed in the other normalization form", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.listSpace.mockResolvedValue({
    items: [artifact("José notes", "artifact-1")],
    nextCursor: null,
  });
  const page = await renderArtifacts();
  try {
    const search = page.container.querySelector<HTMLButtonElement>('button[aria-label="Search"]');
    await act(async () => {
      search?.click();
    });
    await act(async () => {
      typeSearch(page.container, "JOSÉ");
    });
    expect(page.container.textContent).toContain("José notes");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("still offers Load more when filters match nothing on the loaded page", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let releaseSecondPage: (() => void) | undefined;
  const secondPage = new Promise<{
    items: ReturnType<typeof artifact>[];
    nextCursor: string | null;
  }>((resolve) => {
    releaseSecondPage = () =>
      resolve({ items: [artifact("Beta report", "artifact-2")], nextCursor: null });
  });
  api.listSpace.mockImplementation(async (input: { cursor?: string }) => {
    if (!input.cursor) {
      return { items: [artifact("Alpha notes", "artifact-1")], nextCursor: "artifact-1" };
    }
    return secondPage;
  });
  const page = await renderArtifacts();
  try {
    await act(async () => {
      page.container.querySelector<HTMLButtonElement>('button[aria-label="Search"]')?.click();
    });
    await act(async () => {
      typeSearch(page.container, "Beta");
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(page.container.querySelector('button[aria-label="Load more"]')).not.toBeNull();
      });
    });
    expect(page.container.textContent).not.toContain("Beta report");
    await act(async () => {
      releaseSecondPage?.();
      await secondPage;
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(page.container.textContent).toContain("Beta report");
      });
    });
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("reopens with cached artifacts and refreshes them in the background", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.listSpace.mockReset().mockResolvedValue({
    items: [artifact("Cached notes", "artifact-1")],
    nextCursor: null,
  });
  const first = await renderArtifacts();
  expect(first.container.textContent).toContain("Cached notes");
  await first.cleanup();
  await queryClient.invalidateQueries();

  const finish = deferred<{ items: ReturnType<typeof artifact>[]; nextCursor: null }>();
  api.listSpace.mockImplementationOnce(() => finish.promise);
  const page = await renderArtifacts();
  try {
    // Painted from the cache while the refresh is still out, with no spinner.
    expect(page.container.textContent).toContain("Cached notes");
    expect(page.container.querySelector('[aria-label="Loading…"]')).toBeNull();
    await act(async () =>
      finish.resolve({ items: [artifact("Fresh report", "artifact-2")], nextCursor: null }),
    );
    await act(async () => {
      await vi.waitFor(() => expect(page.container.textContent).toContain("Fresh report"));
    });
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it.each([
  { locale: "fr", legacy: false },
  { locale: "de", legacy: false },
  { locale: "fr", legacy: true },
])(
  "starts This week on Monday in $locale (without Intl week info: $legacy)",
  async ({ locale, legacy }) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    if (legacy) {
      const browserIntl = Object.create(Intl);
      Object.defineProperty(browserIntl, "Locale", {
        value: class {
          constructor(readonly baseName: string) {}
        },
      });
      vi.stubGlobal("Intl", browserIntl);
    }
    vi.useFakeTimers();
    const sunday = new Date(2026, 10, 15, 23, 59, 59);
    vi.setSystemTime(sunday);
    api.listSpace.mockReset().mockResolvedValue({
      items: [
        artifact("Monday report", "monday", new Date(2026, 10, 9, 0, 0, 0).toISOString()),
        artifact("Sunday report", "sunday", sunday.toISOString()),
      ],
      nextCursor: null,
    });
    const page = await renderArtifacts();
    try {
      const select = page.container.querySelector<HTMLSelectElement>(
        'select[aria-label="Filter by date"]',
      )!;
      await act(async () => {
        select.value = "week";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      // English and Hebrew keep their Sunday week start; French and German include last Monday.
      expect(page.container.textContent).toContain("Sunday report");
      expect(page.container.textContent).not.toContain("Monday report");
      uiLocale.current = locale;
      await page.rerender();
      expect(page.container.textContent).toContain("Monday report");
      uiLocale.current = "he";
      await page.rerender();
      expect(page.container.textContent).not.toContain("Monday report");
      expect(page.container.textContent).toContain("Sunday report");
      uiLocale.current = locale;
      await page.rerender();
      expect(page.container.textContent).toContain("Monday report");

      await act(async () => vi.advanceTimersByTimeAsync(1000));
      expect(page.container.textContent).not.toContain("Monday report");
      expect(page.container.textContent).not.toContain("Sunday report");
    } finally {
      await page.cleanup();
      queryClient.clear();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  },
);

it("keeps real column headers and no data rows in an empty embedded file list", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.listSpace.mockResolvedValue({ items: [], nextCursor: null });
  const page = await renderArtifacts("/app/artifacts", { surface: "embedded" });
  try {
    await vi.waitFor(() =>
      expect(page.container.querySelector("thead")?.textContent).toContain("文件名"),
    );
    expect(page.container.querySelectorAll("tbody tr")).toHaveLength(0);
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("opens a scoped file from the embedded table and uses the normal delete confirmation", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.listSpace.mockResolvedValue({ items: [artifact("计划", "plan")], nextCursor: null });
  const page = await renderArtifacts("/app/artifacts?spaceId=project", { surface: "embedded" });
  try {
    await vi.waitFor(() =>
      expect(page.container.querySelector("tbody tr a")?.getAttribute("href")).toBe(
        "/app/artifacts/plan?spaceId=project",
      ),
    );
    expect(page.container.querySelector("tbody tr")?.textContent).toContain("128 B");
    await act(async () => page.container.querySelector<HTMLButtonElement>("tbody button")!.click());
    expect(page.container.querySelector('[role="alertdialog"]')?.textContent).toContain("计划");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("does not retry an old family link as a raw file after a version-access denial", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.listSpace.mockResolvedValue({ items: [], nextCursor: null });
  api.listVersions.mockReset().mockRejectedValue({ code: "FORBIDDEN", status: 403 });
  api.getById.mockClear();
  const onUnavailable = vi.fn();
  const onViewed = vi.fn();
  const page = await renderArtifacts("/app/artifacts/revoked", { onUnavailable, onViewed });
  try {
    await act(flush);
    expect(api.listVersions).toHaveBeenCalledTimes(1);
    expect(onUnavailable).toHaveBeenCalledWith("revoked");
    expect(onViewed).not.toHaveBeenCalled();
    expect(api.getById).not.toHaveBeenCalled();
    expect(page.container.querySelector("[data-file-preview-body]")).toBeNull();
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("removes an open preview and its download when focus revalidation is denied", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const file = {
    ...artifact("notes.md", "artifact-1"),
    mimeType: "text/plain",
    contentBase64: btoa("untrusted fallback"),
  };
  api.listSpace.mockResolvedValue({ items: [file], nextCursor: null });
  api.listVersions.mockReset().mockResolvedValue([file]);
  const network = authorizedArtifact("sensitive", "text/plain");
  api.getById.mockReset().mockResolvedValue(file);
  const onViewed = vi.fn();
  const page = await renderArtifacts("/app/artifacts/artifact-1", { onViewed });
  try {
    await waitHost(".cm-content");
    await vi.waitFor(async () => {
      await act(flush);
      expect(document.body.textContent).toContain("sensitive");
      expect(document.querySelector('[aria-label="下载原件"]')).not.toBeNull();
      expect(onViewed).toHaveBeenCalledWith("artifact-1");
    });
    api.listVersions.mockRejectedValue({ code: "FORBIDDEN", status: 403 });
    api.listSpace.mockRejectedValue({ code: "FORBIDDEN", status: 403 });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await flush();
    });
    await vi.waitFor(async () => {
      await act(flush);
      expect(document.body.textContent).not.toContain("sensitive");
      expect(document.querySelector('[aria-label="下载原件"],[data-testid=doc-host]')).toBeNull();
      expect(page.container.textContent).not.toContain("notes.md");
      expect(page.container.textContent).not.toContain("Download");
    });
    expect(api.getById).not.toHaveBeenCalled();
    expect(network.mock.calls.some(([url]) => String(url).endsWith("/doc/tickets"))).toBe(true);
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it.each([
  ["today", new Date(2026, 10, 12, 23, 59, 59)],
  ["week", new Date(2026, 10, 14, 23, 59, 59)],
  ["month", new Date(2026, 10, 30, 23, 59, 59)],
])("refreshes the %s filter at the local calendar boundary", async (filter, before) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.setSystemTime(before);
  api.listSpace.mockResolvedValue({
    items: [artifact("Previous period file", "old", before.toISOString())],
    nextCursor: null,
  });
  const page = await renderArtifacts();
  try {
    const select = page.container.querySelector<HTMLSelectElement>(
      'select[aria-label="Filter by date"]',
    );
    expect(select).not.toBeNull();
    await act(async () => {
      if (select) select.value = filter;
      select?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(page.container.textContent).toContain("Previous period file");
    await act(async () => vi.advanceTimersByTimeAsync(999));
    expect(page.container.textContent).toContain("Previous period file");
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(page.container.textContent).not.toContain("Previous period file");
    await act(async () => {
      if (select) select.value = "all";
      select?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(page.container.textContent).toContain("Previous period file");
  } finally {
    await page.cleanup();
    queryClient.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

async function askToDelete(page: { container: HTMLElement }) {
  await act(async () =>
    page.container.querySelector<HTMLButtonElement>('button[aria-label^="Delete"]')!.click(),
  );
  const dialog = () => page.container.querySelector('[role="alertdialog"]');
  return {
    dialog,
    confirm: () =>
      [...(dialog()?.querySelectorAll("button") ?? [])].find((button) =>
        /^(Delete|Deleting…)$/.test(button.textContent ?? ""),
      ),
  };
}

it("deletes an artifact once, holds the confirmation meanwhile, then reads the list again", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.listSpace.mockReset().mockResolvedValue({
    items: [artifact("notes.md", "artifact-1"), artifact("plan.md", "artifact-2")],
    nextCursor: null,
  });
  const removing = deferred<void>();
  api.remove.mockReset().mockReturnValue(removing.promise);
  const page = await renderArtifacts();
  try {
    const { dialog, confirm } = await askToDelete(page);
    await act(async () => {
      confirm()!.click();
      confirm()!.click();
    });
    expect(api.remove.mock.calls).toEqual([[{ artifactId: "artifact-1" }]]);
    expect(confirm()?.disabled).toBe(true);
    expect(confirm()?.textContent).toBe("Deleting…");

    api.listSpace.mockResolvedValue({
      items: [artifact("plan.md", "artifact-2")],
      nextCursor: null,
    });
    await act(async () => removing.resolve());
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(api.listSpace).toHaveBeenCalledTimes(2);
    expect(page.container.textContent).not.toContain("notes.md");
    expect(page.container.textContent).toContain("plan.md");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("drops a deleted artifact from the list even when the list cannot be read again", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.listSpace.mockReset().mockResolvedValue({
    items: [artifact("notes.md", "artifact-1"), artifact("plan.md", "artifact-2")],
    nextCursor: null,
  });
  api.remove.mockReset().mockResolvedValue(undefined);
  const page = await renderArtifacts();
  try {
    const { dialog, confirm } = await askToDelete(page);
    api.listSpace.mockRejectedValue(new TypeError("Failed to fetch"));
    await act(async () => confirm()!.click());
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(page.container.textContent).not.toContain("notes.md");
    expect(page.container.textContent).toContain("plan.md");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("creates a markdown document from the toolbar dialog and refreshes the list", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.listSpace
    .mockReset()
    .mockResolvedValueOnce({ items: [], nextCursor: null })
    .mockResolvedValue({ items: [artifact("方案.md", "artifact-doc")], nextCursor: null });
  api.create.mockReset().mockResolvedValue({ id: "artifact-doc", name: "方案.md" });
  const page = await renderArtifacts();
  try {
    const open = Array.from(page.container.querySelectorAll("button")).find(
      (button) => button.textContent === "新建文档",
    );
    if (!open) throw new Error("missing new document button");
    await act(async () => open.click());
    const title = page.container.querySelector<HTMLInputElement>('input[aria-label="文档标题"]')!;
    const body = page.container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Markdown 正文"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        title,
        "方案",
      );
      title.dispatchEvent(new Event("input", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        body,
        "# 方案\n\n内容",
      );
      body.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const form = page.container.querySelector<HTMLFormElement>('[role="dialog"] form')!;
    await act(async () =>
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await vi.waitFor(() => expect(api.create).toHaveBeenCalledOnce());
    expect(api.create).toHaveBeenCalledWith({
      botId: "bot-1",
      name: "方案.md",
      mimeType: "text/markdown",
      contentBase64: btoa(unescape(encodeURIComponent("# 方案\n\n内容"))),
      clientNonce: expect.stringMatching(/^space-doc:/),
    });
    await vi.waitFor(() => expect(page.container.querySelector('[role="dialog"]')).toBeNull());
    await vi.waitFor(() => {
      expect(api.listSpace).toHaveBeenCalledTimes(2);
      expect(page.container.textContent).toContain("方案.md");
    });
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("reuses the document nonce when retrying a failed create and keeps the form open", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.listSpace.mockReset().mockResolvedValue({ items: [], nextCursor: null });
  api.create
    .mockReset()
    .mockRejectedValueOnce(new Error("request timed out"))
    .mockResolvedValueOnce({ id: "artifact-doc", name: "方案.md" });
  const page = await renderArtifacts();
  try {
    const open = Array.from(page.container.querySelectorAll("button")).find(
      (button) => button.textContent === "新建文档",
    )!;
    await act(async () => open.click());
    const title = page.container.querySelector<HTMLInputElement>('input[aria-label="文档标题"]')!;
    const body = page.container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Markdown 正文"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        title,
        "方案",
      );
      title.dispatchEvent(new Event("input", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        body,
        "# 方案\n\n内容",
      );
      body.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const form = page.container.querySelector<HTMLFormElement>('[role="dialog"] form')!;
    await act(async () =>
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await vi.waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(page.container.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    expect((api.create.mock.calls[0]![0] as { clientNonce: string }).clientNonce).toBe(
      (api.create.mock.calls[1]![0] as { clientNonce: string }).clientNonce,
    );
    await vi.waitFor(() => expect(page.container.querySelector('[role="dialog"]')).toBeNull());
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("uploads a file from the toolbar with the active space bot and supports cancel", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.listSpace
    .mockReset()
    .mockResolvedValueOnce({ items: [], nextCursor: null })
    .mockResolvedValue({ items: [artifact("hello.md", "artifact-up")], nextCursor: null });
  const pending = deferred<object>();
  api.create.mockReset().mockReturnValue(pending.promise);
  const page = await renderArtifacts();
  try {
    const input = page.container.querySelector<HTMLInputElement>(
      'input[aria-label="选择要上传的文件"]',
    )!;
    const file = new File(["hello"], "hello.md", { type: "text/markdown" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await vi.waitFor(() => expect(api.create).toHaveBeenCalledOnce());
    const [payload, options] = api.create.mock.calls[0]!;
    expect(payload).toMatchObject({
      botId: "bot-1",
      name: "hello.md",
      mimeType: "text/markdown",
      contentBase64: btoa("hello"),
    });
    expect(page.container.querySelector('[role="progressbar"]')).not.toBeNull();
    const cancel = Array.from(page.container.querySelectorAll("button")).find(
      (button) => button.textContent === "取消",
    );
    await act(async () => cancel!.click());
    expect((options as { signal?: AbortSignal }).signal?.aborted).toBe(true);
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("retains an upload error and file for retry, and rejects files over 10MB", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.listSpace.mockReset().mockResolvedValue({ items: [], nextCursor: null });
  api.create.mockReset().mockRejectedValueOnce(new Error("upload failed"));
  const page = await renderArtifacts();
  try {
    const input = page.container.querySelector<HTMLInputElement>(
      'input[aria-label="选择要上传的文件"]',
    )!;
    const file = new File(["x"], "bad.txt", { type: "text/plain" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await vi.waitFor(() =>
      expect(page.container.querySelector('[role="alert"]')?.textContent).toContain(
        "upload failed",
      ),
    );
    const retry = Array.from(page.container.querySelectorAll("button")).find(
      (button) => button.textContent === "重试",
    );
    expect(retry).toBeDefined();
    const firstNonce = (api.create.mock.calls[0]![0] as { clientNonce: string }).clientNonce;
    api.create.mockResolvedValueOnce({ id: "artifact-retry", name: "bad.txt" });
    await act(async () => retry!.click());
    await vi.waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    expect((api.create.mock.calls[1]![0] as { clientNonce: string }).clientNonce).toBe(firstNonce);
    await vi.waitFor(() => expect(page.container.querySelector('[role="alert"]')).toBeNull());
    const huge = new File([new Uint8Array(10 * 1024 * 1024 + 1)], "huge.bin", {
      type: "application/octet-stream",
    });
    Object.defineProperty(input, "files", { value: [huge], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await vi.waitFor(() =>
      expect(page.container.querySelector('[role="alert"]')?.textContent).toContain("10MB"),
    );
    expect(api.create).toHaveBeenCalledTimes(2);
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("says why an artifact was not deleted and offers the confirmation again", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.listSpace.mockReset().mockResolvedValue({
    items: [artifact("notes.md", "artifact-1")],
    nextCursor: null,
  });
  api.remove.mockReset().mockRejectedValue({ code: "INTERNAL_SERVER_ERROR" });
  const page = await renderArtifacts();
  try {
    const { dialog, confirm } = await askToDelete(page);
    await act(async () => confirm()!.click());
    await vi.waitFor(() =>
      expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe(
        "Could not delete this artifact.",
      ),
    );
    expect(confirm()?.disabled).toBe(false);
    expect(page.container.textContent).toContain("notes.md");
    expect(api.listSpace).toHaveBeenCalledTimes(1);
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it.each(["text/markdown", "text/plain"])(
  "copies raw %s in the preview pane and scopes select-all",
  async (mimeType) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const source = "# Raw source\n\n**Keep** the markup";
    const file = { ...artifact("notes.md", "artifact-1"), mimeType, contentBase64: btoa(source) };
    api.listSpace.mockResolvedValue({ items: [file], nextCursor: null });
    api.listVersions.mockResolvedValue([file]);
    api.getById.mockResolvedValue(file);
    authorizedArtifact(source, mimeType);
    api.copy.mockReset();
    const page = await renderArtifacts("/app/artifacts/artifact-1");
    try {
      const body = await waitHost(mimeType === "text/plain" ? ".cm-content" : ".ProseMirror");
      const copy = await waitHost('button[aria-label="复制原文"]');
      await act(async () => copy!.click());
      expect(api.copy).toHaveBeenCalledExactlyOnceWith(source);
      const viewer = await waitHost("[data-doc-reader]");
      viewer.focus();
      expect(document.activeElement).toBe(viewer);
      const event = new KeyboardEvent("keydown", {
        key: "a",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => viewer.dispatchEvent(event));
      expect(event.defaultPrevented).toBe(true);
      expect(window.getSelection()?.toString()).toBe(body.textContent);
      expect(window.getSelection()?.getRangeAt(0).commonAncestorContainer).toBe(body);
    } finally {
      await page.cleanup();
      vi.unstubAllGlobals();
    }
  },
);
