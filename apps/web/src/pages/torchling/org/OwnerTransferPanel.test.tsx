import { OrgNavigation } from "./Navigation";
// @vitest-environment jsdom

import { flush } from "@rakazo/core/test-async";
import { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { AdminOrgStructurePage } from "./AdminOrgStructurePage";
import { setActiveSpaceId } from "./api";
import { OwnerTransferPanel } from "./OwnerTransferPanel";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

const request = vi.fn<typeof fetch>();
const teamId = "11111111-1111-4111-a111-111111111111";
const confirmationId = "22222222-2222-4222-a222-222222222222";
function prepared() {
  return Response.json({
    teamId,
    confirmationId,
    previousLeaderId: "m-1",
    nextLeaderId: "m-3",
    revision: 3,
    grantRevision: 2,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
}
function confirmed() {
  return Response.json({
    teamId,
    leaderId: "m-3",
    revision: 4,
    grantRevision: 3,
    effectiveAt: new Date().toISOString(),
  });
}
const candidates = [
  { id: "m-1", name: "成员甲", kind: "bot" as const, role: "岗位甲", deptId: null },
  { id: "m-3", name: "成员乙", kind: "bot" as const, role: "岗位丙", deptId: null },
];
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
  setActiveSpaceId(null);
  host.remove();
  vi.unstubAllGlobals();
});

async function show() {
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <OwnerTransferPanel
          orgId={teamId}
          spaceId="team-space"
          grantRevision={2}
          teamName="组织甲"
          leaderId="m-1"
          revision={3}
          currentOwnerName="成员甲"
          candidates={candidates}
        />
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

async function click(name: string) {
  await act(async () => button(name).click());
  await act(async () => {
    await flush();
  });
}

async function choose(label: string) {
  const trigger = host.querySelector<HTMLElement>('[role="combobox"]');
  if (!trigger) throw new Error(`Missing combobox: ${host.textContent}`);
  await act(async () => trigger.click());
  const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
    (item) => item.textContent?.includes(label),
  );
  if (!option) throw new Error(`Missing option ${label}`);
  await act(async () => option.click());
  await act(async () => {
    await flush();
  });
}

it("confirms a transfer, refreshes org design and probes old and new leader entries", async () => {
  setActiveSpaceId("shell-space");
  const design = {
    mode: "design",
    revision: 3,
    tabs: ["企业组织", "AI组织", "AI岗位"],
    nodes: [
      { id: "root", parentId: null, kind: "enterprise", name: "测试组织", composition: null },
      { id: `team/${teamId}`, parentId: "root", kind: "aiOrg", name: "组织甲", composition: null },
    ],
    teams: [
      {
        teamId,
        spaceId: "team-space",
        name: "组织甲",
        leaderId: "m-1",
        revision: 3,
        grantRevision: 2,
        candidates: [{ botId: "m-3", name: "成员乙" }],
      },
    ],
  };
  request.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith("/design")) return Response.json(design);
    if (url.endsWith("/transfer/prepare")) return prepared();
    if (url.endsWith("/transfer/confirm")) return confirmed();
    if (url.includes(`/teams/${teamId}/leader/3/2`))
      return Response.json({ code: "FORBIDDEN", error: "无权访问" }, { status: 403 });
    if (url.includes(`/teams/${teamId}/leader/4/3`))
      return Response.json({
        teamId,
        leaderId: "m-3",
        revision: 4,
        grantRevision: 3,
        messages: [{ role: "bot", text: "新任期内容", createdAt: new Date().toISOString() }],
      });
    throw new Error(`Unexpected request: ${url}`);
  });
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <OrgNavigation.Provider value={{ tab: "ai-orgs", team: teamId }}>
          <AdminOrgStructurePage uid="member" />
        </OrgNavigation.Provider>
      </QueryUserProvider>,
    ),
  );
  await act(async () => {
    await flush();
  });
  expect(new Headers(request.mock.calls[0]?.[1]?.headers).get("x-rakazo-space-id")).toBe(
    "shell-space",
  );
  await click("负责人换任");
  await choose("成员乙");
  await click("下一步确认");
  expect(host.textContent).toContain("确认后旧指令不可再作为有效授权");
  expect(host.textContent).toContain("旧确认与旧指令");
  await click("确认换任");
  await act(async () => {
    await vi.waitFor(() => {
      expect(host.textContent).toContain("旧入口已撤权（403）");
      expect(host.textContent).toContain("新负责人入口已生效（前任私有记忆未继承）");
    });
  });
  const prepareCall = request.mock.calls.find(([url]) => String(url).endsWith("/transfer/prepare"));
  expect(prepareCall?.[0]).toBe("/api/v1/torchling/org/transfer/prepare");
  expect(prepareCall?.[1]?.method).toBe("POST");
  expect(JSON.parse(String(prepareCall?.[1]?.body))).toEqual({
    teamId,
    nextLeaderId: "m-3",
    expectedRevision: 3,
    expectedGrantRevision: 2,
  });
  const confirmCall = request.mock.calls.find(([url]) => String(url).endsWith("/transfer/confirm"));
  expect(confirmCall?.[0]).toBe("/api/v1/torchling/org/transfer/confirm");
  expect(confirmCall?.[1]?.method).toBe("POST");
  expect(JSON.parse(String(confirmCall?.[1]?.body))).toEqual({ confirmationId, confirm: true });
  const oldEntryCall = request.mock.calls.find(([url]) =>
    String(url).includes(`/teams/${teamId}/leader/3/2`),
  );
  const newEntryCall = request.mock.calls.find(([url]) =>
    String(url).includes(`/teams/${teamId}/leader/4/3`),
  );
  expect(oldEntryCall?.[0]).toBe(`/api/v1/torchling/org/teams/${teamId}/leader/3/2`);
  expect(newEntryCall?.[0]).toBe(`/api/v1/torchling/org/teams/${teamId}/leader/4/3`);
  expect(host.textContent).toContain("换任已生效");
  expect(host.textContent).toContain("无法读取历史消息");
  expect(host.textContent).toContain("负责人身份已撤权");
  expect(host.textContent).toContain("新任期内容");
  expect(host.querySelector('a[href="/app/m-3?spaceId=team-space"]')?.textContent).toContain(
    "进入新负责人会话",
  );
  expect(
    request.mock.calls.filter(([url]) => String(url).endsWith("/design")).length,
  ).toBeGreaterThanOrEqual(2);
  for (const [url, init] of request.mock.calls) {
    const target = String(url);
    if (target.includes("/transfer/") || target.includes("/teams/"))
      expect(new Headers(init?.headers).get("x-rakazo-space-id")).toBe("team-space");
  }
});

it("previews the effects before the transfer happens", async () => {
  await show();
  await choose("成员乙");
  request.mockResolvedValueOnce(prepared());
  await click("下一步确认");
  expect(host.textContent).toContain("生效预览");
  expect(host.textContent).toContain("失效");
  expect(host.textContent).toContain("保留");
  expect(host.textContent).toContain("不继承");
  expect(host.textContent).toContain("仍待最高管理员批准");
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0]?.[0]).toBe("/api/v1/torchling/org/transfer/prepare");
});

it("stays on the choose step until a new owner is picked", async () => {
  await show();
  const next = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
    b.textContent?.includes("下一步确认"),
  );
  expect(next?.disabled).toBe(true);
});

it("discards a consumed confirmation and requires a new preview", async () => {
  await show();
  await choose("成员乙");
  request.mockResolvedValueOnce(prepared());
  await click("下一步确认");
  request.mockResolvedValueOnce(
    Response.json({ code: "CONFLICT", error: "失效" }, { status: 409 }),
  );
  await click("确认换任");
  expect(request).toHaveBeenCalledTimes(2);
  expect(host.textContent).not.toContain("换任已生效");
  expect(button("下一步确认").disabled).toBe(true);
});

it("keeps the confirmation screen and offers a re-read when the confirm outcome is unknown", async () => {
  const onRefresh = vi.fn();
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <OwnerTransferPanel
          orgId={teamId}
          spaceId="team-space"
          grantRevision={2}
          teamName="组织甲"
          leaderId="m-1"
          revision={3}
          currentOwnerName="成员甲"
          candidates={candidates}
          onRefresh={onRefresh}
        />
      </QueryUserProvider>,
    ),
  );
  await act(async () => {
    await flush();
  });
  await choose("成员乙");
  request.mockResolvedValueOnce(prepared());
  await click("下一步确认");
  request.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await click("确认换任");
  expect(host.textContent).toContain("换任结果尚未确认");
  expect(host.textContent).toContain("请先重新读取核实是否已生效");
  expect(host.textContent).toContain("生效预览");
  expect(host.textContent).not.toContain("换任已生效");
  await click("请先重新读取核实是否已生效");
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain("将发生");
});

it.each([200, 503])(
  "does not claim denial or expose old messages for an old entry returning %s",
  async (status) => {
    request.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/transfer/prepare")) return prepared();
      if (url.endsWith("/transfer/confirm")) return confirmed();
      if (url.includes(`/teams/${teamId}/leader/3/2`))
        return status === 200
          ? Response.json({
              teamId,
              leaderId: "m-1",
              revision: 3,
              grantRevision: 2,
              messages: [{ role: "bot", text: "旧消息正文", createdAt: new Date().toISOString() }],
            })
          : Response.json({ code: "CLOSED", error: "服务暂不可用" }, { status: 503 });
      if (url.includes(`/teams/${teamId}/leader/4/3`))
        return Response.json({
          teamId,
          leaderId: "m-3",
          revision: 4,
          grantRevision: 3,
          messages: [],
        });
      throw new Error(`Unexpected request: ${url}`);
    });
    await show();
    await choose("成员乙");
    await click("下一步确认");
    await click("确认换任");
    await act(async () => {
      await vi.waitFor(() => {
        expect(host.textContent).toContain("新负责人入口已生效（前任私有记忆未继承）");
      });
    });
    expect(host.textContent).toContain(status === 200 ? "旧入口仍可读取" : "未能核实旧入口");
    expect(host.textContent).not.toMatch(/负责人身份已撤权|旧消息正文/);
    expect(host.textContent).toContain("新任期暂无消息");
  },
);
