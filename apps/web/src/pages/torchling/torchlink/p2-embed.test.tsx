// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flush } from "@rakazo/core/test-async";
import { defaultScheduler, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { MemoryRouter, useLocation, useNavigationType, useSearchParams } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { primeSpaceBootstrap } from "../../../lib/bootstrap";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import {
  ActiveSpace,
  useWorkspace,
  WorkspaceContextProvider,
} from "../../../shell-v3/workspace-context";
import { EnterpriseProfile } from "../../role-workbench/enterprise-profile";
import { tabs } from "../../role-workbench/role-workbench-panel";
import { MailSlot } from "./slots";

vi.mock("../../../lib/query/follow-stream", () => ({ followStream: vi.fn(() => vi.fn()) }));
vi.mock("../../../lib/bootstrap", async (load) => ({
  ...(await load<typeof import("../../../lib/bootstrap")>()),
  primeSpaceBootstrap: vi.fn(),
}));
const id = "cm5xexample000000000000000";
const request = vi.fn<typeof fetch>();
let host: HTMLDivElement, root: ReturnType<typeof createQueryRoot>;
const bot = {
  id: "remote",
  externalBotId: id,
  name: "采购协作助手",
  org: "采购组",
  status: "active",
  role: "采购",
  mailbox: "bot@example.invalid",
  internalId: "agent",
  approver: "林",
  since: "2026-12-19",
  nationalAicSlot: { status: "unassigned", note: "" },
  acpsSandbox: { formatValid: false, note: "" },
  e2PublicCard: {
    publisherDomain: "example.invalid",
    verificationLevel: "E2",
    selfAssertedNote: "",
    knownRevocationHistory: [],
  },
  allowed: [],
  forbidden: [],
  changes: [],
};
beforeEach(() => {
  notifyManager.setScheduler((fn) => fn());
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "fetch",
    request.mockReset().mockImplementation(async (input) => {
      const path = new URL(String(input), "https://local.invalid").pathname;
      if (path.endsWith("/workspaces"))
        return Response.json({
          uid: "u",
          admin: true,
          bots: [],
          publicBots: [{ id, name: bot.name }],
          people: [],
          spaces: [
            { id: "private", kind: "private", name: "Home" },
            { id: "local-shared", kind: "shared", name: "Team", manager: false },
            { id: "catalog", kind: "shared", name: "Catalog", manager: true },
          ],
        });
      if (path.endsWith("/positions/enterprise"))
        return Response.json({
          name: bot.name,
          description: "询价",
          instructions: "",
          baseline: "1",
          history: [],
        });
      if (path.endsWith("/torchlink/status")) return Response.json({ configured: true });
      if (path.endsWith("/session/me"))
        return Response.json({
          userId: "u",
          principal_id: "u",
          tenant_id: "org",
          roles: ["operator"],
          authorized_project_ids: ["space:local-shared"],
          auth_mode: "host_assertion",
          active_bot_epoch: 1,
          name: "林",
          title: "采购",
          orgName: "采购组",
          mailboxId: "box",
          mailboxAddress: "u@example.invalid",
          avatarText: "林",
          role: "operator",
        });
      if (path.endsWith("/bots")) return Response.json([bot]);
      if (path.endsWith("/health/control-plane"))
        return Response.json({
          status: "healthy",
          lastHeartbeatAt: "now",
          escapeCard: {
            providerName: "团队邮箱",
            webmailUrl: "https://example.invalid",
            adminConsoleUrl: "https://example.invalid",
            emergencySteps: [],
            cachedAt: "now",
            note: "",
          },
        });
      if (path.endsWith("/sync-health"))
        return Response.json({
          mailboxId: "box",
          mailboxAddress: "u@example.invalid",
          overallState: "synced",
          summaryText: "已同步",
          lastSyncedAt: "now",
          directories: [],
        });
      return Response.json([]);
    }),
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
  notifyManager.setScheduler(defaultScheduler);
});

function Page() {
  const { activeSpaceId, route } = useWorkspace();
  const [params] = useSearchParams();
  const { pathname, search } = useLocation();
  const method = useNavigationType();
  if (route === "capability/skills")
    return (
      <output>
        {method} {pathname + search}
      </output>
    );
  if (route.startsWith("org/"))
    return (
      <EnterpriseProfile botId={id} initial={tabs.find((t) => t.id === params.get("panel"))?.id} />
    );
  return (
    <ActiveSpace>
      <MailSlot uid="u" spaceId={activeSpaceId ?? undefined}>
        fallback
      </MailSlot>
    </ActiveSpace>
  );
}
async function show(path: string, text: string) {
  await act(async () =>
    root.render(
      <QueryUserProvider value="u">
        <MemoryRouter initialEntries={[path]}>
          <WorkspaceContextProvider uid="u">
            <Page />
          </WorkspaceContextProvider>
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
  await vi.waitFor(
    async () => {
      await act(flush);
      expect(host.textContent).toContain(text);
    },
    { timeout: 15000 },
  );
}
it("P2-AC-05 pins mount 2.6.0 and its seven dist artifacts and scopes global selectors", () => {
  const dir = join(import.meta.dirname, "../../../vendor/torchlink-mount");
  const info = JSON.parse(readFileSync(join(dir, "provenance.json"), "utf8"));
  expect(info.commit).toBe("edfb8d6374bb13cfaacaa1150d276a5a86ad7e7c");
  expect(info.version).toBe("2.6.0");
  expect(info.packageJsonSha256).toBe(
    "2773f2f79c9c42f86a7bcd86bcdd3ffbedb7e43881e3f1d73b4befc4dff86337",
  );
  expect(Object.keys(info.sha256)).toHaveLength(7);
  for (const [name, expected] of Object.entries(info.sha256))
    expect(
      createHash("sha256")
        .update(readFileSync(join(dir, name)))
        .digest("hex"),
    ).toBe(expected);
  const css = readFileSync(join(dir, "style.css"), "utf8").replaceAll(/\/\*[\s\S]*?\*\//g, "");
  expect(css).not.toMatch(/(?:^|[{},])\s*(?::root|html|body)\b/i);
});
it("P2-AC-05/06 starts on public card seven and resolves the host CUID", async () => {
  await show("/w/org/ai-orgs/bots/" + id + "?panel=card", "企业邮箱与电子名片 ·");
  const buttons = host.querySelectorAll('nav[aria-label="岗位工作台导航"] button');
  expect(buttons[6]?.textContent).toBe("对外邮箱与简介");
  expect(buttons[6]?.getAttribute("aria-pressed")).toBe("true");
  expect(
    request.mock.calls.some(([url]) => String(url).endsWith("/bots?externalBotId=" + id)),
  ).toBe(true);
});
it("P2-AC-06 admits visible shared mail without work-space bootstrap", async () => {
  await show("/w/mail?spaceId=local-shared", "收件箱");
  expect(host.textContent).not.toContain("当前空间不可用");
  expect(primeSpaceBootstrap).not.toHaveBeenCalled();
  expect(
    request.mock.calls.some(
      ([url, init]) =>
        String(url).endsWith("/session/me") &&
        new Headers(init?.headers).get("x-rakazo-space-id") === "local-shared",
    ),
  ).toBe(true);
});
it.each(["/w/mail?spaceId=unknown", "/w/tasks?spaceId=local-shared"])(
  "P2-AC-06 guards %s",
  async (path) => {
    await show(path, "当前空间不可用");
    expect(host.querySelector(".torchlink-mount-root")).toBeNull();
  },
);
it("P2-AC-06 replaces a legacy skills URL and keeps its search", async () => {
  await show("/w/skills?q=foo", "REPLACE /w/capability/skills?q=foo");
});
