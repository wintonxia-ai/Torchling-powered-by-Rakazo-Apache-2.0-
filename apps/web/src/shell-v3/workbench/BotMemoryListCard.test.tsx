// @vitest-environment jsdom
import type { MemoryDocument } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import {
  appendMemoryFact,
  BotMemoryListCard,
  parseMemoryFacts,
  removeMemoryFactLine,
} from "./BotMemoryListCard";

function makeDoc(overrides: Partial<MemoryDocument> = {}): MemoryDocument {
  return {
    id: "mem-1",
    scope: "bot",
    botId: "bot-1",
    path: "MEMORY.md",
    content: "# 助手\n\n## 沟通偏好\n- 回复尽量简洁\n- 每周一上午 9 点同步周报\n",
    revision: 4,
    updatedAt: "2026-12-25T08:00:00Z",
    ...overrides,
  };
}

describe("BotMemoryListCard helpers", () => {
  it("parses facts without exposing headings or archive docs and preserves exact line indices", () => {
    const facts = parseMemoryFacts([
      makeDoc(),
      makeDoc({ id: "arch", path: "ARCHIVE.md", content: "- 已归档内容\n" }),
    ]);
    expect(facts).toEqual([
      {
        id: "mem-1:3",
        documentId: "mem-1",
        lineIndex: 3,
        text: "回复尽量简洁",
        section: "沟通偏好",
      },
      {
        id: "mem-1:4",
        documentId: "mem-1",
        lineIndex: 4,
        text: "每周一上午 9 点同步周报",
        section: "沟通偏好",
      },
    ]);
  });

  it("appends new memos and removes single lines without harming existing headings or sibling lines", () => {
    const original = "# 助手\n\n## 沟通偏好\n- 回复尽量简洁\n- 每周一上午 9 点同步周报\n";
    const appended = appendMemoryFact(original, "助手", "重要结论先给摘要\n不要太长");
    expect(appended).toBe(
      "# 助手\n\n## 沟通偏好\n- 回复尽量简洁\n- 每周一上午 9 点同步周报\n- 重要结论先给摘要 不要太长\n",
    );
    const removed = removeMemoryFactLine(appended, 3);
    expect(removed).toBe(
      "# 助手\n\n## 沟通偏好\n- 每周一上午 9 点同步周报\n- 重要结论先给摘要 不要太长\n",
    );
  });
});

describe("BotMemoryListCard", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createQueryRoot>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.body.appendChild(document.createElement("div"));
    root = createQueryRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    root.queryClient.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function renderCard(props: Partial<Parameters<typeof BotMemoryListCard>[0]> = {}) {
    await act(async () => {
      root.render(
        <QueryUserProvider value="u1">
          <SpaceRpcProvider spaceId="home">
            <BotMemoryListCard
              botId="bot-1"
              botName="小灵"
              editable
              memoryRpc={{
                list: vi.fn(async () => [makeDoc()]),
                update: vi.fn(async (input) => makeDoc({ content: input.content, revision: 5 })),
                create: vi.fn(async (input) =>
                  makeDoc({ id: "mem-new", content: input.content, revision: 1 }),
                ),
              }}
              {...props}
            />
          </SpaceRpcProvider>
        </QueryUserProvider>,
      );
    });
    await act(flush);
  }

  async function typeInput(el: HTMLInputElement, value: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("starts collapsed with plain-language count and contains zero geek/knowledge-base jargon", async () => {
    await renderCard();
    const toggle = host.querySelector<HTMLButtonElement>('[data-testid="bot-memory-toggle"]')!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector('[data-testid="bot-memory-panel"]')).toBeNull();
    expect(host.textContent).toContain("长期记忆 · 已记住 2 条偏好");

    await act(async () => {
      toggle.click();
      await flush();
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const fullText = host.textContent ?? "";
    expect(fullText).toContain("回复尽量简洁");
    expect(fullText).toContain("每周一上午 9 点同步周报");
    expect(fullText).not.toMatch(
      /搜索知识库|新建文档|从本机导入文档|导入 Markdown|200 KB|MEMORY\.md/,
    );
  });

  it("supports keyword filtering, adding a memo to MEMORY.md, and forgetting a single item", async () => {
    let currentDoc = makeDoc();
    const update = vi.fn(async (input: { content: string; expectedRevision?: number }) => {
      currentDoc = { ...currentDoc, content: input.content, revision: currentDoc.revision + 1 };
      return currentDoc;
    });
    const list = vi.fn(async () => [currentDoc]);

    await renderCard({ memoryRpc: { list, update, create: vi.fn() } });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="bot-memory-toggle"]')!.click();
      await flush();
    });

    // Keyword filter
    const filter = host.querySelector<HTMLInputElement>('[data-testid="bot-memory-filter"]')!;
    await typeInput(filter, "周报");
    expect(host.querySelectorAll('[data-testid="bot-memory-item"]')).toHaveLength(1);
    expect(host.textContent).toContain("每周一上午 9 点同步周报");
    await typeInput(filter, "");
    expect(host.querySelectorAll('[data-testid="bot-memory-item"]')).toHaveLength(2);

    // Add a new plain-language memo
    const addInput = host.querySelector<HTMLInputElement>('[data-testid="bot-memory-add-input"]')!;
    await typeInput(addInput, "输出表格时优先附总结");
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="bot-memory-add-submit"]')!.click();
      await flush();
    });
    expect(update).toHaveBeenCalledWith({
      documentId: "mem-1",
      botId: "bot-1",
      content:
        "# 助手\n\n## 沟通偏好\n- 回复尽量简洁\n- 每周一上午 9 点同步周报\n- 输出表格时优先附总结\n",
      expectedRevision: 4,
    });
    expect(host.textContent).toContain("长期记忆 · 已记住 3 条偏好");
    expect(host.querySelectorAll('[data-testid="bot-memory-item"]')).toHaveLength(3);

    // Forget a single item (first item)
    const forgetButtons = host.querySelectorAll<HTMLButtonElement>(
      '[data-testid="bot-memory-forget"]',
    );
    await act(async () => {
      forgetButtons[0]!.click();
      await flush();
    });
    expect(update).toHaveBeenLastCalledWith({
      documentId: "mem-1",
      botId: "bot-1",
      content: "# 助手\n\n## 沟通偏好\n- 每周一上午 9 点同步周报\n- 输出表格时优先附总结\n",
      expectedRevision: 5,
    });
    expect(host.textContent).toContain("长期记忆 · 已记住 2 条偏好");
  });

  it("creates MEMORY.md when adding the first memo on an empty Bot", async () => {
    const docs: MemoryDocument[] = [];
    const create = vi.fn(async (input: { path: string; content: string }) => {
      const created = makeDoc({
        id: "mem-created",
        path: input.path,
        content: input.content,
        revision: 1,
      });
      docs.push(created);
      return created;
    });
    await renderCard({
      memoryRpc: {
        list: vi.fn(async () => [...docs]),
        update: vi.fn(),
        create,
      },
    });
    expect(host.textContent).toContain("长期记忆 · 暂无备忘");

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="bot-memory-toggle"]')!.click();
      await flush();
    });
    await typeInput(
      host.querySelector<HTMLInputElement>('[data-testid="bot-memory-add-input"]')!,
      "常用简体中文回复",
    );
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="bot-memory-add-submit"]')!.click();
      await flush();
    });
    expect(create).toHaveBeenCalledWith({
      scope: "bot",
      botId: "bot-1",
      path: "MEMORY.md",
      content: "# 小灵\n\n- 常用简体中文回复\n",
    });
    expect(host.textContent).toContain("长期记忆 · 已记住 1 条偏好");
  });

  it("renders untrusted memory text safely with 0 XSS", async () => {
    const xssDoc = makeDoc({
      content:
        '# 小灵\n\n- <script>window.__xss=1</script>\n- <img src=x onerror="window.__xss=2">\n',
    });
    await renderCard({
      memoryRpc: {
        list: vi.fn(async () => [xssDoc]),
        update: vi.fn(),
        create: vi.fn(),
      },
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="bot-memory-toggle"]')!.click();
      await flush();
    });
    expect(host.querySelector("script")).toBeNull();
    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toContain("<script>window.__xss=1</script>");
    expect(host.textContent).toContain('<img src=x onerror="window.__xss=2">');
  });

  it("strictly hides write controls in read-only mode", async () => {
    const update = vi.fn();
    const create = vi.fn();
    await renderCard({
      editable: false,
      memoryRpc: {
        list: vi.fn(async () => [makeDoc()]),
        update,
        create,
      },
    });
    expect(host.textContent).toContain("只读");
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="bot-memory-toggle"]')!.click();
      await flush();
    });
    expect(host.querySelector('[data-testid="bot-memory-add-form"]')).toBeNull();
    expect(host.querySelector('[data-testid="bot-memory-forget"]')).toBeNull();
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});
