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
it("P2-AC-05 pins mount 2.7.0 and its seven dist artifacts and scopes global selectors", () => {
  const dir = join(import.meta.dirname, "../../../vendor/torchlink-mount");
  const info = JSON.parse(readFileSync(join(dir, "provenance.json"), "utf8"));
  expect(info.commit).toBe("bf9d548c8bfa15d3fa3905c625d06794f46491a6");
  expect(info.version).toBe("2.7.0");
  expect(info.packageJsonSha256).toBe(
    "b4b43cbcd213dd93118ab80384a33e583a4991a5abcd7cdfcb0763bae186887e",
  );
  expect(info.packageJsonPath).toBe("upstream/package.json");
  expect(
    createHash("sha256")
      .update(readFileSync(join(dir, info.packageJsonPath)))
      .digest("hex"),
  ).toBe(info.packageJsonSha256);
  expect(info.sha256).toEqual({
    "BotCommunicationPassportCard.d.ts":
      "1f1531e92be24b82c90767c99fb0793910ef3291d604ad3e3a534fea0b36d5a8",
    "calendar-layer.d.ts": "6bdf91424b2cbe975b57f30fc3846b3ea1c024465fc54aae2bfbcb1a7ee0808e",
    "index.d.ts": "3a70cbea04b3e1037978d6f7c052a8c09477cbe030c2bf08821cc7061f43b824",
    "index.js": "aa97771c0e48521ee5dd4c5ccf7827a7c305192703d89a543c27752f7c602a91",
    "style.css": "82f777278489e5490499768cd09f5577b8723c2c1476d9f828a44257ae5d8c20",
    "theme-utils.d.ts": "c9ec713b812bf3788320cd94f1f4cd4246aba32e336b2c15af0623d843be53a8",
    "TorchlingMount.d.ts": "e42c987a9f6afff1094526d141c6ce1407f351b9d512f0f888798a8eb11417ff",
  });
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
