// @vitest-environment jsdom

import { flush } from "@rakazo/core/test-async";
import { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { OrgNavigation } from "./Navigation";
import { OrgStructurePage } from "./OrgStructurePage";
import { OrgWorkspace } from "./OrgWorkspace";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

const request = vi.fn<typeof fetch>();
const tree = {
  mode: "readonly",
  revision: 2,
  tabs: ["企业组织", "AI组织", "AI岗位"],
  nodes: [
    { id: "org-1", parentId: null, kind: "enterprise", name: "组织甲", composition: null },
    { id: "dept/1", parentId: "org-1", kind: "department", name: "研发部", composition: "mixed" },
    { id: "m-1", parentId: "dept/1", kind: "human", name: "成员甲", composition: null },
    { id: "team-1", parentId: "m-1", kind: "aiOrg", name: "AI 组织甲", composition: null },
    { id: "m-2", parentId: "team-1", kind: "bot", name: "Bot甲", composition: null },
    { id: "p-1", parentId: "m-2", kind: "position", name: "岗位乙", composition: null },
  ],
};
const structure = {
  mode: "readonly",
  revision: 2,
  teams: [],
  orgId: "org-1",
  orgName: "组织甲",
  nodes: [{ id: "dept-1", name: "部门甲", kind: "dept", composition: "mixed", parentId: "org-1" }],
  members: [
    { id: "m-1", name: "成员甲", kind: "human", role: "岗位甲", deptId: "dept-1" },
    { id: "m-2", name: "Bot甲", kind: "bot", role: "岗位乙", main: true, deptId: "dept-1" },
  ],
  aiOrgs: [
    {
      id: "ai-org-1",
      name: "AI 组织甲",
      members: [{ id: "m-4", name: "Bot乙", kind: "bot", role: "岗位丙", deptId: null }],
    },
  ],
  roles: [
    {
      id: "role-1",
      title: "岗位甲",
      duty: "职责甲",
      requirement: "要求甲",
      orgLabel: "组织甲",
      holder: { id: "m-4", name: "Bot乙", kind: "bot", roleLabel: "岗位丙" },
    },
  ],
} satisfies React.ComponentProps<typeof OrgWorkspace>["structure"];
let root: ReturnType<typeof createQueryRoot>;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request.mockReset().mockRejectedValue(new Error("Unexpected request")));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host, new QueryClient({ defaultOptions: { queries: { retry: false } } }));
});

afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});

async function show(legacy = false, tab: "enterprise" | "ai-orgs" | "roles" = "enterprise") {
  if (!legacy) request.mockResolvedValueOnce(Response.json(tree));
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <OrgNavigation.Provider value={{ tab }}>
          {legacy ? <OrgWorkspace structure={structure} /> : <OrgStructurePage uid="member" />}
        </OrgNavigation.Provider>
      </QueryUserProvider>,
    ),
  );
  await act(async () => {
    await flush();
  });
}

function button(name: string) {
  return Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
    b.textContent?.includes(name),
  );
}

async function click(name: string) {
  const found = button(name);
  if (!found) throw new Error(`Missing ${name}: ${host.textContent}`);
  await act(async () => found.click());
  await act(async () => {
    await flush();
  });
}

it("renders just the requested organization pane without a second tab bar", async () => {
  await show();
  for (const tab of ["企业组织", "AI组织", "AI岗位"]) {
    expect(button(tab)).toBeUndefined();
  }
  expect(host.textContent).toContain("组织甲");
  expect(host.textContent).toContain("成员甲");
  expect(host.textContent).not.toContain("Bot甲");
  expect(host.textContent).not.toContain("岗位乙");
  expect(request.mock.calls[0]?.[0]).toBe("/api/v1/torchling/org/tree");
  await show(false, "ai-orgs");
  expect(host.textContent).toContain("AI 组织甲");
  expect(host.textContent).toContain("Bot甲");
  await show(false, "roles");
  expect(host.textContent).toContain("Bot甲");
});

it("renders no management entry or structural control for an ordinary member", async () => {
  await show();
  for (const managed of [
    "添加成员",
    "添加部门",
    "调整部门",
    "删除",
    "负责人换任",
    "授权项目管理员",
    "组织结构管理",
  ]) {
    expect(button(managed)).toBeUndefined();
  }
});

it("opens the role tab with the duty and holder of the selected role", async () => {
  await show(true, "roles");
  expect(host.textContent).toContain("职责甲");
  expect(host.textContent).toContain("要求甲");
  expect(host.textContent).toContain("当前任职");
  expect(host.textContent).toContain("Bot乙");
});

it("updates the pane header when a department is selected in the tree", async () => {
  await show(true);
  await click("部门甲");
  expect(host.textContent).toContain("混合部门");
});

it("reports the aux capability targets the shell can route to", async () => {
  const opened: string[] = [];
  request.mockResolvedValueOnce(Response.json(tree));
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <OrgStructurePage
          uid="member"
          onOpenAux={(target) => {
            opened.push(target);
          }}
        />
      </QueryUserProvider>,
    ),
  );
  await act(async () => {
    await flush();
  });
  await click("企业规范");
  await click("Bot 模板");
  await click("岗位模板");
  await click("AI 组织模板");
  expect(opened).toEqual(["norms", "bot-templates", "role-templates", "ai-org-templates"]);
});

it("derives the selected team and its tools from the current address, never an old local selection", async () => {
  const selectNode = vi.fn();
  const two = {
    ...structure,
    aiOrgs: ["A", "B"].map((id) => ({ id: `team/${id}`, name: `组织${id}`, members: [] })),
  };
  async function render(team: string) {
    await act(async () =>
      root.render(
        <OrgNavigation.Provider
          value={{ tab: "ai-orgs", team, selectNode, tools: (id) => <span>处理 {id}</span> }}
        >
          <OrgWorkspace structure={two} />
        </OrgNavigation.Provider>,
      ),
    );
  }
  await render("A");
  await click("组织B");
  expect(selectNode).toHaveBeenCalledWith("team/B");
  for (const id of ["B", "A", "B"]) {
    await render(id);
    expect(host.textContent).toContain(`处理 team/${id}`);
    expect(host.querySelector("button[aria-pressed=true]")?.textContent).toContain(`组织${id}`);
  }
  await render("lost");
  expect(host.textContent).toContain("重新选择");
  expect(host.textContent).not.toContain("处理 team/");
});
