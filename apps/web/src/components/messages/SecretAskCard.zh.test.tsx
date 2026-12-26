// @vitest-environment jsdom

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const catalogStore = globalThis as typeof globalThis & {
  __item1184Catalog?: Map<string, string>;
};

function loadCatalog(locale: string) {
  const file = [
    path.resolve("packages/i18n/locales", locale, "messages.po"),
    path.resolve("../../packages/i18n/locales", locale, "messages.po"),
  ].find((item) => existsSync(item));
  if (!file) throw new Error(`Missing ${locale} catalog`);
  const map = new Map<string, string>();
  for (const block of readFileSync(file, "utf8").replaceAll("\r\n", "\n").split("\n\n")) {
    const id = block.match(/^msgid (".*")$/m)?.[1];
    const text = block.match(/^msgstr (".*")$/m)?.[1];
    if (id && text) map.set(JSON.parse(id) as string, JSON.parse(text) as string);
  }
  catalogStore.__item1184Catalog = map;
}

vi.mock("@lingui/react/macro", () => {
  const translate = (message: string) =>
    (
      globalThis as typeof globalThis & { __item1184Catalog?: Map<string, string> }
    ).__item1184Catalog?.get(message) || message;
  return {
    Trans: ({ children }: { children?: ReactNode }) =>
      typeof children === "string" ? translate(children) : children,
    useLingui: () => ({
      t: (parts: TemplateStringsArray, ...values: unknown[]) =>
        translate(String.raw({ raw: parts }, ...values)),
    }),
  };
});
vi.mock("@rakazo/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  useLinkFavicon: () => ({ icon: null, unusable: () => undefined }),
}));
vi.mock("../vault/use-vault-contacts", () => ({ useVaultContacts: () => [] }));

import type { AskBlock } from "./AskCard";
import { SecretAskCard } from "./SecretAskCard";

let root: Root;
let container: HTMLDivElement;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  loadCatalog("zh-CN");
  const { messages } = (await import("@rakazo/i18n/locales/zh-CN/messages.po")) as {
    messages: Record<string, string>;
  };
  i18n.load("zh-CN", messages);
  i18n.activate("zh-CN");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (!root) return;
  await act(async () => root.unmount());
  container.remove();
  i18n.load("en", {});
  i18n.activate("en");
  vi.unstubAllGlobals();
});

const loginCard: AskBlock = {
  kind: "ask",
  text: "保存 GitHub 登录",
  input: "secret",
  credential: {
    name: "github_login",
    origin: "https://github.com",
    auth: { type: "login" },
  },
  status: "pending",
};

it("renders the Chinese secret card, login form and saved state", async () => {
  await act(async () =>
    root.render(
      <I18nProvider i18n={i18n}>
        <SecretAskCard
          block={loginCard}
          canAnswer
          canDismiss
          onAnswer={async () => undefined}
          onDismiss={async () => undefined}
        />
      </I18nProvider>,
    ),
  );

  const card = container.querySelector('[data-testid="secret-ask-card"]')!;
  expect(card.className).toContain("min-w-0");
  expect(card.className).toContain("max-w-xl");
  expect(card.className).toContain("overflow-x-hidden");
  expect(container.textContent).toContain("继续");
  expect(container.textContent).not.toContain("Continue");
  expect(container.textContent).not.toContain("Email or username");
  expect(container.textContent).not.toContain("Save to Vault");

  await act(async () => {
    [...container.querySelectorAll("button")].find((item) => item.textContent === "继续")!.click();
  });

  const form = document.querySelector('[data-testid="vault-editor"]')!;
  expect(form).not.toBeNull();
  expect(form.textContent).toContain("站点/网址");
  expect(form.textContent).toContain("邮箱或账号");
  expect(form.textContent).toContain("密码");
  expect(form.textContent).toContain("安全保存到我的私人保险库");
  expect(form.textContent).toContain("取消");
  expect(form.textContent).toContain("保存");
  expect(form.textContent).not.toContain("Site / URL");
  expect(form.textContent).not.toContain("Email or username");
  expect(form.textContent).not.toContain("Password");
  expect(form.textContent).not.toContain("Save to Vault");
  expect(form.className).toContain("overflow-x-hidden");

  const password = [...form.querySelectorAll("label")].find(
    (item) => item.textContent === "密码",
  )!.htmlFor;
  const account = [...form.querySelectorAll("label")].find(
    (item) => item.textContent === "邮箱或账号",
  )!.htmlFor;
  await act(async () => {
    const user = document.getElementById(account) as HTMLInputElement;
    const secret = document.getElementById(password) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      user,
      "someone",
    );
    user.dispatchEvent(new Event("input", { bubbles: true }));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      secret,
      "fake-password",
    );
    secret.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    [...form.querySelectorAll("button")].find((item) => item.textContent === "保存")!.click();
  });
  expect(container.textContent).toContain("已保存");
  expect(container.textContent).not.toContain("Saved");
});
