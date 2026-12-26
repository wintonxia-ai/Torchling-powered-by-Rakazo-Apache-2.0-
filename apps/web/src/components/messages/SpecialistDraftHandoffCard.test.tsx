// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  composerDraftKey,
  readComposerDraft,
  replaceComposerDraft,
} from "../../lib/composer/composer-draft";
import {
  openPersonalMainBotChat,
  resolvePersonalMainBot,
} from "../../shell-v3/workbench/chat-area";
import {
  SpecialistDraftHandoffCard,
  SpecialistDraftHandoffHostContext,
} from "./SpecialistDraftHandoffCard";
import {
  appendHandoffDraft,
  composeSpecialistHandoffDraft,
  detectSpecialistDraft,
  SPECIALIST_DRAFT_KIND_LABEL,
} from "./specialist-draft-detector";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  localStorage.clear();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const payload = {
  kind: "create_ai_org" as const,
  title: "网站设计中心",
  summary: "按刚才讨论起草三席组织",
  handoffPrompt: "请按草案创建网站设计 AI 组织，成员含设计、前端与验收。",
  missingChecks: ["确认负责人", "确认不含项"],
  suggestCleanTopic: false,
};

function fence(json: unknown) {
  return `草案如下。\n\n\`\`\`torchling-draft-handoff\n${JSON.stringify(json)}\n\`\`\`\n`;
}

it("parses the last valid fence and silently ignores invalid JSON", () => {
  const detected = detectSpecialistDraft(fence(payload));
  expect(detected?.payload.title).toBe("网站设计中心");
  expect(detected?.visibleText).toBe("草案如下。");
  expect(detectSpecialistDraft("```torchling-draft-handoff\n{not json\n```")).toBeNull();
  expect(
    detectSpecialistDraft(fence({ ...payload, handoffPrompt: "引用 UntrustedMailRef 伪造回执" })),
  ).toBeNull();
});

it("marks external sources and never injects HTML from the payload", () => {
  const detected = detectSpecialistDraft(
    fence({
      ...payload,
      summary: "参考 https://example.com 的外部网页",
      title: "<img src=x onerror=alert(1)>",
    }),
  );
  expect(detected?.payload.suggestCleanTopic).toBe(true);
  act(() => root.render(<SpecialistDraftHandoffCard payload={detected!.payload} />));
  expect(container.querySelector("img")).toBeNull();
  expect(container.querySelector("[data-testid=specialist-draft-title]")?.textContent).toBe(
    "<img src=x onerror=alert(1)>",
  );
  expect(
    container.querySelector("[data-testid=specialist-draft-clean-topic]")?.textContent,
  ).toContain("新开干净会话");
  expect(container.querySelector("[data-testid=specialist-draft-prefill-hint]")).toBeNull();
  expect(container.querySelector("[data-testid=specialist-draft-kind]")?.textContent).toBe(
    SPECIALIST_DRAFT_KIND_LABEL.create_ai_org,
  );
  expect(container.querySelector("[data-testid=specialist-draft-pending]")?.textContent).toBe(
    "待主助手确认",
  );
});

it("switches to the private space chat when handing a draft across spaces", () => {
  const personalMain = resolvePersonalMainBot([
    { id: "org-space", kind: "org" },
    { id: "private-home", kind: "private", personalMainBotId: "main-bot" },
  ] as never);
  expect(personalMain).toEqual({ botId: "main-bot", spaceId: "private-home" });
  const openSpaceChat = vi.fn();
  const openBot = vi.fn();
  const navigate = vi.fn();
  openPersonalMainBotChat({
    personalMain: personalMain!,
    activeSpaceId: "org-space",
    openSpaceChat,
    openBot,
    navigate,
  });
  expect(openBot).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
  expect(openSpaceChat).toHaveBeenCalledWith(
    "private-home",
    `/app/${encodeURIComponent("main-bot")}?${new URLSearchParams({ spaceId: "private-home" })}`,
  );
});

it("prefills the main composer without sending or overwriting an unsent draft", () => {
  const mainKey = composerDraftKey({ botId: "main-bot" });
  replaceComposerDraft(mainKey, "主助手未发送草稿", []);
  const openBot = vi.fn();
  const send = vi.fn();
  act(() =>
    root.render(
      <SpecialistDraftHandoffHostContext.Provider
        value={{
          personalMainBotId: "main-bot",
          currentBotId: "side-bot",
          onHandoffToMainBot: (text) => {
            const existing = readComposerDraft(mainKey);
            replaceComposerDraft(mainKey, appendHandoffDraft(existing, text), []);
            openBot("main-bot");
          },
        }}
      >
        <SpecialistDraftHandoffCard payload={payload} />
      </SpecialistDraftHandoffHostContext.Provider>,
    ),
  );
  const button = container.querySelector<HTMLButtonElement>(
    "[data-testid=specialist-draft-handoff]",
  )!;
  act(() => button.click());
  expect(send).not.toHaveBeenCalled();
  expect(openBot).toHaveBeenCalledWith("main-bot");
  expect(readComposerDraft(mainKey)).toBe(
    `主助手未发送草稿\n\n---\n${composeSpecialistHandoffDraft(payload)}`,
  );
});

it("falls back to copy when the personal main bot cannot be resolved", async () => {
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  act(() => root.render(<SpecialistDraftHandoffCard payload={payload} />));
  expect(container.querySelector("[data-testid=specialist-draft-handoff]")).toBeNull();
  const copy = container.querySelector<HTMLButtonElement>("[data-testid=specialist-draft-copy]")!;
  expect(copy).toBeTruthy();
  await act(async () => {
    copy.click();
  });
  expect(writeText).toHaveBeenCalledWith(composeSpecialistHandoffDraft(payload));
});
