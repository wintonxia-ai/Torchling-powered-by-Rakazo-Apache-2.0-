import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { checkConnected } from "./connected.mjs";
import { isolate } from "./fixtures.mjs";

const destination = process.argv[2];
assert(destination);
await mkdir(destination, { recursive: true });
const origin = "http://127.0.0.1:55251";
const rail = 'nav[aria-label="主导航"]';
const account = 'button[aria-label^="账户菜单"]';
const failed = [];
Object.assign(process.env, {
  VITE_TORCHLING_V3: "1",
  VITE_TORCHLING_ISOLATED_GOVERNANCE: "1",
  VITE_TORCHLING_OPENHANDS_URL: "https://example.invalid/disabled",
});
const server = await createServer({
  logLevel: "silent",
  server: { port: 55251, host: "127.0.0.1", strictPort: true, hmr: false },
  plugins: [
    {
      name: "offline",
      enforce: "pre",
      configResolved(config) {
        config.server.proxy = undefined;
      },
      configureServer(s) {
        s.middlewares.use((req, res, next) => {
          if (/^\/(api|rpc|openhands-access)\b/.test(req.url)) {
            res.statusCode = 404;
            res.end();
          } else next();
        });
      },
    },
  ],
});
let browser;

async function exercise(role, test) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 910 },
    serviceWorkers: "block",
    locale: "zh-CN",
  });
  const record = { role, requests: [], panels: [], blocked: 0, errors: [] };
  const state = await isolate(ctx, origin, record, role);
  const p = await ctx.newPage();
  p.setDefaultTimeout(5500);
  p.on("pageerror", (e) => record.errors.push(e.message.slice(0, 160)));
  p.on("console", (e) => {
    if (e.type() === "error" && !e.text().includes("Failed to load resource"))
      record.errors.push(e.text().slice(0, 160));
  });
  const admin = role === "admin";
  const main = p.locator(rail);
  const text = (name) => p.getByText(name, { exact: true }).first();
  const nav = (name) => p.locator('nav[aria-label="' + name + '"]');
  const button = (name) => p.getByRole("button", { name, exact: true }).first();
  const link = (label, name) => nav(label).getByRole("link", { name, exact: true });
  const go = async (path) => {
    await p.goto(origin + path, { waitUntil: "domcontentloaded", timeout: 35000 });
    await p
      .locator(rail + ",[data-customer-portal]")
      .first()
      .waitFor({ timeout: 30000 });
  };
  const assertShell = async () => {
    assert.equal(await main.count(), 1);
    assert.equal(await p.locator(account).count(), 1);
    assert.equal(
      await p.locator("html[data-torchling-workspace] body[data-torchling-workspace]").count(),
      1,
    );
    const labels = (await main.locator("a").allInnerTexts()).filter(Boolean);
    assert.deepEqual(labels, [
      "消息",
      "工作台",
      "任务",
      "日程",
      "邮件",
      "组织",
      "空间",
      "能力",
      ...(admin ? ["管理"] : []),
    ]);
    assert.equal(
      await p.locator('a[href*="example.invalid/disabled"],a[href*="openhands-access"]').count(),
      0,
    );
  };
  const run = async (name, action, shot = false, portal = false) => {
    const from = record.requests.length;
    let error;
    try {
      await action();
      await p.evaluate(() =>
        document.fonts.ready.then(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))),
            ),
        ),
      );
      if (!portal) await assertShell();
    } catch (e) {
      error = e.message.slice(0, 440);
      failed.push(role + " " + name + " " + error);
      console.log("FAIL", role, name, error.slice(0, 220));
    }
    const info = await p.evaluate(() => ({
      path: location.pathname + location.search,
      title: document.body.innerText.slice(0, 470),
      controls: [...document.querySelectorAll("button,a,[role=menuitem],[role=tab]")]
        .filter((el) => el.getClientRects().length)
        .map((el) => ({
          name: (el.getAttribute("aria-label") || el.innerText || "").trim().slice(0, 72),
          disabled: el.matches(':disabled,[aria-disabled="true"]'),
        })),
      theme: getComputedStyle(document.body).getPropertyValue("--background"),
      rail: document.querySelector('nav[aria-label="主导航"]')?.getBoundingClientRect().toJSON(),
    }));
    record.panels.push({ name, from, to: record.requests.length, error, ...info });
    if (shot || error) await p.screenshot({ path: join(destination, role + "-" + name + ".png") });
    await writeFile(join(destination, role + ".json"), JSON.stringify(record, null, 2));
  };
  const tab = async (label, name, shot = false) =>
    run(
      name,
      async () => {
        await link(label, name).click();
        await nav(label).locator("[aria-current=page]").filter({ hasText: name }).waitFor();
        if (name === "用量") await p.getByText(/所选范围内没有用量/).waitFor();
        if (name === "上下文调试") await text("调试会话").waitFor();
        if (name === "智能权限") {
          await text("智能体默认设置").waitFor();
          assert.equal(await p.getByTestId("torchling-router-settings").count(), 0);
        }
        if (name === "应用中心") {
          const submit = p.getByRole("link", { name: "提交插件", exact: true });
          if (admin) await submit.waitFor();
          else {
            await text("仅浏览").waitFor();
            await text("此服务器尚未启用托管应用。").waitFor();
          }
          assert.equal(await submit.count(), admin ? 1 : 0);
          assert.equal(await p.getByRole("button", { name: "提交插件", exact: true }).count(), 0);
        }
        if (name === "AI 组织模板") {
          await text("模拟组织协调").waitFor();
          assert.equal(await button("新建 AI 组织").count(), admin ? 1 : 0);
        }
        if (name === "Bot 模板") await text("模拟团队助手").waitFor();
        if (name === "企业规范") {
          await text("查看规范正文").click();
          await text("模拟企业规范").waitFor();
        }
        if (name === "岗位模板") {
          await text("岗位模板库").waitFor();
          assert.equal(await button("申请生成岗位模板").count(), admin ? 1 : 0);
        }
        if (name === "Bot 模板") {
          await text("模拟团队助手").click();
          const detail = p.getByTestId("bot-template-detail");
          await detail.waitFor();
          if (!admin) await detail.getByText(/当前空间仅供浏览/).waitFor();
          assert.equal(
            await detail
              .locator("button")
              .filter({ hasText: /创建 Bot|创建机器人|Create bot/i })
              .count(),
            admin ? 1 : 0,
          );
        }
        if (name === "harness 中心") {
          await p
            .getByText(/本机执行已关闭/)
            .first()
            .waitFor();
          assert.equal(await p.getByRole("button", { name: /派发|直连|执行任务/ }).count(), 0);
        }
      },
      shot,
    );
  const open = async (label, selector, shot = false) =>
    run(
      label,
      async () => {
        const from = record.requests.length;
        await link("主导航", label).click();
        await p.locator(selector).first().waitFor();
        if (label === "组织") {
          await p.getByRole("tab", { name: "企业组织", exact: true }).waitFor();
          assert.deepEqual(await p.getByRole("tab").allInnerTexts(), ["企业组织", "AI组织", "AI岗位"]);
          for (const name of ["企业规范", "Bot 模板", "岗位模板", "AI 组织模板"])
            assert.equal(await p.getByText(name, { exact: true }).count(), 1);
          for (const name of ["AI组织", "AI岗位", "企业组织"]) {
            const primary = p.getByRole("tab", { name, exact: true });
            await primary.click();
            assert.equal(await primary.getAttribute("aria-selected"), "true");
          }
          const organization = record.requests.filter(r => r.path.endsWith("/org/tree"));
          assert(organization.length > 0);
          assert(organization.every(r => r.boundSpace === "home" && r.status === 200));
          assert.equal(await button("负责人换任").count(), 0);
          assert.equal(await button("授权项目管理员").count(), 0);
          assert.deepEqual(await nav("组织资料").locator("a").allInnerTexts(), [
            "企业规范",
            "Bot 模板",
            "岗位模板",
            "AI 组织模板",
          ]);
          assert.equal(await text("组织结构管理").count(), admin ? 1 : 0);
          assert.equal(await text("岗位工作台").count(), 0);
          assert.equal(await text("管理 AI 组织").count(), 0);
        }
        if (label === "日程" || label === "邮件") {
          await checkConnected(p, label, () => record.requests.slice(from));
        }
      },
      shot,
    );
  const revoke = async (selector, hidden) => {
    await selector.waitFor();
    state.denied = true;
    try {
      const denied = p.waitForResponse(
        (response) => response.status() === 403 && /private-chat|artifacts/.test(response.url()),
      );
      await p.evaluate(() => window.dispatchEvent(new Event("focus")));
      await denied;
      await selector.waitFor({ state: "hidden" });
      await p.waitForLoadState("networkidle");
      assert.equal(await hidden.count(), 0);
    } finally {
      state.denied = false;
    }
  };
  try {
    await test({
      p,
      ctx,
      state,
      record,
      role,
      admin,
      run,
      go,
      open,
      link,
      tab,
      nav,
      text,
      button,
      main,
      revoke,
      origin,
      rail,
      account,
      destination,
    });
    assert.equal(record.blocked, 0);

    console.log(
      role,
      record.panels.length,
      "panels",
      record.requests.length,
      "requests",
      record.errors.length,
      "browser errors",
    );
  } finally {
    await ctx.close();
  }
}
export async function runOffline(test) {
  try {
    await server.listen();
    browser = await chromium.launch({ channel: "msedge", headless: true });
    for (const role of ["member", "t47", "admin"]) await exercise(role, test);
    assert.deepEqual(failed, []);
  } finally {
    await browser?.close();
    await server.close();
  }
}
