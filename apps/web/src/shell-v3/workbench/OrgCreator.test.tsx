// @vitest-environment jsdom
import { composerSlashOptions, serializeComposerPrompt } from "@rakazo/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import {
  composerDraftKey,
  readComposerDraft,
  replaceComposerDraft,
} from "../../lib/composer/composer-draft";
import { MailContext } from "../MailKeepAlive";
import { MailReference } from "./MailReference";
import { OrgCreator, withOrgCreator } from "./OrgCreator";

it("keeps the built-in in the first slash page and opens a draft without overwriting a pending request", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const choices = withOrgCreator(
    Array.from({ length: 10 }, (_, i) => ({
      id: String(i),
      name: i ? `example${i}` : "torchling-org-creator",
      source: "user" as const,
      description: "example",
      readOnly: false,
    })),
  );
  const page = composerSlashOptions({ start: 0, end: 1, query: "" }, choices, () => "");
  expect(page.skills[0]).toMatchObject({
    name: "torchling-org-creator",
    readOnly: true,
    source: "builtin",
  });
  expect(choices.filter((x) => x.name === "torchling-org-creator")).toHaveLength(1);
  const host = document.createElement("div");
  const root = createRoot(host);
  const openChat = vi.fn();
  const key = composerDraftKey({ botId: "main" });
  try {
    act(() => root.render(<OrgCreator botId="main" openChat={openChat} showCommand />));
    act(() => host.querySelector("button")!.click());
    expect(readComposerDraft(key).trim()).toBe(serializeComposerPrompt("", page.skills[0]!));
    replaceComposerDraft(key, "未发出的内容", []);
    act(() => host.querySelector("button")!.click());
    expect(readComposerDraft(key)).toBe("未发出的内容");
    expect(openChat).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    replaceComposerDraft(key, "", []);
    vi.unstubAllGlobals();
  }
});

it("keeps mail references scoped to the active space and thread without a floating shortcut bar", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const mail = {
    space: "home",
    canUseInSpace: (spaceId: string) => spaceId === "home",
    pick: vi.fn(),
    clear: vi.fn(),
    draft: vi.fn(),
    reference: { thread: "other", refId: "demo" },
  };
  const render = (thread: string, space = "home") =>
    act(() =>
      root.render(
        <MailContext.Provider value={mail}>
          <MailReference thread={thread} space={space} />
        </MailContext.Provider>,
      ),
    );
  try {
    render("current");
    expect(host.querySelector("button")).toBeNull();
    expect(host.textContent).not.toContain("@邮件");
    expect(host.textContent).not.toContain("写邮件草稿");
    expect(mail.pick).not.toHaveBeenCalled();
    expect(mail.draft).not.toHaveBeenCalled();
    render("other");
    expect(host.textContent).toContain("外部邮件");
    expect(host.textContent).toContain("仅供阅读");
    act(() => host.querySelector("button")!.click());
    expect(mail.clear).toHaveBeenCalledOnce();
    render("current", "elsewhere");
    expect(host.querySelector("button")).toBeNull();
    expect(host.querySelector("[data-mail-ref]")).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
