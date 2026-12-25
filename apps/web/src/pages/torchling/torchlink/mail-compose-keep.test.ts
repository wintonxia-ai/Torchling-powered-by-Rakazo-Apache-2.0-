// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import {
  clearAllComposeSnaps,
  clearComposeSnap,
  composeStoreKey,
  readComposeSnap,
  writeComposeSnap,
} from "./mail-compose-keep";

afterEach(() => sessionStorage.clear());

it("keeps a long unsent draft only inside the current mailbox identity", () => {
  const mine = JSON.stringify(["u", "org", "s", "box", 1, 0]);
  const other = JSON.stringify(["v", "org", "s", "box", 1, 0]);
  const body = "长草稿".repeat(4000);
  writeComposeSnap(mine, { to: "a@example.test", cc: "", subject: "季度方案", body });
  expect(readComposeSnap(mine)?.body).toBe(body);
  expect(readComposeSnap(other)).toBeUndefined();
  expect(sessionStorage.getItem(composeStoreKey(mine))).toContain("季度方案");
  clearComposeSnap(mine);
  expect(readComposeSnap(mine)).toBeUndefined();
});

it("clears every compose draft key without touching unrelated session storage", () => {
  writeComposeSnap("u", { to: "", cc: "", subject: "季度方案", body: "正文" });
  sessionStorage.setItem("other", "keep");
  clearAllComposeSnaps();
  expect(sessionStorage.getItem(composeStoreKey("u"))).toBeNull();
  expect(sessionStorage.getItem("other")).toBe("keep");
});
