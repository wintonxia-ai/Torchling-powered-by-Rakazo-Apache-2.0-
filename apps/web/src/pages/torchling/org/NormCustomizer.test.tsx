// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { NormCustomizer } from "./NormCustomizer";

let admin = true;
vi.mock("./studio", async (original) => ({
  ...(await original<typeof import("./studio")>()),
  useStudio: () => ({ home: "home", uid: "owner", admin }),
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});

it("shows the one-minute customizer entry to administrators and hides it from members", async () => {
  admin = true;
  await act(async () => root.render(<NormCustomizer />));
  expect(host.textContent).toContain("1 分钟定制本企业规范");
  admin = false;
  await act(async () => root.render(<NormCustomizer />));
  expect(host.textContent).not.toContain("1 分钟定制本企业规范");
  expect(host.querySelector("button")).toBeNull();
});
