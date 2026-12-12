import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { isAbsolute, relative, resolve } from "node:path";
import type { BrowserType, Page } from "../../apps/web/node_modules/@playwright/test/index.js";

const fromWeb = createRequire(new URL("../../apps/web/package.json", import.meta.url));
type BrowserOptions = {
  dist: string;
  origin: string;
  cookie: string;
  screenshot: string;
};
async function localPage<T>(
  options: BrowserOptions,
  run: (page: Page, version: string) => Promise<T>,
) {
  const { dist, origin, cookie } = options;
  assert.equal(new URL(origin).hostname, "127.0.0.1");
  const chromium: BrowserType = fromWeb("@playwright/test").chromium;
  const browser = await chromium.launch({
    channel: process.platform === "win32" ? "msedge" : undefined,
    headless: true,
  });
  try {
    const context = await browser.newContext({
      serviceWorkers: "block",
      viewport: { width: 1280, height: 800 },
    });
    await context.addCookies(
      cookie.split("; ").map((pair) => {
        const split = pair.indexOf("=");
        return {
          url: origin,
          name: pair.slice(0, split),
          value: pair.slice(split + 1),
          httpOnly: true,
        };
      }),
    );
    await context.addInitScript(() => localStorage.setItem("rakazo:space-id", "fixture-space"));
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/rpc/"))
        return route.continue();
      const path = ["/governance/project-trace", "/governance/appointments"].includes(url.pathname)
        ? "index.html"
        : decodeURIComponent(url.pathname.slice(1));
      const file = resolve(dist, path);
      const rel = relative(resolve(dist), file);
      if (!rel || rel.startsWith("..") || isAbsolute(rel)) return route.abort();
      try {
        await route.fulfill({ path: file });
      } catch {
        await route.abort();
      }
    });
    const page = await context.newPage();
    return await run(page, browser.version());
  } finally {
    await browser.close();
  }
}
export async function verifyDecisionPage(options: BrowserOptions & { trace: string }) {
  const { origin, trace, screenshot } = options;
  return localPage(options, async (page, version) => {
    await page.goto(origin + "/governance/project-trace", { waitUntil: "domcontentloaded" });
    await page.getByLabel("任务追踪号", { exact: true }).fill(trace, { timeout: 15000 });
    const response = page.waitForResponse(
      (r) => r.url() === origin + "/api/v1/torchling/governance/decisions/" + trace,
    );
    await page.getByRole("button", { name: "查询", exact: true }).click();
    const status = (await response).status();
    assert.equal(status, 200);
    const report = page.getByRole("region", { name: "任务审计记录" });
    await report.getByText("写入 · 授权已撤销", { exact: true }).waitFor();
    assert.ok((await report.innerText()).includes("GRANT_REVOKED"));
    await page.screenshot({ path: screenshot });
    return { status, browser: version, reason: "GRANT_REVOKED" };
  });
}
export async function verifyAppointmentPage(options: BrowserOptions) {
  return localPage(options, async (page, version) => {
    const catalogResponse = page.waitForResponse(
      (r) =>
        r.request().method() === "GET" &&
        r.url() === options.origin + "/api/v1/torchling/governance/appointments",
      { timeout: 15000 },
    );
    await page.goto(options.origin + "/governance/appointments", { waitUntil: "domcontentloaded" });
    const catalog = await catalogResponse;
    assert.equal(catalog.status(), 200, "employee catalog HTTP status");
    const result = await catalog.json();
    assert.ok(
      result.subjects.some((s: { name: string }) => s.name === "Isolated public bot"),
      "public subject missing from catalog",
    );
    assert.ok(
      result.positions.some((p: { revision: number }) => p.revision === 1),
      "version 1 position missing from catalog",
    );
    await page.getByRole("heading", { name: "公共 AI 岗位申请" }).waitFor();
    await page.locator("form, [role=alert]").first().waitFor();
    assert.equal(
      await page
        .getByRole("alert")
        .allTextContents()
        .then((x) => x.join(" ")),
      "",
    );
    await page
      .getByLabel("公共 AI", { exact: true })
      .selectOption({ label: "Isolated public bot" }, { timeout: 15000 });
    await page.getByLabel("目标岗位", { exact: true }).selectOption({ label: "报告员 · V1" });
    await page
      .getByLabel("办理截止时间（本机时间）")
      .fill(new Date(Date.now() + 86400000 * 2).toISOString().slice(0, 16));
    await page.getByLabel("申请理由").fill("浏览器验收 · 报告员重新入编申请");
    const posted = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url() === options.origin + "/api/v1/torchling/governance/appointments",
    );
    await page.getByRole("button", { name: "提交申请", exact: true }).click();
    const r = await posted;
    assert.equal(r.status(), 200);
    const receipt = await r.json();
    await page.reload();
    const listing = page.getByRole("region", { name: "我的申请" });
    await listing.getByText("浏览器验收 · 报告员重新入编申请", { exact: true }).waitFor();
    await listing
      .getByText(/待审批/)
      .first()
      .waitFor();
    await page.screenshot({ path: options.screenshot });
    return { browser: version, receipt: receipt.traceId, state: receipt.state, reloaded: true };
  });
}
