// Run from apps/web with node e2e/unified-shell/offline.mjs <empty evidence folder>.
// Real built-in components and browser. Only server responses use synthetic fixtures.
import assert from "node:assert/strict";
import { join } from "node:path";
import { runOffline } from "./harness.mjs";
import { checkFiles } from "./shared-files.mjs";

await runOffline(
  async ({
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
  }) => {
    await run(
      "同事私聊",
      async () => {
        await go("/w/messages?person=tb&spaceId=home");
        await nav("主导航").waitFor();
        await p.locator("[aria-label=会话文件] a").waitFor({ timeout: 18000 });
        await button("同事").waitFor();
        await p.getByRole("button", { name: /周辰.*同事/ }).waitFor();
        await p
          .locator('aside[aria-label="会话资料"]')
          .getByText("同事", { exact: true })
          .waitFor();
        assert.equal(await p.locator('a[href*="/app/artifacts/report"]').count(), 2);
        await p.getByLabel("搜索近期消息").fill("复盘");
        await button("插入制品链接").click();
        await button("模拟计划.txt").click();
        assert.match(
          await p.getByLabel("消息内容").inputValue(),
          /artifacts\/report\?spaceId=home/,
        );
      },
      true,
    );
    const persistent = await main.elementHandle();
    await run(
      "工作台",
      async () => {
        assert.equal(await text("进入工作台主 Bot").count(), 0);
        await link("主导航", "工作台").click();
        await p
          .locator('[data-testid=shell-root] [aria-label="工作台会话"]')
          .waitFor({ timeout: 15000 });
        await p.locator('[aria-label="工作台详情"]').waitFor();
        await button("附加文件").waitFor();
        await button("发送").waitFor();
        await p.getByRole("tab", { name: "上下文", exact: true }).click();
        await p
          .getByText(/当前会话/)
          .first()
          .waitFor();
        await p.getByRole("tab", { name: "档案", exact: true }).click();
        await button("Bot 档案与电脑").waitFor();
        const list = await p.locator('[aria-label="工作台会话"]').textContent();
        assert.doesNotMatch(list, /企业知识助手|全员公共 Bot/);
        assert.doesNotMatch(list, /未标记助手|定向助手|项目助理/);
        assert.equal(new URL(p.url()).pathname, "/app/personal");
        const rect = await main.boundingBox();
        assert.equal(rect.width, 64);
        assert.equal(rect.x, 17);
        assert.equal(
          await main.evaluate((el) => getComputedStyle(el.parentElement).borderRadius),
          "18px",
        );
      },
      true,
    );
    await run(
      "会话往返",
      async () => {
        assert.equal(await text("回到消息").count(), 0);
        await link("主导航", "消息").click();
        await button("公共/项目 Bot").click();
        await text("企业知识助手").click();
        await text("模拟旧内容").waitFor();
        assert.equal(new URL(p.url()).searchParams.get("bot"), "allbot");
        assert.equal(await persistent.evaluate((el) => el.isConnected), true);
      },
      true,
    );
    await checkFiles({ p, state, record, run, admin, destination });
    await run(
      "私聊焦点撤权",
      () => revoke(text("模拟旧内容"), p.locator("[aria-label=私聊消息]")),
      true,
    );
    await run(
      "邀请权限",
      async () => {
        await text("产品协同群").click();
        await button("邀请 Bot").click();
        const dialog = p.getByRole("dialog");
        await dialog.getByText("企业知识助手").first().waitFor();
        assert.equal(await dialog.getByText("邀请同事").count(), 0);
        assert.equal(await dialog.getByText("方晓").count(), 0);
      },
      true,
    );
    await p.keyboard.press("Escape");
    await open("任务", "nav[aria-label=任务分类]", true);
    await tab("任务分类", "目标管理");
    await tab("任务分类", "工作流");
    await open("日程", "[aria-label=搜索日程]", true);
    await open("邮件", "[aria-label=搜索邮件]", true);
    await open("组织", "nav[aria-label=组织资料]", true);
    for (const name of ["企业规范", "Bot 模板", "岗位模板", "AI 组织模板"])
      await tab("组织资料", name, true);
    if (admin)
      await run(
        "组织设计",
        async () => {
          await go("/w/org/admin");
          await button("授权项目管理员").waitFor();
          assert.equal(await button("负责人换任").isDisabled(), true);
          await button("授权项目管理员").click();
          await text("项目负责人授予与撤销").waitFor();
        },
        true,
      );
    await open("空间", "nav[aria-label=文件分类]", true);
    await run(
      "我创建的",
      async () => {
        await link("文件分类", "我创建的").click();
        await text("暂无符合条件的制品").waitFor();
        assert.equal(await text("模拟计划.txt").count(), 0);
      },
      true,
    );
    await run(
      "共享文件撤权",
      async () => {
        await link("文件分类", "共享给我的").click();
        await revoke(text("排期.pdf"), p.locator('[aria-label="下载 排期.pdf"]'));
      },
      true,
    );
    await run(
      "制品预览",
      async () => {
        await link("文件分类", "全部文件").click();
        await text("模拟计划.txt").click();
        await text("offline-report").waitFor();
      },
      true,
    );
    await run(
      "最近查看",
      async () => {
        await link("空间范围", "最近查看").click();
        await text("模拟计划.txt").waitFor();
        await link("文件分类", "共享给我的").click();
        await text("共享文件暂未提供最近查看记录").waitFor();
        assert.equal(await text("排期.pdf").count(), 0);
        await link("文件分类", "全部文件").click();
        await text("模拟计划.txt").waitFor();
      },
      true,
    );
    await run(
      "制品撤权",
      async () => {
        await text("模拟计划.txt").click();
        await revoke(text("offline-report"), p.getByText("模拟计划.txt", { exact: true }));
      },
      true,
    );
    if (role === "member") {
      const other = await ctx.newPage();
      other.setDefaultTimeout(8000);
      await other.setContent("<h1>Offline PDF preview</h1>");
      const pdf = await other.pdf({ format: "A5" });
      const image = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      );
      const report = state.file;
      for (const [ext, mimeType, bytes] of [
        ["html", "text/html", Buffer.from("<h1>Offline preview</h1>")],
        ["png", "image/png", image],
        ["pdf", "application/pdf", pdf],
      ]) {
        await run(`双标签-${ext}`, async () => {
          const name = `sample.${ext}`;
          state.file = {
            ...report,
            name,
            mimeType,
            size: bytes.length,
            contentBase64: bytes.toString("base64"),
          };
          const url = `${origin}/app/artifacts/report?spaceId=home`;
          const preview = ext === "png" ? `img[alt="${name}"]` : `iframe[title="${name}"]`;
          try {
            await other.goto(url, { waitUntil: "domcontentloaded" });
            await other.locator(preview).waitFor();
            if (ext === "png") await other.locator(preview).evaluate((img) => img.decode());
            if (ext === "pdf")
              assert.match(await other.locator(preview).getAttribute("src"), /^blob:/);
            if (ext === "html")
              assert.equal(await other.locator(preview).getAttribute("sandbox"), "allow-scripts");
            await other.screenshot({ path: join(destination, `member-${ext}-before.png`) });
            await p.bringToFront();
            state.denied = true;
            const deny = other.waitForResponse(
              (r) => r.status() === 403 && r.url().includes("artifacts/"),
            );
            await other.bringToFront();
            await other.evaluate(() => window.dispatchEvent(new Event("focus")));
            await deny;
            await other.locator(preview).waitFor({ state: "detached" });
            await other.screenshot({ path: join(destination, `member-${ext}-after.png`) });
            await other.locator(rail).getByRole("link", { name: "能力", exact: true }).click();
            await other.locator("nav[aria-label=能力分类]").waitFor();
            const refused = other.waitForResponse(
              (r) => r.status() === 403 && r.url().includes("artifacts/"),
            );
            await other.goBack();
            await refused;
            await other.waitForLoadState("networkidle");
            assert.equal(other.url(), url);
            assert.equal(await other.locator(preview).count(), 0);
            assert.equal(await other.getByText(name, { exact: true }).count(), 0);
          } finally {
            state.denied = false;
            state.file = report;
          }
        });
      }
      await other.close();
      await p.bringToFront();
    }
    for (const name of [
      "回收站",
      "谷歌云盘",
      "企业公共空间",
      "私人工作空间",
      "产品设计组",
      "产品开发",
    ]) {
      await run(name, async () => {
        await link("空间范围", name).click();
        await nav("空间范围").locator("[aria-current=page]").filter({ hasText: name }).waitFor();
        if (name === "产品开发" && role === "t47") await text("项目负责人").waitFor();
      });
    }
    await run(
      "空间与成员",
      async () => {
        await link("空间范围", "空间与成员").click();
        await text("空间成员").waitFor();
        assert.equal(await button("添加空间成员").count(), 0);
        assert.equal(await text("空间管理者").count(), 0);
      },
      true,
    );
    await open("能力", "nav[aria-label=能力分类]", true);
    await tab("能力分类", "应用中心", true);
    await run("能力工作流", async () => {
      await text("工作流草稿").click();
      await text("返回应用中心").waitFor();
    });
    await tab("能力分类", "harness 中心", true);
    await run(
      "账户菜单",
      async () => {
        await p.locator(account).click();
        await p.getByRole("menuitem").first().waitFor();
        assert.deepEqual(await p.getByRole("menuitem").allInnerTexts(), [
          "设置",
          "文档",
          "企业",
          "邀请成员",
          "退出登录",
        ]);
      },
      true,
    );
    await run(
      "设置",
      async () => {
        await p.getByRole("menuitem", { name: "设置" }).click();
        await nav("设置分类").waitFor();
        assert.deepEqual(await nav("设置分类").locator("button").allInnerTexts(), [
          "通用",
          "账户",
          "模型",
          "保管库",
          "记忆",
          "语音",
          "电脑",
        ]);
      },
      true,
    );
    for (const label of ["通用", "账户", "模型", "保管库", "记忆", "语音", "电脑"])
      await run(
        `设置-${label}`,
        async () => {
          await nav("设置分类").getByRole("button", { name: label, exact: true }).click();
          if (label === "模型") {
            if (admin) await p.getByTestId("torchling-router-settings").waitFor();
            else await p.getByText(/当前账户没有权限管理此项设置/).waitFor();
            assert.equal(await p.getByTestId("torchling-router-settings").count(), admin ? 1 : 0);
          }
        },
        label === "模型",
      );
    await p.keyboard.press("Escape");
    for (const path of [
      "/governance/appointments",
      "/governance/project-trace",
      "/governance/workspaces",
    ])
      await run(path.split("/").at(-1), async () => go(path));
    if (admin) {
      await open("管理", "nav[aria-label=管理分类]", true);
      assert.deepEqual(await nav("管理分类").locator("a").allInnerTexts(), [
        "智能权限",
        "用量",
        "上下文调试",
        "协作审批",
      ]);
      for (const name of ["智能权限", "用量", "上下文调试", "协作审批"])
        await tab("管理分类", name, true);
      for (const name of ["工作空间审批", "授权项目管理员", "项目空间申请", "公共 AI 岗位申请"])
        await tab("协作审批分类", name, true);
    } else {
      for (const path of [
        "/w/manage/permissions",
        "/w/manage/usage",
        "/w/manage/debug",
        "/w/manage/collaboration",
        "/admin/torchling",
        "/w/org/admin",
      ]) {
        await run(
          `403-${path.split("/").at(-1)}`,
          async () => {
            const start = record.requests.length;
            await go(path);
            await p.getByText(/403/).first().waitFor();
            if (path.endsWith("/permissions")) {
              await p.reload({ waitUntil: "domcontentloaded" });
              await p.getByText(/403/).first().waitFor();
            }
            await p.waitForLoadState("networkidle");
            const extra = record.requests
              .slice(start)
              .map((r) => r.path)
              .filter(
                (url) =>
                  ![
                    "/api/monitoring/config",
                    "/api/auth/get-session",
                    "/api/auth/capabilities",
                    "/api/v1/torchling/workspaces",
                    "/rpc/trustedLinkSites/list",
                  ].includes(url),
              );
            assert.deepEqual(extra, []);
          },
          path.endsWith("/permissions"),
        );
      }
    }
    await run(
      "仅名称投影",
      async () => {
        state.minimal = true;
        await go("/w/workbench");
        await p.getByText(/部分 Bot 未标明全员范围/).waitFor();
        assert.equal(await text("未标记助手").count(), 0);
      },
      true,
    );
    await run(
      "客户隔离",
      async () => {
        const start = record.requests.length;
        await go("/portal/customer/offline");
        await p.locator('[data-customer-portal="closed"]').waitFor();
        await p.waitForLoadState("networkidle");
        assert.equal(await p.locator("[data-torchling-workspace]").count(), 0);
        assert.equal(await main.count(), 0);
        assert.deepEqual(record.requests.slice(start), []);
      },
      true,
      true,
    );
  },
);
