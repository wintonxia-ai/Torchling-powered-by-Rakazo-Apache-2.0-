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

it("keeps both mail actions operable and scoped to the active space and thread", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const mail = {
    space: "home",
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
    const buttons = Array.from(host.querySelectorAll("button"));
    expect(buttons.map((b) => b.textContent)).toEqual(["@邮件", "写邮件草稿"]);
    act(() => {
      for (const button of buttons) button.click();
    });
    expect(mail.pick).toHaveBeenCalledWith("current");
    expect(mail.draft).toHaveBeenCalledOnce();
    render("other");
    act(() => host.querySelector("button")!.click());
    expect(mail.clear).toHaveBeenCalledOnce();
    render("current", "elsewhere");
    expect(host.querySelector("button")).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
