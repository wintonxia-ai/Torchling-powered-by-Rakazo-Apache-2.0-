// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient, setQueryUser } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import {
  beginDissolveAiOrg,
  endDissolveAiOrg,
  navigationAccess,
  useNavigationAccess,
} from "../../../shell-v3/navigation-cache";
import { WorkspaceContextProvider } from "../../../shell-v3/workspace-context";
import { ArchiveAiOrgDialog } from "./ArchiveAiOrgDialog";
import type { Team } from "./studio";

vi.mock("../../../lib/bootstrap", () => ({
  primeSpaceBootstrap: vi.fn(async (spaceId: string) => ({ me: { userId: "user", spaceId } })),
  applyAccountCapabilities: vi.fn(),
  discardPrimedBootstrap: vi.fn(),
}));
vi.mock("../../../lib/query/follow-stream", () => ({ followStream: () => () => {} }));

const team: Team = {
  id: "evo-1",
  space: "org-space",
  name: "我的 AI 进化组织",
  leader: "leader-1",
  edit: true,
  revision: 3,
  memberRevision: 2,
  isDefault: true,
  kind: "evolution",
};

const homeDirectory = {
  uid: "user",
  admin: true,
  people: [],
  publicBots: [],
  bots: [
    { id: "main", name: "主助手", isMain: true },
    { id: "leader-1", name: "负责人", isMain: true },
  ],
  spaces: [
    { kind: "private", id: "home", name: "私人" },
    { kind: "ai-organization", id: "org-space", name: "进化组织", manager: true },
  ],
};

let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
let dissolved = false;

function Probe() {
  const access = useNavigationAccess();
  const location = useLocation();
  if (access.blocked) return <p>{access.blocked === 401 ? "登录状态已变化" : "访问权限已变化"}</p>;
  return (
    <>
      <output data-search={location.search} />
      <ArchiveAiOrgDialog team={team} onClose={() => {}} />
    </>
  );
}

async function until(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(flush);
    assertion();
  });
}

beforeEach(() => {
  dissolved = false;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/v1/torchling/workspaces"))
      return Response.json(
        dissolved
          ? {
              ...homeDirectory,
              bots: [{ id: "main", name: "主助手", isMain: true }],
              spaces: [{ kind: "private", id: "home", name: "私人" }],
            }
          : homeDirectory,
      );
    if (url.includes("/ai-organizations")) {
      const request = JSON.parse(String(init?.body ?? "{}")) as { action?: string };
      if (request.action === "archive_preview")
        return Response.json({
          teamId: team.id,
          name: team.name,
          isDefaultEvolution: true,
          activeBotCount: 2,
          linkedBotCount: 1,
          activeWorkflowCount: 3,
          openTaskStateCount: 4,
        });
      if (request.action === "archive") {
        dissolved = true;
        return Response.json({
          archived: true,
          teamId: team.id,
          spaceId: team.space,
          archivedBotIds: ["leader-1"],
          unlinkedBotIds: [],
          archivedAt: "2026-12-24T08:10:00.000Z",
          disabledWorkflows: 3,
          closedTaskStates: 4,
        });
      }
      if (request.action === "roster")
        return Response.json({
          bots: [{ id: "leader-1", team: team.id, space: team.space, main: true }],
          teams: dissolved ? [] : [team],
        });
    }
    return Response.json({});
  });
  host = document.body.appendChild(document.createElement("div"));
  setQueryUser("user", "org", 1);
  root = createQueryRoot(host, queryClient);
});

afterEach(async () => {
  endDissolveAiOrg("user", team.id);
  await act(async () => root.unmount());
  queryClient.clear();
  host.remove();
  setQueryUser(null);
  document.body.removeAttribute("data-navigation-reset");
  vi.unstubAllGlobals();
});

it("keeps the dissolve receipt visible, drops ?team= and still locks a real later 403", async () => {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/w/org/ai-orgs?team=evo-1"]}>
        <WorkspaceContextProvider uid="user">
          <Probe />
        </WorkspaceContextProvider>
      </MemoryRouter>,
    ),
  );
  const dialog = () => document.querySelector('[role="alertdialog"],[role="dialog"]');
  await until(() => expect(dialog()?.textContent).toContain("涉及活跃 Bot 2 个"));
  const input = dialog()?.querySelector<HTMLInputElement>("#archive-team-name");
  await act(async () => {
    if (!input) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, team.name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () =>
    Array.from(dialog()?.querySelectorAll("button") ?? [])
      .find((button) => button.textContent === "确认解散组织")
      ?.click(),
  );
  await until(() => expect(dialog()?.textContent).toContain("解散完成"));
  expect(host.textContent).not.toContain("访问权限已变化");
  expect(navigationAccess().blocked).toBeNull();
  expect(dialog()?.textContent).toContain("已归档 Bot 1 个");
  expect(dialog()?.textContent).toContain("已解绑 Bot 0 个");
  expect(dialog()?.textContent).toContain("已停用工作流 3 个");
  expect(dialog()?.textContent).toContain("已关闭任务 4 个");
  expect(host.querySelector("output")?.dataset.search ?? "").not.toContain("team=");

  endDissolveAiOrg("user", team.id);
  await act(async () => {
    queryClient.setQueryData(["torchling", "directory", "user"], {
      ...homeDirectory,
      bots: [],
      spaces: [],
    });
  });
  await until(() => expect(navigationAccess().blocked).toBe(403));
  expect(host.textContent).toContain("访问权限已变化");
});

it("does not treat an unsolicited organization disappearance as a dissolve hold", async () => {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/w/org/ai-orgs?team=evo-1"]}>
        <WorkspaceContextProvider uid="user">
          <p>组织页</p>
        </WorkspaceContextProvider>
      </MemoryRouter>,
    ),
  );
  await until(() =>
    expect(queryClient.getQueryData(["torchling", "directory", "user"])).toBeTruthy(),
  );
  await act(async () => {
    queryClient.setQueryData(["torchling", "directory", "user"], {
      ...homeDirectory,
      bots: [{ id: "main", name: "主助手", isMain: true }],
      spaces: [{ kind: "private", id: "home", name: "私人" }],
    });
  });
  await until(() => expect(navigationAccess().blocked).toBe(403));
});

it("beginDissolveAiOrg exempts only the dissolving space and bots", async () => {
  beginDissolveAiOrg("user", team.id, team.space, ["leader-1"]);
  expect(navigationAccess().blocked).toBeNull();
  endDissolveAiOrg("user", team.id);
});
