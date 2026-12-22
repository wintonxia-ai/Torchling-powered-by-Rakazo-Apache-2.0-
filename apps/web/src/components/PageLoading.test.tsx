// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { PageLoading } from "./PageLoading";

vi.mock("@rakazo/ui-web", async () => {
  const { Spinner } = await import("@rakazo/ui-web/components/ui/spinner");
  return { Spinner };
});

it("keeps a static workbench skeleton throughout the session check", () => {
  i18n.load("en", {});
  i18n.activate("en");
  const markup = renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <PageLoading screen="workbench" data-rakazo-app-state="session-pending" />
    </I18nProvider>,
  );
  expect(markup).toContain("torch-workbench-loading");
  expect(markup).toContain("正在打开工作台");
  expect(markup).toContain("session-pending");
  expect(markup).not.toContain("<svg");
});

it("stops the spinner rotating when reduced motion is requested", () => {
  i18n.load("en", {});
  i18n.activate("en");
  const markup = renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <PageLoading />
    </I18nProvider>,
  );
  const spinner = new DOMParser()
    .parseFromString(markup, "text/html")
    .querySelector('svg[role="status"]');
  expect(spinner?.getAttribute("aria-label")).toBe("正在加载…");
  expect(spinner?.classList.contains("motion-reduce:animate-none")).toBe(true);
});
