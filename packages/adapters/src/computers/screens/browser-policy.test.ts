import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BROWSER_POLICY } from "./linux-desktop.js";

const chinaPolicy = {
  HomepageLocation: "https://cn.bing.com",
  HomepageIsNewTabPage: false,
  RestoreOnStartup: 4,
  RestoreOnStartupURLs: ["https://cn.bing.com"],
  BookmarkBarEnabled: true,
  ManagedBookmarks: [
    { name: "必应", url: "https://cn.bing.com" },
    { name: "百度", url: "https://www.baidu.com" },
    { name: "企查查", url: "https://www.qcc.com" },
    { name: "国家企业信用信息公示系统", url: "https://www.gsxt.gov.cn" },
  ],
};

describe("hosted Chromium browser policy", () => {
  it("defaults to Bing China and four work bookmarks", () => {
    const imagePolicy = JSON.parse(
      readFileSync(
        new URL("../../../../../infra/sandboxes/computer/browser-policy.json", import.meta.url),
        "utf8",
      ),
    ) as Record<string, unknown>;
    expect(JSON.parse(BROWSER_POLICY)).toEqual(imagePolicy);
    expect(imagePolicy).toMatchObject(chinaPolicy);
    expect(imagePolicy.PasswordManagerEnabled).toBe(false);
    expect(imagePolicy.AutofillAddressEnabled).toBe(false);
    expect(imagePolicy.AutofillCreditCardEnabled).toBe(false);
    expect(imagePolicy.DefaultPopupsSetting).toBe(1);
  });
});
