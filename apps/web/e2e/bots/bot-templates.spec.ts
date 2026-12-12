import { expect, test } from "@playwright/test";
import type { Routine } from "@rakazo/contracts";
import { captureScreenshot, completeOnboarding, rpc, signup } from "../helpers/helpers";

test("a bot template previews what it adds, then creates a bot with versioned role and Skill references", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signup(page, `templates-${Date.now()}@rakazo.test`, "password12", "Template Test");
  await completeOnboarding(page);

  await page.getByRole("button", { name: "Torchling能力中心", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Torchling能力中心", exact: true })
    .getByRole("tab", { name: "Bot 模板", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Torchling能力中心", exact: true });
  const cards = dialog.getByTestId("bot-template-card");
  await expect(cards).toHaveCount(8);
  const briefing = dialog.getByRole("button", { name: "私人主助手", exact: true });
  await expect(briefing).toHaveAccessibleDescription("个人统一工作入口、任务理解与组织");
  await dialog.getByRole("button", { name: "关闭能力中心", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(briefing).toBeFocused();
  await captureScreenshot(page, testInfo, "bot-templates");

  await briefing.click();
  const detail = dialog.getByTestId("bot-template-detail");
  await expect(detail.getByRole("heading", { name: "私人主助手" })).toBeVisible();
  await detail.getByRole("button", { name: /默认岗位/ }).click();
  await expect(detail.getByText(/ROLE-001 · V1.0/)).toBeVisible();
  await detail.getByRole("button", { name: /技能配置/ }).click();
  await expect(detail.getByText(/SK-001 · 1.0.0/)).toBeVisible();
  await captureScreenshot(page, testInfo, "bot-template-detail");

  await detail.getByRole("button", { name: "Create bot", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/app\/[^/?]+/);
  const botId = new URL(page.url()).pathname.split("/").pop()!;
  const routines = await rpc<Routine[]>(page, "routines/list", { botId });
  expect(routines).toEqual([]);
  await captureScreenshot(page, testInfo, "bot-template-created");

  // Opening the template again offers the bot it made instead of a second one.
  await page.goto(`/app/${botId}?templates`);
  await dialog.getByRole("button", { name: "私人主助手", exact: true }).click();
  await expect(detail.getByRole("button", { name: "Open", exact: true })).toBeVisible();
});
