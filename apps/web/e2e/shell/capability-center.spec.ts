import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, signup } from "../helpers/helpers";

test("switches capability modules in one accessible dialog and keeps the close action on screen", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signup(page, `center-${Date.now()}@rakazo.test`, "password12", "Center Test");
  await completeOnboarding(page);
  const opener = page.getByRole("button", { name: "Torchling能力中心", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Torchling能力中心" });
  await expect(dialog).toBeVisible();
  await dialog.evaluate((el) =>
    Promise.all(el.getAnimations().map((animation) => animation.finished)).then(() => undefined),
  );
  const first = await dialog.boundingBox();
  expect(first!.width).toBeGreaterThan(1080);
  const labels = [
    "Bot模板",
    "岗位工作台",
    "企业规范",
    "岗位模板库",
    "技能中心",
    "应用中心",
    "工作流管理",
  ];
  await expect(dialog.getByRole("tab")).toHaveText(labels);
  for (const label of labels) {
    const tab = dialog.getByRole("tab", { name: label, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("dialog")).toHaveCount(1);
    expect(await dialog.boundingBox()).toEqual(first);
  }
  await expect(dialog.getByRole("heading", { name: "我的工作流草稿" })).toBeVisible();
  await captureScreenshot(page, testInfo, "capability-center");
  await page.setViewportSize({ width: 390, height: 844 });
  const close = dialog.getByRole("button", { name: "关闭能力中心" });
  await expect(close).toBeInViewport();
  for (const tab of await dialog.getByRole("tab").all()) await expect(tab).toBeInViewport();
  await close.click();
  await expect(dialog).toHaveCount(0);
});
