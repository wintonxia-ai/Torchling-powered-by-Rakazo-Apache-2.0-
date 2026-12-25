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

async function mountComposer(pick = vi.fn()) {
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
