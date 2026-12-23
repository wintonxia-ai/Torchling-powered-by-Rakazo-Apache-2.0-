// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { downloadBlob } from "./api";

const release = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL() {
        return "blob:https://unit.invalid/example";
      }
      static override revokeObjectURL = release;
    },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  release.mockClear();
});

it("keeps the URL alive after clicking a mounted download link", () => {
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    expect(this.isConnected).toBe(true);
    expect(this.download).toBe("规范.md");
  });
  downloadBlob(new Blob(["content"]), "规范.md");
  expect(click).toHaveBeenCalledOnce();
  expect(document.querySelector("a[download]")).toBeNull();
  vi.advanceTimersByTime(1000);
  expect(release).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(release).toHaveBeenCalledWith("blob:https://unit.invalid/example");
});
it("propagates a failed click and still releases the link and URL", () => {
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
    throw new Error("download blocked");
  });
  expect(() => downloadBlob(new Blob(), "规范.md")).toThrow("download blocked");
  expect(document.querySelector("a[download]")).toBeNull();
  vi.runAllTimers();
  expect(release).toHaveBeenCalledOnce();
});
