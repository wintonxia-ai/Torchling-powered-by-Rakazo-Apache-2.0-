// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import type * as Ui from "@rakazo/ui-web";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import { CompanyWorkspacesPage } from "../pages/auth/CompanyWorkspacesPage";
import { ProjectAdmin } from "../pages/torchling/ProjectAdmin";

vi.mock("../components/account/ConfirmIdentityDialog", () => ({
  useIdentityConfirmation: () => ({ identityDialog: null }),
}));
vi.mock("@rakazo/ui-web", async (original) => ({
  ...(await original<typeof Ui>()),
  OptionSelect: (props: {
    options: { value: string; label: string }[];
    onValueChange: (id: string) => void;
  }) => (
    <div>
      {props.options.map((item) => (
        <button type="button" key={item.value} onClick={() => props.onValueChange(item.value)}>
          {item.label}
        </button>
      ))}
    </div>
  ),
}));

const request = vi.fn<typeof fetch>();
let root: ReturnType<typeof createQueryRoot>;
let host: HTMLDivElement;
const person = { id: "person", name: "成员甲" };
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  request.mockReset();
  vi.stubGlobal("fetch", request);
  host = document.createElement("div");
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  vi.unstubAllGlobals();
});
async function click(label: string) {
  const button = await vi.waitUntil(async () => {
    await act(flush);
    return [...host.querySelectorAll("button")].find((b) => b.textContent === label && !b.disabled);
  });
  await act(async () => button.click());
}

it("does not announce a grant when the project roster contradicts the response", async () => {
  request.mockImplementation(async (url) => {
    if (String(url).endsWith("/projects"))
      return Response.json({ projects: [{ id: "p", name: "项目甲" }] });
    if (String(url).endsWith("/grant")) return Response.json({ changed: true });
    return Response.json({ admins: [] });
  });
  await act(async () =>
    root.render(
      <MemoryRouter>
        <ProjectAdmin people={[person]} uid="manager" />
      </MemoryRouter>,
    ),
  );
  await click("项目甲");
  await click(person.name);
  await click("授予项目负责人");
  expect(host.querySelector('table[aria-label="项目负责人授权范围"] tbody')?.textContent).toContain(
    "仅限本项目",
  );
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("授权结果尚未确认");
  });
  expect(host.textContent).not.toContain("已授予");
});

it("separates pending and processed applications and keeps appointment read failures visible", async () => {
  const project = {
    id: "pending",
    kind: "project",
    audience: ["hidden"],
    snapshot: { name: "研发项目" },
    state: "pending",
    reason: "协作",
    applicant: person.id,
    created_at: "2026-01-01",
  };
  const bot = {
    ...project,
    id: "done",
    kind: "bot",
    state: "approved",
    snapshot: { name: "测试岗位", brief: "处理样本" },
    decided_at: "2026-01-02",
  };
  request.mockImplementation(async (url) => {
    if (String(url).endsWith("/workspaces"))
      return Response.json({
        uid: "manager",
        admin: true,
        people: [person],
        bots: [],
        posts: [],
        spaces: [{ id: "team", kind: "shared" }],
        requests: [project, bot],
      });
    if (String(url).includes("queue=processed"))
      return Response.json({
        subjects: [],
        positions: [],
        next: null,
        requests: [
          {
            id: "11224466-7733-4afa-8855-112244668800",
            digest: "digest",
            bot: "助手",
            operation: "appoint",
            state: "applied",
            justification: "核对岗位",
            position: "校对员",
            revision: 1,
            validUntil: "1800000000",
          },
        ],
      });
    return new Response(null, { status: 500 });
  });
  await act(async () =>
    root.render(
      <MemoryRouter>
        <CompanyWorkspacesPage embedded section="approvals" />
      </MemoryRouter>,
    ),
  );
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("暂时无法读取岗位申请");
  });
  expect(host.querySelector("tbody")?.textContent).toContain("研发项目");
  expect(host.textContent).not.toContain("hidden");
  await click("已处理");
  expect(host.textContent).not.toContain("研发项目");
  expect(host.textContent).toContain("测试岗位");
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.querySelector('table[aria-label="公共岗位任命"]')?.textContent).toContain(
      "校对员 V1",
    );
  });
  expect(host.textContent).not.toContain("批准并生效");
  await click("项目空间");
  expect(host.textContent).not.toContain("测试岗位");
  expect(host.textContent).toContain("暂无已处理申请");
});
