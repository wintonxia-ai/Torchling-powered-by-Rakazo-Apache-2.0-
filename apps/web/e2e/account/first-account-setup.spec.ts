import { expect, test } from "@playwright/test";
import { captureScreenshot } from "../helpers/helpers";

const setupCapabilities = {
  passwordAuth: true,
  sso: null,
  passwordReset: false,
  resetUrl: null,
  registrationOpen: false,
  firstAccountSetup: true,
};

test.beforeEach(async ({ page }) => {
  await page.route("**/api/auth/get-session**", (route) => route.fulfill({ json: null }));
  await page.route("**/api/auth/capabilities", (route) =>
    route.fulfill({ json: setupCapabilities }),
  );
});

test("a fresh deployment explains where to get its first-account link", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await page.getByRole("link", { name: "进入炬灵" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByRole("heading", { name: "首次开通炬灵" })).toBeVisible();
  await expect(page.getByRole("link", { name: "查看帮助中心" })).toBeVisible();
  await expect(page.getByRole("link", { name: "查看帮助中心" })).toHaveAttribute(
    "href",
    "https://www.torchling.com/explore/",
  );
  await expect(page.getByText(/链接只能用一次，15 分钟内有效/)).toBeVisible();
  await expect(page.getByLabel("管理员邮箱")).toHaveCount(0);
  await captureScreenshot(page, testInfo, "first-account-locked");

  await page.goto("/sign-up#setup=example");
  await expect(page.getByLabel("管理员邮箱")).toBeVisible();
  await expect(page.getByLabel("设置密码（至少 16 位）", { exact: true })).toHaveAttribute(
    "minlength",
    "16",
  );
  await expect(page.getByRole("button", { name: "显示密码" })).toBeVisible();
  await expect(page.getByRole("button", { name: "完成开通" })).toBeVisible();
  await expect(page).toHaveURL(/\/sign-up$/);
  await captureScreenshot(page, testInfo, "first-account-form");
});

test("the setup link still works after refreshing the form", async ({ page }) => {
  await page.route("**/api/auth/first-account", (route) => route.fulfill({ status: 403 }));
  await page.goto("/sign-up#setup=example");
  await expect(page).toHaveURL(/\/sign-up$/);
  await page.reload();
  await page.getByLabel("管理员邮箱").fill("setup@example.test");
  await page.getByLabel("设置密码（至少 16 位）", { exact: true }).fill("fake-owner-password-123");
  const [request] = await Promise.all([
    page.waitForRequest((request) => request.url().endsWith("/api/auth/first-account")),
    page.getByRole("button", { name: "完成开通" }).click(),
  ]);
  expect(request.postDataJSON()).toMatchObject({ token: "example" });
});

test("a setup link stays private when loading sign-in options fails", async ({ page }) => {
  await page.route("**/api/auth/capabilities", (route) => route.fulfill({ status: 503 }), {
    times: 1,
  });
  await page.goto("/sign-up#setup=example");
  await expect(page.getByText("暂时无法加载登录方式，请重试。")).toBeVisible();
  await expect(page).toHaveURL(/\/sign-up$/);

  await page.getByRole("button", { name: "重试" }).click();
  await expect(page.getByRole("button", { name: "完成开通" })).toBeVisible();
});

test("a rejected setup link returns to the setup instructions", async ({ page }, testInfo) => {
  await page.route("**/api/auth/first-account", (route) => route.fulfill({ status: 403 }));
  await page.goto("/sign-up#setup=example");
  await page.getByLabel("管理员邮箱").fill("setup@example.test");
  await page.getByLabel("设置密码（至少 16 位）", { exact: true }).fill("fake-owner-password-123");
  await page.getByRole("button", { name: "完成开通" }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "开通链接无效或已过期。请核对管理员邮箱，再从服务器获取新链接。",
  );
  await expect(page.getByRole("link", { name: "查看帮助中心" })).toBeVisible();
  await expect(page.getByRole("button", { name: "完成开通" })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "first-account-expired-link");

  await page.goto("/sign-up#setup=replacement");
  await expect(page.getByRole("button", { name: "完成开通" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a failed automatic sign-in after setup lets the owner sign in again", async ({
  page,
}, testInfo) => {
  await page.route("**/api/auth/first-account", (route) => route.fulfill({ status: 204 }));
  await page.route("**/api/auth/sign-in/email", (route) => route.abort());
  await page.goto("/sign-up?next=%2Fintegrations%2Fsetup#setup=example");
  await page.getByLabel("管理员邮箱").fill("setup@example.test");
  await page.getByLabel("设置密码（至少 16 位）", { exact: true }).fill("fake-owner-password-123");
  await page.getByRole("button", { name: "完成开通" }).click();
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fintegrations%2Fsetup$/);
  await expect(page.getByRole("status")).toHaveText("管理员账号已开通，请用刚设置的密码登录。");
  await expect(page.getByRole("button", { name: "登录", exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "first-account-sign-in-retry");
});

test("the setup form offers to correct a likely email typo before submitting", async ({
  page,
}, testInfo) => {
  await page.route("**/api/auth/first-account", (route) => route.fulfill({ status: 403 }));
  await page.goto("/sign-up#setup=example");
  await page.getByLabel("管理员邮箱").fill("setup-example@gmial.com");
  await page.getByLabel("设置密码（至少 16 位）", { exact: true }).fill("fake-owner-password-123");
  await page.getByRole("button", { name: "完成开通" }).click();

  const suggestion = page.getByRole("button", { name: "setup-example@gmail.com" });
  await expect(suggestion).toBeVisible();
  await captureScreenshot(page, testInfo, "first-account-email-typo");
  await suggestion.click();
  const [request] = await Promise.all([
    page.waitForRequest((request) => request.url().endsWith("/api/auth/first-account")),
    page.getByRole("button", { name: "完成开通" }).click(),
  ]);
  expect(request.postDataJSON()).toMatchObject({ email: "setup-example@gmail.com" });
});

test("a setup form opened before another claim redirects to sign-in", async ({
  page,
}, testInfo) => {
  let setupComplete = false;
  await page.route("**/api/auth/capabilities", (route) =>
    setupComplete
      ? route.fulfill({
          json: { ...setupCapabilities, firstAccountSetup: false },
        })
      : route.fallback(),
  );
  await page.route("**/api/auth/first-account", (route) => {
    setupComplete = true;
    return route.fulfill({ status: 409 });
  });
  await page.goto("/sign-up#setup=example");
  await page.getByLabel("管理员邮箱").fill("setup@example.test");
  await page.getByLabel("设置密码（至少 16 位）", { exact: true }).fill("fake-owner-password-123");
  await page.getByRole("button", { name: "完成开通" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByRole("heading", { name: "炬灵 Torchling" })).toBeVisible();
  await captureScreenshot(page, testInfo, "first-account-completed-sign-in");
});
