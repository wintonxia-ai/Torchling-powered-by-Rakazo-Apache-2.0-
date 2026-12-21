// @vitest-environment jsdom
import { expect, it, vi } from "vitest";

vi.mock("./employee-root", () => {
  throw Error("fixture-secret");
});
vi.mock("./shell-v3/CustomerPortal", () => {
  throw Error("fixture-secret");
});

it.each(["/w/workbench", "/portal/customer"])(
  "contains startup and logs only fixed categories at %s",
  async (path) => {
    vi.resetModules();
    window.history.replaceState(null, "", path);
    document.body.innerHTML = '<div id="root"></div>';
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const listeners = vi.spyOn(window, "addEventListener");
    try {
      await import("./main");
      await vi.waitFor(() =>
        expect(document.querySelector("#root button")?.textContent).toContain("重试"),
      );
      const rejection = Object.assign(new Event("unhandledrejection"), {
        reason: "fixture-secret",
      });
      window.dispatchEvent(rejection);
      window.dispatchEvent(new ErrorEvent("error", { message: "fixture-secret" }));
      expect(log.mock.calls).toEqual([
        ["Application startup failed"],
        ["Unhandled application rejection"],
        ["Uncaught application error"],
      ]);
    } finally {
      for (const [name, listener] of listeners.mock.calls) {
        if (name === "error" || name === "unhandledrejection")
          window.removeEventListener(name, listener);
      }
      document.body.replaceChildren();
      window.history.replaceState(null, "", "/");
    }
  },
);
