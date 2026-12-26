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

vi.mock("./VaultItemAccess", () => ({ VaultItemAccess: () => null }));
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

import { VaultItemEditor } from "./VaultItemEditor";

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

it("renders Chinese login vault fields including authenticator and note", async () => {
  await act(async () =>
    root.render(
      <I18nProvider i18n={i18n}>
        <VaultItemEditor
          open
          onOpenChange={() => undefined}
          kind="login"
          mode="new"
          heading="添加登录"
          initial={{ origin: "https://github.com" }}
          onSave={async () => undefined}
          failureText={() => "保存失败"}
        />
      </I18nProvider>,
    ),
  );

  const form = document.querySelector('[data-testid="vault-editor"]')!;
  expect(form.textContent).toContain("网站");
  expect(form.textContent).toContain("添加验证器密钥");
  expect(form.textContent).toContain("添加备注");
  expect(form.textContent).toContain("保存");
  expect(form.textContent).not.toContain("Authenticator key");
  expect(form.textContent).not.toContain("Add a note");
  expect(form.className).toContain("overflow-x-hidden");

  await act(async () => {
    [...form.querySelectorAll("button")]
      .find((item) => item.textContent === "添加验证器密钥")!
      .click();
  });
  await act(async () => {
    [...document.querySelectorAll("button")]
      .find((item) => item.textContent === "添加备注")!
      .click();
  });
  expect(document.body.textContent).toContain("验证器密钥");
  expect(document.body.textContent).toContain("何时使用");
  expect(document.body.textContent).not.toContain("When to use");
});

it("keeps English vault copy when the English catalog is active", async () => {
  loadCatalog("en");
  const { messages } = (await import("@rakazo/i18n/locales/en/messages.po")) as {
    messages: Record<string, string>;
  };
  i18n.load("en", messages);
  i18n.activate("en");
  await act(async () =>
    root.render(
      <I18nProvider i18n={i18n}>
        <VaultItemEditor
          open
          onOpenChange={() => undefined}
          kind="login"
          mode="ask"
          heading="Sign in"
          initial={{
            origin: "https://github.com",
            loginFields: [
              { label: "Username", value: "", hidden: false },
              { label: "Password", value: "", hidden: true },
            ],
            loginLabels: ["Email or username", "Password"],
          }}
          onDismiss={async () => undefined}
          onSave={async () => undefined}
          failureText={() => "Could not submit this answer"}
        />
      </I18nProvider>,
    ),
  );
  const form = document.querySelector('[data-testid="vault-editor"]')!;
  expect(form.textContent).toContain("Site / URL");
  expect(form.textContent).toContain("Email or username");
  expect(form.textContent).toContain("Password");
  expect(form.textContent).toContain("Save to Vault");
  expect(form.textContent).toContain("Cancel");
  expect(form.textContent).not.toContain("站点/网址");
  expect(form.textContent).not.toContain("安全保存到我的私人保险库");
});
