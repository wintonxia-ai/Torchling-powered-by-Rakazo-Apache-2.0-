import { expect, it } from "vitest";
import { blockedUploadFileName } from "./upload-filename.js";

it("rejects html exe and js at init without blocking svg light preview", () => {
  expect(blockedUploadFileName("page.html")).toBe(true);
  expect(blockedUploadFileName("legacy.HTM")).toBe(true);
  expect(blockedUploadFileName("doc.xhtml")).toBe(true);
  expect(blockedUploadFileName("tool.exe")).toBe(true);
  expect(blockedUploadFileName("hook.js")).toBe(true);
  expect(blockedUploadFileName("一次图.svg")).toBe(false);
  expect(blockedUploadFileName("notes.md")).toBe(false);
});
