// @vitest-environment jsdom
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { CompanyWorkspacesPage } from "./CompanyWorkspacesPage";
import type { OverviewSpace } from "./WorkspaceOverview";
import { WorkspaceDisks, WorkspaceOverview } from "./WorkspaceOverview";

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
function space(id: string, kind: OverviewSpace["kind"], name: string): OverviewSpace {
  return { id, kind, name, humans: [], bots: [] };
}
const me = space("me", "private", "甲");
me.humans.push({
  id: "u",
  name: "甲",
  identity: "项目负责人",
  department: "设计部",
  title: "设计师",
  permission: "项目管理",
});
me.bots.push({
  id: "b",
  name: "甲",
  category: "独立 Bot",
  duties: "协助归档",
  status: "待命",
  eligible: true,
});
it("keeps every project together, removes only the AI prefix and distinguishes namesakes without navigation", async () => {
  const rows = [
    space("ai", "ai-organization", "我的 我的研发"),
    space("p1", "project", "我的项目"),
    me,
    space("p2", "project", "交付"),
    space("org", "shared", "研发"),
  ];
  await act(async () =>
    root.render(<WorkspaceOverview spaces={rows} actions={() => null} retry={() => {}} />),
  );
  expect(Array.from(host.querySelectorAll("h3"), (n) => n.textContent)).toEqual([
    "研发的工作空间",
    "我的项目的工作空间",
    "交付的工作空间",
    "甲的私人空间",
    "我的研发的工作空间",
  ]);
  const [person, bot] = Array.from(host.querySelectorAll<HTMLButtonElement>("[data-member]"));
  if (!person || !bot) throw Error("Expected both member chips");
  expect(person.getAttribute("aria-label")).toBe("甲（同事）");
  expect(bot.getAttribute("aria-label")).toBe("甲（Bot）");
  expect(person.querySelector(".rounded-full")).toBeTruthy();
  expect(bot.querySelector(".rounded-lg svg")).toBeTruthy();
  for (const row of [person, bot]) expect(row.outerHTML).not.toMatch(/sky-|violet-/);
  expect(host.querySelector("a")).toBeNull();
  const tip = () => document.querySelector('[role="tooltip"]')?.textContent;
  await act(async () => {
    person.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    person.click();
  });
  for (const field of ["甲", "设计部", "设计师", "项目管理", "项目负责人"])
    expect(tip()).toContain(field);
  await act(async () => {
    person.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    bot.focus();
  });
  for (const field of ["甲", "独立 Bot", "协助归档", "待命"]) expect(tip()).toContain(field);
  await act(async () => bot.blur());
  expect(tip()).toBeUndefined();
});
async function renderForm(uid: string, eligible: boolean) {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ uid: "u", spaces: [], posts: [], bots: [], people: [], requests: [] }),
    )
    .mockResolvedValueOnce(
      Response.json({ uid, spaces: [{ ...me, bots: me.bots.map((b) => ({ ...b, eligible })) }] }),
    );
  vi.stubGlobal("fetch", request);
  await act(async () =>
    root.render(
      <MemoryRouter>
        <CompanyWorkspacesPage section="bot" embedded />
      </MemoryRouter>,
    ),
  );
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    "/api/v1/torchling/workspaces",
    "/api/v1/torchling/file-spaces/overview",
  ]);
}
it("shows only the picker until an eligible Bot is selected", async () => {
  await renderForm("u", true);
  expect(host.querySelector("#ws-bot")).toBeTruthy();
  expect(
    host.querySelector("#post-name, #bot-reason, #post-intro, #post-brief, #audience-kind"),
  ).toBeNull();
  expect(host.textContent).not.toMatch(/模板|暂无可申请|提交岗位申请/);
});
it("excludes unavailable bots from the candidate list", async () => {
  await renderForm("u", false);
  expect(host.textContent).toContain("暂无可申请的独立 Bot");
  expect(host.querySelector("input,textarea,#ws-bot,#audience-kind")).toBeNull();
  expect(host.textContent).not.toContain("提交岗位申请");
  expect(host.querySelector('a[href="/w/org/ai-orgs"]')?.textContent).toContain("新建独立 Bot");
  expect(
    host.querySelector('a[href="/w/org/appointments?scope=public&from=recommend"]')?.textContent,
  ).toContain("查看已有公共 AI 岗位申请");
});
it("does not show the previous user's candidates", async () => {
  await renderForm("other", true);
  expect(host.querySelector("#ws-bot")).toBeNull();
  expect(host.textContent).toContain("空间成员清单不完整");
});

it("links each title and action only to authorized disks, keeping controls outside links", async () => {
  const rows = [
    space("shared-id", "shared", "企业"),
    me,
    space("p", "project", "项目"),
    space("ai", "ai-organization", "团队"),
  ];
  const disks = [
    ["company", null],
    ["private", "me"],
    ["project", "p"],
    ["ai-org", "ai"],
    ["private", "shared-id"],
  ].map(([kind, native], i) => ({
    kind,
    native,
    id: "disk-" + i,
    name: "资料" + i,
    authority: false,
    permission: "access",
    owner_access: false,
    used: 0,
    quota: 0,
  })) as import("../../shell-v3/file-spaces/client").Space[];
  async function draw(list: typeof disks, createCompany = false) {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <WorkspaceDisks.Provider
            value={{ catalog: { uid: "u", org: "o", spaces: list, createCompany } }}
          >
            <WorkspaceOverview
              spaces={rows}
              actions={() => <button type="button">管理</button>}
              retry={vi.fn()}
            />
          </WorkspaceDisks.Provider>
        </MemoryRouter>,
      ),
    );
  }
  await draw(disks);
  for (const [index, row] of rows.entries()) {
    const card = host.querySelector('[data-workspace="' + row.id + '"]')!;
    const links = [...card.querySelectorAll("a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual(
      Array(2).fill("/w/space/" + disks[index]!.kind + "?disk=disk-" + index),
    );
    expect(links[1]?.textContent).toBe("打开微盘");
    expect(card.querySelector("a button")).toBeNull();
    links[0]!.focus();
    expect(document.activeElement).toBe(links[0]);
  }
  const shared = host.querySelector('[data-workspace="shared-id"]')!;
  await draw([...disks, { ...disks[0]!, id: "extra" }]);
  await act(async () => shared.querySelector<HTMLButtonElement>("h3 button")!.click());
  expect(shared.querySelector('[aria-expanded="true"]')).toBeTruthy();
  expect([...shared.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([
    "/w/space/company?disk=disk-0",
    "/w/space/company?disk=extra",
  ]);
  await draw(disks.slice(1));
  expect(shared.querySelector("a")).toBeNull();
  expect(shared.textContent).toContain("联系管理员");
  await draw([], true);
  expect(shared.querySelector("a")?.getAttribute("href")).toBe("/w/space/company");
});
