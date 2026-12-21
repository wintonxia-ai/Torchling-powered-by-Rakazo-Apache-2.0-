// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { DebugWindow } from "./DebugWindow";

const { list } = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("../../lib/query/query", () => ({ useQueryUserId: () => "reader" }));
vi.mock("../../lib/query/rpc", () => ({ rpc: { organizations: { list } } }));
vi.mock("./BotDebugPanel", () => ({
  BotDebugPanel: ({ org, home }: { org: string; home: string }) => (
    <div>
      {org}/{home}
    </div>
  ),
}));
let root: ReturnType<typeof createQueryRoot>;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ spaces: [{ id: "home", kind: "private" }] })),
  );
  host = document.createElement("div");
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  vi.unstubAllGlobals();
});

it("uses the private default space when the membership list omits it", async () => {
  list.mockResolvedValue({ organizations: [{ id: "team", spaceIds: [], defaultSpaceId: "home" }] });
  await act(async () => root.render(<DebugWindow surface="embedded" />));
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toBe("team/home");
  });
});

it("keeps the debugger closed when two organizations claim the same home", async () => {
  list.mockResolvedValue({
    organizations: [
      { id: "a", spaceIds: ["home"] },
      { id: "b", spaceIds: ["home"] },
    ],
  });
  await act(async () => root.render(<DebugWindow surface="embedded" />));
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toContain("无法核实私人空间所属的组织");
  });
  expect(host.textContent).not.toContain("/home");
});
