// @vitest-environment jsdom

import { flush } from "@rakazo/core/test-async";
import { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { AdminOrgStructurePage } from "./AdminOrgStructurePage";
import { OrgNavigation } from "./Navigation";
import { NodeActionDialog } from "./NodeActionDialog";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

const request = vi.fn<typeof fetch>();
const structure = {
  mode: "design",
  revision: 3,
  tabs: ["企业组织", "AI组织", "AI岗位"],
  nodes: [
    { id: "org-1", parentId: null, kind: "enterprise", name: "组织甲", composition: null },
    { id: "dept/1", parentId: "org-1", kind: "department", name: "研发部", composition: "mixed" },
    { id: "human/u1", parentId: "dept/1", kind: "human", name: "成员乙", composition: null },
    {
      id: "team/11111111-1111-4111-a111-111111111111",
      parentId: "human/u1",
      kind: "aiOrg",
      name: "设计组",
      composition: null,
    },
    {
      id: "bot/b1",
      parentId: "team/11111111-1111-4111-a111-111111111111",
      kind: "bot",
      name: "成员甲",
      composition: null,
    },
  ],
  teams: [
    {
      teamId: "11111111-1111-4111-a111-111111111111",
      name: "设计组",
      spaceId: "test",
      leaderId: "b1",
      revision: 3,
      grantRevision: 2,
      candidates: [{ botId: "b2", name: "成员乙" }],
    },
  ],
};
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

async function show(
  grant?: () => void,
  design: unknown = structure,
  tab: "enterprise" | "ai-orgs" = "enterprise",
) {
  request.mockResolvedValueOnce(Response.json(design));
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <OrgNavigation.Provider
          value={{
            tab,
            team:
              tab === "ai-orgs" && design === structure ? structure.teams[0]?.teamId : undefined,
          }}
        >
          <AdminOrgStructurePage uid="member" onOpenProjectAdminGrant={grant ?? (() => {})} />
        </OrgNavigation.Provider>
      </QueryUserProvider>,
    ),
  );
  await act(async () => {
    await flush();
  });
}

function button(name: string) {
  const found = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
    b.textContent?.includes(name),
  );
  if (!found) throw new Error(`Missing ${name}: ${host.textContent}`);
  return found;
}

function dialogScope() {
  return (
    document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]') ?? document.body
  );
}

function dialogButton(name: string) {
  const scope = dialogScope();
  const found = Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
    b.textContent?.includes(name),
  );
  if (!found) throw new Error(`Missing dialog ${name}: ${scope.textContent}`);
  return found;
}

async function click(name: string) {
  await act(async () => button(name).click());
  await act(async () => {
    await flush();
  });
}

async function clickInDialog(name: string) {
  await act(async () => dialogButton(name).click());
  await act(async () => {
    await flush();
  });
}

async function chooseOption(label: string, optionText: string) {
  const trigger = document.querySelector<HTMLElement>(`[role="combobox"][aria-label="${label}"]`);
  if (!trigger) throw new Error(`Missing combobox ${label}: ${document.body.textContent}`);
  await act(async () => trigger.click());
  const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
    (item) => item.textContent?.includes(optionText),
  );
  if (!option) throw new Error(`Missing option ${optionText}`);
  await act(async () => option.click());
  await act(async () => {
    await flush();
  });
}

async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("exposes department add/member/adjust/delete actions on the design page and disables adjust/delete at the root", async () => {
  await show();
  expect(request.mock.calls[0]?.[0]).toBe("/api/v1/torchling/org/design");
  expect(host.textContent).not.toContain("负责人换任");
  expect(button("添加 Bot").disabled).toBe(false);
  expect(button("授权项目管理员").disabled).toBe(false);
  expect(button("添加部门").disabled).toBe(false);
  expect(button("调配成员").disabled).toBe(false);
  expect(button("调整部门").disabled).toBe(true);
  expect(button("删除部门").disabled).toBe(true);
  expect(host.textContent).toContain("研发部");
  await click("研发部");
  expect(button("调整部门").disabled).toBe(false);
  expect(button("删除部门").disabled).toBe(false);
});

it("creates a sub-department from the selected department and refreshes the tree", async () => {
  await show();
  const updated = {
    ...structure,
    revision: 4,
    nodes: [
      ...structure.nodes,
      {
        id: "dept/2",
        parentId: "dept/1",
        kind: "department",
        name: "平台组",
        composition: "ai",
      },
    ],
  };
  await click("研发部");
  await click("添加部门");
  const name = document.querySelector<HTMLInputElement>('input[aria-label="名称"]');
  if (!name) throw new Error("missing name input");
  await typeInto(name, "平台组");
  await chooseOption("构成", "AI 组织");
  request.mockResolvedValueOnce(Response.json({ nodeId: "dept/2", revision: 4, replayed: false }));
  request.mockResolvedValueOnce(Response.json(updated));
  await clickInDialog("添加部门");
  const addCall = request.mock.calls.find(([url]) => String(url).endsWith("/node-add"));
  expect(addCall?.[0]).toBe("/api/v1/torchling/org/node-add");
  expect(JSON.parse(String(addCall?.[1]?.body))).toMatchObject({
    parentId: "dept/1",
    name: "平台组",
    composition: "ai",
  });
  expect(typeof JSON.parse(String(addCall?.[1]?.body)).requestId).toBe("string");
  expect(request.mock.calls.filter(([url]) => String(url).endsWith("/design")).length).toBe(2);
  expect(host.textContent).toContain("平台组");
  expect(button("调整部门").disabled).toBe(false);
});

it("adjusts a department name/composition/parent with its expected revision", async () => {
  await show();
  request.mockResolvedValueOnce(Response.json({ nodeId: "dept/1", revision: 4, replayed: false }));
  request.mockResolvedValueOnce(Response.json(structure));
  await click("研发部");
  await click("调整部门");
  const name = document.querySelector<HTMLInputElement>('input[aria-label="名称"]');
  if (!name) throw new Error("missing name input");
  await typeInto(name, "研发中心");
  await chooseOption("构成", "部门（仅同事）");
  await clickInDialog("调整部门");
  const adjustCall = request.mock.calls.find(([url]) => String(url).endsWith("/node-adjust"));
  expect(adjustCall?.[0]).toBe("/api/v1/torchling/org/node-adjust");
  expect(JSON.parse(String(adjustCall?.[1]?.body))).toMatchObject({
    nodeId: "dept/1",
    name: "研发中心",
    parentId: "org-1",
    composition: "human",
    expectedRevision: 3,
  });
});

it("surfaces NODE_NOT_EMPTY when deleting a department that still has members or children", async () => {
  await show();
  await click("研发部");
  await click("删除部门");
  expect(dialogScope().textContent).toContain("请先迁移");
  request.mockResolvedValueOnce(
    Response.json(
      { code: "NODE_NOT_EMPTY", error: "部门下仍有成员，请先迁移后再删除" },
      { status: 409 },
    ),
  );
  await clickInDialog("删除部门");
  const alert = dialogScope().querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("部门下仍有成员");
  expect(dialogScope().textContent).toContain("删除「研发部」");
});

it("moves an existing organization member into a department instead of inventing a name", async () => {
  const saved = vi.fn();
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <NodeActionDialog
          mode="add-member"
          structure={{
            orgId: "org-1",
            orgName: "组织甲",
            revision: 3,
            nodes: [
              {
                id: "dept/1",
                name: "研发部",
                kind: "dept",
                composition: "mixed",
                parentId: "org-1",
              },
            ],
            members: [
              {
                id: "human/u1",
                name: "成员甲",
                kind: "human",
                role: "",
                deptId: null,
              },
            ],
            aiOrgs: [],
            roles: [],
          }}
          selection={{ id: "org-1", title: "组织甲" }}
          onClose={() => {}}
          onSaved={saved}
        />
      </QueryUserProvider>,
    ),
  );
  await chooseOption("成员", "成员甲（同事）");
  await chooseOption("目标部门", "研发部");
  const role = document.querySelector<HTMLInputElement>('input[aria-label="业务岗位"]');
  if (role) await typeInto(role, "前端工程师");
  request.mockResolvedValueOnce(
    Response.json({ nodeId: "human/u1", revision: 4, replayed: false }),
  );
  await clickInDialog("调配成员");
  const [path, init] = request.mock.calls[0]!;
  expect(path).toBe("/api/v1/torchling/org/node-add");
  const body = JSON.parse(String(init?.body));
  expect(body).toMatchObject({
    parentId: "dept/1",
    memberKind: "human",
    memberId: "u1",
    role: "前端工程师",
  });
  expect(body.name).toBeUndefined();
  expect(saved).toHaveBeenCalledWith({ nodeId: "human/u1", revision: 4, replayed: false });
});

it("opens the owner transfer wizard from the admin bar and can come back", async () => {
  await show(undefined, structure, "ai-orgs");
  await click("负责人换任");
  expect(host.textContent).toContain("当前负责人：成员甲");
  request.mockResolvedValueOnce(Response.json(structure));
  await click("返回组织设计");
  expect(button("负责人换任")).toBeTruthy();
});

it("hands the project admin grant to the shell's own page", async () => {
  const opened: number[] = [];
  await show(() => opened.push(1));
  await click("授权项目管理员");
  expect(opened).toEqual([1]);
});

it("keeps team membership and business title separate when a Bot is placed in a department", async () => {
  const design = {
    mode: "design",
    revision: 3,
    tabs: ["企业组织", "AI组织", "AI岗位"],
    nodes: [
      { id: "org-1", parentId: null, kind: "enterprise", name: "组织甲", composition: null },
      {
        id: "dept/1",
        parentId: "org-1",
        kind: "department",
        name: "研发部",
        composition: "mixed",
      },
      {
        id: "human/u1",
        parentId: "org-1",
        kind: "human",
        name: "负责人甲",
        composition: null,
        departmentId: "dept/1",
        businessTitle: "研发经理",
      },
      {
        id: "team/1",
        parentId: "org-1",
        kind: "aiOrg",
        name: "设计组",
        composition: null,
      },
      {
        id: "bot/b1",
        parentId: "team/1",
        kind: "bot",
        name: "成员甲",
        composition: null,
        departmentId: "dept/1",
        businessTitle: "值班 Bot",
      },
    ],
    teams: [],
  };
  await show(undefined, design);
  await click("研发部");
  expect(host.textContent).toContain("负责人甲");
  expect(host.textContent).not.toContain("成员甲");
  expect(host.textContent).toContain("业务岗位：研发经理");
  expect(host.textContent).not.toContain("业务岗位：值班 Bot");
  await show(undefined, design, "ai-orgs");
  expect(host.textContent).toContain("设计组");
  expect(host.textContent).toContain("成员 1");
  expect(host.textContent).toContain("成员甲");
  expect(host.textContent).toContain("业务岗位：值班 Bot");
});

it("drops the design view when authorization is revoked", async () => {
  await show();
  request.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await vi.waitFor(async () => {
    await act(async () => {
      await flush();
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain("无法读取组织结构");
    expect(host.textContent).not.toContain("成员甲");
    expect(host.textContent).not.toContain("负责人换任");
  });
});
