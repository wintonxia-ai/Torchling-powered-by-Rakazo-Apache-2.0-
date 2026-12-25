// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeForm } from "./NativeEvents";

vi.mock("./wave5/schedule-work-api", () => ({
  WaveError: class WaveError extends Error {
    status = 500;
  },
  waveRequest: async () => [],
}));

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("explains why the create-event button stays disabled", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const start = new Date("2026-12-25T09:00:00");
  const end = new Date("2026-12-25T10:00:00");
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <NativeForm
          scope={{ uid: "u", spaceId: "s" }}
          slot={{ start, end, allDay: false }}
          close={() => {}}
          saved={() => {}}
          from="2026-12-25"
          to="2026-12-26"
        />
      </QueryClientProvider>,
    ),
  );
  const create = [...document.querySelectorAll("button")].find(
    (node) => node.textContent === "创建日程",
  );
  expect(create?.disabled).toBe(true);
  expect(create?.getAttribute("title")).toBe("请填写日程标题与有效时间");
  expect(document.body.textContent).toContain("请填写日程标题与有效时间");
});
