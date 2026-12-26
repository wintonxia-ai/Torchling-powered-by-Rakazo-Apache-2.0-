// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import type { ComponentProps, ReactNode } from "react";
import { act, createRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { Composer } from "../../pages/shell/composer/composer";
import { mailMentionTarget } from "./MailReference";
import { DeskContext } from "./target";

vi.hoisted(() => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
});
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});
vi.mock("../../lib/query/query", async (load) => ({
  ...(await load<typeof import("../../lib/query/query")>()),
  useQueryUserId: () => "self",
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

beforeEach(() => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
  i18n.load("zh", {});
  i18n.activate("zh");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia ??= () =>
    ({
      matches: true,
      addEventListener() {},
      removeEventListener() {},
    }) as unknown as MediaQueryList;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/composer"))
        return Response.json({
          kind: "private",
          spaceId: "home",
          threadId: "thread-1",
          canEdit: true,
          connectors: [],
          policy: { mode: "ask_first", ask: [], never: [], connectors: [], revision: 1 },
          terminal: null,
          mentions: [{ id: "bot-2", name: "同事乙", kind: "Bot" }],
          skills: [{ id: "skill-torch", name: "torch", description: "火炬技能" }],
        });
      if (url.includes("mention-search") || url.includes("file-spaces"))
        return Response.json({
          uid: "self",
          hasAccess: true,
          rows: [
            {
              disk: "disk",
              kind: "private",
              native: "space",
              driveName: "私人",
              docId: "doc",
              revisionId: "v1",
              parent: null,
              name: "周报.md",
              folder: null,
            },
          ],
        });
      return Response.json({});
    }),
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function type(textarea: HTMLTextAreaElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      textarea,
      value,
    );
    textarea.setSelectionRange(value.length, value.length);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function mentionOverlays() {
  return [
    ...host.querySelectorAll('[data-testid="mention-picker"]'),
    ...host.querySelectorAll('section[aria-label="快捷操作"]'),
  ];
}

async function mountComposer(pick = vi.fn(), stack = false) {
  const composer = (
    <Composer
      {...({
        artifactTarget: { botId: "bot-1" },
        activeName: "主 Bot",
        running: false,
        pendingAttachments: [],
        attachmentNotice: null,
        sendError: null,
        onOpenModels: () => {},
        onOpenConnections: () => {},
        runError: null,
        runErrorId: null,
        onRunErrorPresented: () => {},
        onDismissError: () => {},
        sending: false,
        fileInputRef: createRef(),
        onAttachmentPick: () => true,
        onRemoveAttachment: () => {},
        onSend: async () => true,
        onStop: async () => {},
        draftKey: "bot:bot-1",
        enterToSend: true,
        mentionTargets: [{ kind: "bot", id: "bot-2", name: "同事乙" }, mailMentionTarget()],
        onMailMention: pick,
      } satisfies ComponentProps<typeof Composer>)}
    />
  );
  await act(async () =>
    root.render(
      <DeskContext.Provider
        value={
          {
            uid: "self",
            spaceId: "home",
            rpc: {} as never,
            open: () => {},
            card: {
              mode: "private",
              botId: "bot-1",
              name: "主 Bot",
              spaceId: "home",
              serviceSpaceId: null,
              assignmentId: null,
              teamId: null,
              label: "私人 Bot",
              leader: true,
              color: "#000",
              avatarSet: "organic",
              shape: null,
              avatarUrl: null,
              lastVisibleActivityAt: null,
              preview: "",
              unread: 0,
            },
          } as never
        }
      >
        {stack ? (
          <div data-composer-stack="" className="relative">
            <div data-composer-capsules="">快捷胶囊</div>
            {composer}
          </div>
        ) : (
          composer
        )}
      </DeskContext.Provider>,
    ),
  );
  return pick;
}

it("renders a single mention overlay for @ and @邮件 without swallowing keys", async () => {
  const pick = await mountComposer();
  const textarea = host.querySelector("textarea")!;
  textarea.focus();
  type(textarea, "@");
  await act(async () => {});
  expect(mentionOverlays()).toHaveLength(1);
  expect(host.querySelector('[data-testid="mention-picker"]')).toBeNull();
  expect(host.querySelector('section[aria-label="快捷操作"]')).toBeTruthy();
  expect(host.textContent).toContain("邮件");
  expect(host.textContent).toContain("引用只读邮件");
  expect(host.textContent).not.toContain("写邮件草稿");
  expect(document.activeElement).toBe(textarea);
  type(textarea, "@邮");
  expect(textarea.value).toBe("@邮");
  expect(mentionOverlays()).toHaveLength(1);
  type(textarea, "@邮件");
  await act(async () => {});
  expect(pick).toHaveBeenCalledOnce();
  expect(textarea.value).not.toContain("@邮件");
  expect(mentionOverlays()).toHaveLength(0);
});

it("keeps keyboard selection on the single @ overlay", async () => {
  await mountComposer();
  const textarea = host.querySelector("textarea")!;
  textarea.focus();
  type(textarea, "@");
  await act(async () => {});
  expect(mentionOverlays()).toHaveLength(1);
  act(() => {
    textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  expect(document.activeElement).toBe(textarea);
  expect(textarea.value).toBe("@");
  expect(mentionOverlays()).toHaveLength(1);
});

it("lifts the /torch slash overlay at least 8px above the shortcut capsules", async () => {
  await act(async () =>
    root.render(
      <div data-composer-stack="" className="relative">
        <div data-composer-capsules="">@邮件</div>
        <DeskContext.Provider
          value={
            {
              uid: "self",
              spaceId: "home",
              rpc: {} as never,
              open: () => {},
              card: {
                mode: "private",
                botId: "bot-1",
                name: "主 Bot",
                spaceId: "home",
                serviceSpaceId: null,
                assignmentId: null,
                teamId: null,
                label: "私人 Bot",
                leader: true,
                color: "#000",
                avatarSet: "organic",
                shape: null,
                avatarUrl: null,
                lastVisibleActivityAt: null,
                preview: "",
                unread: 0,
              },
            } as never
          }
        >
          <Composer
            {...({
              artifactTarget: { botId: "bot-1" },
              activeName: "主 Bot",
              running: false,
              pendingAttachments: [],
              attachmentNotice: null,
              sendError: null,
              onOpenModels: () => {},
              onOpenConnections: () => {},
              runError: null,
              runErrorId: null,
              onRunErrorPresented: () => {},
              onDismissError: () => {},
              sending: false,
              fileInputRef: createRef(),
              onAttachmentPick: () => true,
              onRemoveAttachment: () => {},
              onSend: async () => true,
              onStop: async () => {},
              draftKey: "bot:bot-1",
              enterToSend: true,
              mentionTargets: [{ kind: "bot", id: "bot-2", name: "同事乙" }, mailMentionTarget()],
              onMailMention: vi.fn(),
            } satisfies ComponentProps<typeof Composer>)}
          />
        </DeskContext.Provider>
      </div>,
    ),
  );
  const stack = host.querySelector<HTMLElement>("[data-composer-stack]")!;
  const capsules = host.querySelector<HTMLElement>("[data-composer-capsules]")!;
  const rect = (top: number, bottom: number) =>
    ({
      x: 0,
      y: top,
      top,
      bottom,
      left: 0,
      right: 320,
      width: 320,
      height: bottom - top,
      toJSON() {},
    }) as DOMRect;
  const original = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.hasAttribute("data-composer-stack")) return rect(360, 720);
    if (this.hasAttribute("data-composer-capsules")) return rect(400, 432);
    if (this.getAttribute("aria-label") === "快捷操作") {
      const lift = Number.parseFloat((this as HTMLElement).style.bottom || "0");
      const bottom = 720 - lift;
      return rect(bottom - 160, bottom);
    }
    return original.call(this);
  };
  try {
    const textarea = stack.querySelector("textarea")!;
    textarea.focus();
    type(textarea, "/torch");
    await act(async () => {});
    const overlay = stack.querySelector<HTMLElement>('section[aria-label="快捷操作"]');
    expect(overlay).toBeTruthy();
    expect(overlay?.textContent).toMatch(/快捷指令|torch|压缩上下文/);
    expect(overlay?.dataset.overlayAnchor).toBe("capsules");
    expect(overlay?.closest("[data-composer-stack]")).toBe(stack);
    expect(overlay?.closest(".row-start-2")).toBeNull();
    expect(Number(overlay?.dataset.overlayLift)).toBeGreaterThanOrEqual(8);
    expect(overlay?.style.bottom).toBeTruthy();
    expect(host.querySelector('[data-testid="slash-picker"]')).toBeNull();
    const popoverBottom = overlay!.getBoundingClientRect().bottom;
    const quickBarTop = capsules.getBoundingClientRect().top;
    expect(popoverBottom).toBeLessThan(quickBarTop);
    expect(quickBarTop - popoverBottom).toBeGreaterThanOrEqual(8);
  } finally {
    HTMLElement.prototype.getBoundingClientRect = original;
  }
});

it("UX-2026-B2-05 hides internal English skill slugs in / overlay, shows Chinese summary, and keeps dispatch compatible", async () => {
  const versionHash = "a".repeat(64);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/composer"))
        return Response.json({
          kind: "private",
          spaceId: "home",
          threadId: "thread-1",
          canEdit: true,
          connectors: [],
          policy: { mode: "ask_first", ask: [], never: [], connectors: [], revision: 1 },
          terminal: null,
          mentions: [{ id: "bot-2", name: "同事乙", kind: "Bot" }],
          skills: [
            {
              id: "platform:gov:org-creator",
              version: versionHash,
              name: "torchling-org-creator",
              key: "torchling-org-creator",
            },
            {
              id: "builtin:enterprise-norm-designer",
              version: versionHash,
              name: "企业规范设计技能",
              key: "torchling-enterprise-norm-designer",
            },
          ],
        });
      return Response.json({});
    }),
  );
  await mountComposer();
  const textarea = host.querySelector("textarea")!;
  textarea.focus();
  type(textarea, "/");
  await vi.waitFor(() => {
    const overlay = host.querySelector('section[aria-label="快捷操作"]');
    expect(overlay?.textContent).toContain("AI 组织起草");
  });
  const overlay = host.querySelector('section[aria-label="快捷操作"]')!;
  expect(overlay.textContent).toContain("在私人主 Bot 起草 AI 组织");
  expect(overlay.textContent).toContain("企业规范设计技能");
  expect(overlay.textContent).toContain("管理员在私人主 Bot 设计企业规范并提交确认卡");
  expect(overlay.textContent).not.toContain("torchling-org-creator");
  expect(overlay.textContent).not.toContain("torchling-enterprise-norm-designer");

  // Picking the Chinese-labeled skill still inserts the canonical skill reference for dispatch.
  const creatorBtn = [...overlay.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("AI 组织起草"),
  )!;
  await act(async () => creatorBtn.click());
  expect(textarea.value).toContain("platform%3Agov%3Aorg-creator");
  expect(textarea.value).toContain(versionHash);
});

it("UX-2026-B2-05 exposes @文档 micro-drive entry in @ overlay and inserts canonical document reference", async () => {
  await mountComposer();
  const textarea = host.querySelector("textarea")!;
  textarea.focus();
  type(textarea, "@");
  await vi.waitFor(() => {
    expect(host.querySelector('[data-testid="mention-document-entry"]')).toBeTruthy();
    expect(host.textContent).toContain("周报.md");
  });
  const entry = host.querySelector<HTMLButtonElement>('[data-testid="mention-document-entry"]')!;
  expect(entry.textContent).toContain("@文档");
  expect(entry.textContent).toContain("引用微盘文件");

  // Typing `@文档` keeps readable files visible instead of filtering for literal "文档".
  type(textarea, "@文档");
  await vi.waitFor(() => {
    expect(host.textContent).toContain("周报.md");
  });
  const fileBtn = [...host.querySelectorAll("button")].find((b) => b.textContent === "周报.md")!;
  await act(async () => fileBtn.click());
  expect(textarea.value).toMatch(/^\[@文档 周报\.md\]\(\/w\/space\/private\?/u);
});

async function press(el: Element) {
  const opts = { bubbles: true, cancelable: true, button: 0 };
  await act(async () => {
    el.dispatchEvent(new PointerEvent("pointerdown", opts));
    el.dispatchEvent(new MouseEvent("mousedown", opts));
  });
  await act(async () => {
    el.dispatchEvent(new MouseEvent("mouseup", opts));
    (el as HTMLElement).click();
  });
}

function overlay() {
  return host.querySelector<HTMLElement>('section[aria-label="快捷操作"]');
}

function overlayButton(label: string) {
  return [...(overlay()?.querySelectorAll("button") ?? [])].find((b) =>
    b.textContent?.includes(label),
  )!;
}

function toolbarButton(label: string) {
  return host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
}

it("opens the file picker from + and keeps @ / overlays usable after real mouseDown clicks", async () => {
  const pick = await mountComposer(vi.fn(), true);
  expect(host.querySelector("[data-composer-stack]")).toBeTruthy();
  const textarea = host.querySelector("textarea")!;
  expect(textarea.value).toBe("");
  const fileClicks: HTMLInputElement[] = [];
  const originalClick = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () {
    fileClicks.push(this);
  };
  try {
    await vi.waitFor(() => expect(host.querySelector('[aria-label="技能与指令"]')).toBeTruthy());
    await act(async () => {
      await Promise.resolve();
    });
    await press(toolbarButton("快捷菜单"));
    expect(fileClicks.some((input) => input.type === "file" && input.multiple)).toBe(true);
    expect(overlay()).toBeNull();

    await press(toolbarButton("提及同事、Bot 或文件"));
    await vi.waitFor(() => {
      expect(overlay()).toBeTruthy();
      expect(host.querySelector('[data-testid="mention-document-entry"]')).toBeTruthy();
    });
    expect(overlay()?.textContent).toContain("@文档");
    expect(overlay()?.textContent).toContain("邮件");
    expect(overlay()?.textContent).toContain("引用只读邮件");
    expect(overlay()?.textContent).toContain("同事乙");
    expect(host.textContent).not.toContain("写邮件草稿");

    await press(overlayButton("邮件"));
    expect(pick).toHaveBeenCalledOnce();
    expect(overlay()).toBeNull();

    await press(toolbarButton("提及同事、Bot 或文件"));
    await vi.waitFor(() => expect(overlay()?.textContent).toContain("同事乙"));
    await press(overlayButton("同事乙"));
    expect(textarea.value + host.textContent).toMatch(/同事乙/u);
    expect(overlay()).toBeNull();

    type(textarea, "");
    await press(toolbarButton("提及同事、Bot 或文件"));
    await vi.waitFor(() => expect(host.textContent).toContain("周报.md"));
    expect(overlay()?.closest("[data-composer-stack]")).toBe(
      host.querySelector("[data-composer-stack]"),
    );
    const search = host.querySelector<HTMLInputElement>('[aria-label="搜索文档"]')!;
    await act(async () => {
      search.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
      search.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    });
    search.focus();
    expect(document.activeElement).toBe(search);
    expect(overlay()).toBeTruthy();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        search,
        "周报",
      );
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(host.textContent).toContain("周报.md"));
    const fileBtn = [...host.querySelectorAll("button")].find((b) => b.textContent === "周报.md")!;
    await press(fileBtn);
    expect(textarea.value).toMatch(/^\[@文档 周报\.md\]\(\/w\/space\/private\?/u);

    type(textarea, "");
    await press(toolbarButton("技能与指令"));
    await vi.waitFor(() => {
      expect(overlay()?.textContent).toContain("压缩上下文");
      expect(overlay()?.textContent).toContain("目标");
      expect(overlay()?.textContent).toContain("教它做任务");
      expect(overlay()?.textContent).toContain("计划");
    });
    expect(overlay()?.textContent).not.toMatch(/未实现|即将推出|占位/);

    await press(overlayButton("压缩上下文"));
    expect(document.body.textContent).toMatch(/保留摘要继续聊|还没有可压缩/u);

    await press(toolbarButton("技能与指令"));
    await vi.waitFor(() => expect(overlay()?.textContent).toContain("目标"));
    await press(overlayButton("目标"));
    expect(host.textContent).toMatch(/关闭目标模式|跟进目标|目标/u);
    expect(host.querySelector('[aria-label="关闭目标模式"]')).toBeTruthy();

    await press(host.querySelector<HTMLButtonElement>('[aria-label="关闭目标模式"]')!);
    await press(toolbarButton("技能与指令"));
    await vi.waitFor(() => expect(overlay()?.textContent).toContain("教它做任务"));
    await press(overlayButton("教它做任务"));
    expect(host.querySelector('[aria-label="关闭教它做一项任务模式"]')).toBeTruthy();
    expect(host.textContent).toMatch(/口语文字描述规则|在云电脑演示操作/u);

    await press(host.querySelector<HTMLButtonElement>('[aria-label="关闭教它做一项任务模式"]')!);
    await press(toolbarButton("技能与指令"));
    await vi.waitFor(() => expect(overlay()?.textContent).toContain("计划"));
    await press(overlayButton("计划"));
    expect(host.querySelector('[aria-label="关闭计划模式"]')).toBeTruthy();
    expect(host.textContent).toMatch(/使用内置计划|可选技能/u);

    await press(host.querySelector<HTMLButtonElement>('[aria-label="关闭计划模式"]')!);
    await press(toolbarButton("技能与指令"));
    await vi.waitFor(() => expect(overlay()?.textContent).toContain("torch"));
    await press(overlayButton("torch"));
    expect(textarea.value).toMatch(/使用技能「torch」/u);
    expect(overlay()).toBeNull();
  } finally {
    HTMLInputElement.prototype.click = originalClick;
  }
});

it("hides the mail option from the @ overlay when the shared bot composer omits mail mention", async () => {
  await act(async () =>
    root.render(
      <DeskContext.Provider
        value={
          {
            uid: "self",
            spaceId: "shared-bot",
            rpc: {} as never,
            open: () => {},
            card: {
              mode: "private",
              botId: "bot-shared",
              name: "公共服务",
              spaceId: "shared-bot",
              serviceSpaceId: "shared-bot",
              assignmentId: null,
              teamId: null,
              label: "公共服务",
              leader: false,
              color: "#000",
              avatarSet: "organic",
              shape: null,
              avatarUrl: null,
              lastVisibleActivityAt: null,
              preview: "",
              unread: 0,
            },
          } as never
        }
      >
        <Composer
          {...({
            artifactTarget: { botId: "bot-shared" },
            activeName: "公共服务",
            running: false,
            pendingAttachments: [],
            attachmentNotice: null,
            sendError: null,
            onOpenModels: () => {},
            onOpenConnections: () => {},
            runError: null,
            runErrorId: null,
            onRunErrorPresented: () => {},
            onDismissError: () => {},
            sending: false,
            fileInputRef: createRef(),
            onAttachmentPick: () => true,
            onRemoveAttachment: () => {},
            onSend: async () => true,
            onStop: async () => {},
            draftKey: "bot:bot-shared",
            enterToSend: true,
            mentionTargets: [{ kind: "bot", id: "bot-2", name: "同事乙" }],
            allowWorkbenchModes: false,
          } satisfies ComponentProps<typeof Composer>)}
        />
      </DeskContext.Provider>,
    ),
  );
  await press(toolbarButton("提及同事、Bot 或文件"));
  await vi.waitFor(() => expect(overlay()).toBeTruthy());
  expect(overlay()?.textContent).toContain("同事乙");
  expect(overlay()?.textContent).not.toContain("引用只读邮件");
  expect(host.textContent).not.toContain("写邮件草稿");
});

it("runs slash commands from typed / and mouse picks, including empty composer Enter", async () => {
  await mountComposer(vi.fn(), true);
  expect(host.querySelector("[data-composer-stack]")).toBeTruthy();
  const textarea = host.querySelector("textarea")!;
  textarea.focus();
  type(textarea, "/");
  await vi.waitFor(() => expect(overlay()?.textContent).toContain("计划"));
  await press(overlayButton("计划"));
  expect(host.querySelector('[aria-label="关闭计划模式"]')).toBeTruthy();

  await press(host.querySelector<HTMLButtonElement>('[aria-label="关闭计划模式"]')!);
  type(textarea, "/");
  await vi.waitFor(() => expect(overlay()?.textContent).toContain("压缩上下文"));
  act(() => {
    textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(document.body.textContent).toMatch(/保留摘要继续聊|还没有可压缩/u);
});
