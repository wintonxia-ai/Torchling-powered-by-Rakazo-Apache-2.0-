// @vitest-environment jsdom
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { CompanyWorkspacesPage } from "./CompanyWorkspacesPage";

vi.mock("../../components/account/ConfirmIdentityDialog", () => ({
  useIdentityConfirmation: () => ({
    identityDialog: null,
    withIdentityConfirmation: (fn: () => unknown) => fn(),
  }),
}));
const request = vi.fn<typeof fetch>();
let root: ReturnType<typeof createQueryRoot>;
let host: HTMLDivElement;
const id = (i: number) => `11224466-7733-4afa-8855-11224466880${i}`;
const now = 1800000000;
function row(i: number, state: string, seconds = 30) {
  return {
    id: id(i),
    state,
    bot: `岗位${i}`,
    validUntil: String(now + seconds),
    digest: "test",
    operation: "appoint",
    position: "岗位",
    revision: 1,
    justification: "协作",
  };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now * 1000);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request.mockReset());
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function show(items: ReturnType<typeof row>[], project = false, next: string | null = null) {
  request
    .mockResolvedValueOnce(
      Response.json({
        uid: "admin",
        admin: true,
        people: [],
        bots: [],
        posts: [],
        spaces: [{ id: "space", kind: "shared" }],
        requests: project
          ? [
              {
                id: "ordinary",
                kind: "project",
                state: "pending",
                snapshot: { name: "项目" },
                audience: [],
                created_at: "2026-01-01",
              },
            ]
          : [],
      }),
    )
    .mockResolvedValueOnce(Response.json({ subjects: [], positions: [], requests: items, next }));
  await act(async () =>
    root.render(
      <MemoryRouter>
        <CompanyWorkspacesPage embedded section="approvals" />
      </MemoryRouter>,
    ),
  );
}
const summary = () => host.querySelector('[aria-label="审批汇总"]')?.textContent;
const approve = () =>
  [...host.querySelectorAll("button")].filter((b) => b.textContent === "批准并生效");

it("counts only open, unexpired rows and blocks explicit, server and clock expiry", async () => {
  const flagged = { ...row(4, "reviewed"), expired: true };
  await show([row(1, "requested"), row(2, "expired"), row(3, "reviewed", 0), flagged]);
  expect(summary()).toContain("待审批 1");
  expect(summary()).toContain("普通申请 0");
  expect(summary()).toContain("有效任命 1");
  expect(summary()).toContain("已过期 3");
  expect(host.textContent).not.toContain("暂无待审批申请");
  expect(approve().map((b) => b.disabled)).toEqual([false, true, true, true]);
  expect(
    [...host.querySelectorAll('table[aria-label="公共岗位任命"] tbody tr')].filter((r) =>
      r.textContent?.includes("已过期"),
    ),
  ).toHaveLength(3);
  const expiredRows = [...host.querySelectorAll("tbody tr")].filter((r) =>
    r.textContent?.includes("已过期 只读"),
  );
  expect(expiredRows).toHaveLength(3);
  for (const row of expiredRows) expect(row.querySelector("button:not(:disabled)")).toBeNull();
  for (const b of approve().slice(1)) b.click();
  expect(request).toHaveBeenCalledTimes(2);
});
it("rechecks at click and expires without a reload while ordinary requests remain", async () => {
  await show([row(1, "reviewed", 2)], true);
  expect(summary()).toContain("待审批 2");
  vi.setSystemTime((now + 2) * 1000);
  await act(async () => approve()[0]!.click());
  expect(request).toHaveBeenCalledTimes(2);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(summary()).toContain("待审批 1");
  expect(approve()[0]?.disabled).toBe(true);
});
it("labels partial results, then updates from the next page and excludes closed rows", async () => {
  await show([row(1, "requested"), row(2, "expired")], false, id(2));
  expect(summary()).toContain("已加载待审批 1");
  request.mockResolvedValueOnce(
    Response.json({
      subjects: [],
      positions: [],
      requests: [row(3, "approved"), row(4, "withdrawn")],
      next: null,
    }),
  );
  await act(async () =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === "更多申请")!.click(),
  );
  expect(summary()).toContain("待审批 2");
  expect(summary()).not.toContain("已加载");
  expect(approve().map((b) => b.disabled)).toEqual([false, true, false, true]);
});
it.each([false, true, undefined])(
  "gates both public post decisions on the designated approver flag %s",
  async (canDecideBot) => {
    const post = {
      id: "target",
      kind: "bot",
      state: "pending",
      snapshot: { name: "合成公开岗位" },
      applicant: "applicant",
      audience: ["admin"],
      created_at: "2026-01-01",
    };
    request.mockResolvedValueOnce(
      Response.json({
        uid: "admin",
        admin: true,
        canDecideBot,
        people: [],
        bots: [],
        posts: [],
        spaces: [],
        requests: [post, { ...post, id: "self", applicant: "admin" }],
      }),
    );
    await act(async () =>
      root.render(
        <MemoryRouter>
          <CompanyWorkspacesPage embedded section="approvals" />
        </MemoryRouter>,
      ),
    );
    expect(host.textContent).toContain("合成公开岗位");
    const controls = Array.from(host.querySelectorAll("button"), (b) => b.textContent).filter(
      (t) => t === "批准" || t === "拒绝",
    );
    expect(controls).toEqual(canDecideBot ? ["批准", "拒绝"] : []);
    expect(host.textContent).toContain("撤回申请");
  },
);
