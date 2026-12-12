import { expect, test } from "@playwright/test";
import {
  activeBotId,
  captureScreenshot,
  completeOnboarding,
  rpc,
  signup,
} from "../helpers/helpers";

test("keeps the chat clear when an existing browser reaches the old star threshold", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await signup(page, `star-prompt-${Date.now()}@rakazo.test`, "password12", "Sample");
  await completeOnboarding(page);
  await rpc(page, "onboarding/dismissFocus", { botId: activeBotId(page) });
  await page.evaluate(() => localStorage.setItem("rakazo.githubStarPrompt.sent", "5"));

  const composer = page.getByRole("combobox", { name: /Message/ });
  await composer.fill("What should I work on today?");
  await composer.press("Enter");

  const prompt = page.getByRole("complementary", { name: "Star on GitHub" });
  await expect(
    page.getByTestId("transcript").getByText("What should I work on today?", { exact: true }),
  ).toBeVisible();
  await expect(prompt).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("rakazo.githubStarPrompt.sent")))
    .toBe("5");
  await captureScreenshot(page, testInfo, "chat-without-star-prompt");
  await page.reload();
  await composer.fill("And tomorrow?");
  await composer.press("Enter");
  await expect(
    page.getByTestId("transcript").getByText("And tomorrow?", { exact: true }),
  ).toBeVisible();
  await expect(prompt).toBeHidden();
});
