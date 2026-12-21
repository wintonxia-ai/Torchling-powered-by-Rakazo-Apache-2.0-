// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";

import { TaskDetail } from "./TaskDetail";

const request = vi.fn<typeof fetch>();

it("keeps returned member evidence folded until inspected without submitting a delivery", async () => {
  const data = await okDetail().json();
  request
    .mockResolvedValueOnce(
      okDetail({
        work: {
          ...data.work,
          state: "open",
          currentDeliveryId: null,
          execState: "completed",
          delegations: {
            requiredTotal: 1,
            requiredReturned: 1,
            dispatchId: "dispatch",
            costStatus: "reconciling",
            totalCostMicros: null,
            items: [
              {
                attemptId: "attempt",
                dispatchId: "dispatch",
                required: true,
                memberBotName: "研发",
                runRole: "author",
                state: "returned",
                inputRefs: [],
                outputRefs: [],
                evidenceRefs: [],
                gaps: [],
                acceptedReceiptId: "accepted",
                resultReceiptId: "result",
              },
            ],
          },
        },
        deliveries: [],
        permissions: { canSubmit: true, canReview: false, canSetReviewer: true },
      }),
    )
    .mockResolvedValueOnce(Response.json({}, { status: 403 }));
  await render();
  expect(container.textContent).toContain("执行进度");
  expect(container.querySelector('[aria-label="执行与交付"]')?.textContent).toMatch(
    /交付验收\s*尚未提交/,
  );
  expect(container.textContent).toContain("费用待对账");
  const receipt = Array.from(container.querySelectorAll("details")).find((el) =>
    el.textContent?.includes("成员执行回执"),
  );
  expect(receipt?.open).toBe(false);
  expect(receipt?.querySelector("details")?.open).toBe(false);
  expect(receipt?.textContent).toContain("接收回执　已收录");
  expect(receipt?.textContent).toContain("交回回执　已收录");
  expect(receipt?.textContent).not.toMatch(/accepted|result|[a-f0-9]{64}/i);
});

function okDetail(overrides: Record<string, unknown> = {}) {
  return Response.json({
    me: { id: "u1", name: "夏总" },
    space: { id: "s1", name: "私人空间" },
    work: {
      id: "w1",
      title: "整理周风险清单",
      state: "pending_review",
      revision: 3,
      criteriaVersion: 1,
      currentDeliveryId: "d1",
      creator: { id: "u1", name: "夏总" },
      reviewer: { id: "u1", name: "夏总" },
      leadBot: { id: "b1", name: "Torchling 夏总" },
      createdAt: "2026-12-13T09:00:00Z",
      updatedAt: new Date().toISOString(),
      objective: "汇总本周进度风险",
      scope: "本周全部项目",
      deliverable: "风险清单文档",
      criteria: "风险项齐全",
      source: null,
      reviewerActive: true,
    },
    permissions: { canSubmit: false, canSetReviewer: true, canReview: true },
    deliveries: [
      {
        id: "d1",
        batchNo: 1,
        submitter: { id: "b1", name: "进化官" },
        submittedAt: "2026-12-13T10:00:00Z",
        submitterKind: "bot",
        delegatedBy: { id: "u1", name: "夏总" },
        summary: "初稿完成",
        version: "v1",
        evidence: "周风险清单 v1",
        criteriaVersion: 1,
        review: null,
      },
    ],
    events: [
      {
        revision: 1,
        action: "create",
        actorKind: "human",
        actor: { id: "u1", name: "夏总" },
        at: "2026-12-13T09:00:00Z",
        deliveryId: null,
        previousReviewer: null,
        reviewer: { id: "u1", name: "夏总" },
      },
    ],
    ...overrides,
  });
}

let container: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  request.mockReset();
  vi.stubGlobal("fetch", (url: RequestInfo | URL, init?: RequestInit) =>
    String(url).startsWith("/api/v1/torchling/documents/references?")
      ? Promise.resolve(Response.json({ references: [] }))
      : request(url, init),
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createQueryRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  container.remove();
  vi.unstubAllGlobals();
});

async function render(props: Partial<Parameters<typeof TaskDetail>[0]> = {}) {
  const onBack = vi.fn();
  const onChanged = vi.fn();
  await act(async () =>
    root.render(
      <QueryUserProvider value="u1">
        <TaskDetail workId="w1" onBack={onBack} onChanged={onChanged} {...props} />
      </QueryUserProvider>,
    ),
  );
  return { onBack, onChanged };
}

it("shows work order details after loading", async () => {
  request.mockResolvedValueOnce(okDetail());
  await render();
  expect(container.textContent).toContain("整理周风险清单");
  expect(container.textContent).toContain("汇总本周进度风险");
  expect(container.textContent).toContain("Torchling 夏总");
  expect(container.textContent).toContain("待验收");
});

it("allows the assigned reviewer to approve", async () => {
  const resultJson = {
    workId: "w1",
    revision: 4,
    state: "approved",
    action: "approve",
    deliveryId: "d1",
    replayed: false,
  };
  request
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(Response.json(resultJson))
    .mockResolvedValueOnce(
      okDetail({ work: { ...okDetailJson().work, state: "approved", revision: 4 } }),
    );
  const { onChanged } = await render();
  const buttons = Array.from(container.querySelectorAll("button"));
  const approve = buttons.find((b) => b.textContent === "验收通过")!;
  await act(async () => {
    approve.click();
  });
  expect(request).toHaveBeenCalledWith(
    "/api/torchling/work/w1/review",
    expect.objectContaining({ method: "POST", credentials: "include" }),
  );
  expect(onChanged).toHaveBeenCalled();
});

it("uses the current delivery version instead of the work revision and disables a blank return", async () => {
  request.mockResolvedValueOnce(okDetail());
  await render();
  const version = [...container.querySelectorAll("dt")].find((x) => x.textContent === "交付版本");
  expect(version?.nextElementSibling?.textContent).toBe("v1");
  const buttons = Array.from(container.querySelectorAll("button"));
  expect(buttons.filter((b) => b.textContent === "验收通过")).toHaveLength(1);
  expect(buttons.find((b) => b.textContent === "驳回并退回")?.disabled).toBe(true);
});

it("offers a third eligible reviewer from this space without listing the incumbent", async () => {
  request.mockResolvedValueOnce(okDetail()).mockResolvedValueOnce(
    Response.json({
      me: { id: "u1" },
      space: { id: "s1" },
      reviewers: [
        { id: "u1", name: "夏总" },
        { id: "u3", name: "第三人" },
      ],
    }),
  );
  await render();
  const button = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "更换验收人",
  )!;
  await act(async () => button.click());
  await act(async () => container.querySelector<HTMLElement>('[role="combobox"]')!.click());
  const eligible = Array.from(
    document.querySelectorAll('[role="option"]'),
    (option) => option.textContent,
  );
  expect(eligible).toContain("第三人");
  expect(eligible).not.toContain("夏总");
});

it("blocks decide actions when canReview is false", async () => {
  request.mockResolvedValueOnce(
    okDetail({
      me: { id: "other", name: "其他人" },
      permissions: { canSubmit: false, canSetReviewer: false, canReview: false },
    }),
  );
  await render();
  expect(container.textContent).toContain("当前账号不是本批指定验收人");
  expect(reviewButton("验收通过").disabled).toBe(true);
  expect(reviewButton("驳回并退回").disabled).toBe(true);
});

it("shows a conflict banner after a 409 response", async () => {
  request
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(new Response(null, { status: 409 }));
  await render();
  const buttons = Array.from(container.querySelectorAll("button"));
  const approve = buttons.find((b) => b.textContent === "验收通过")!;
  await act(async () => {
    approve.click();
  });
  expect(container.textContent).toContain("数据已变化");
});

it("returns to the list when back is clicked", async () => {
  request.mockResolvedValueOnce(okDetail());
  const { onBack } = await render();
  const backBtn = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "返回任务列表",
  )!;
  await act(async () => {
    backBtn.click();
  });
  expect(onBack).toHaveBeenCalled();
});

it("shows access denied on 404 after reviewer change", async () => {
  request.mockResolvedValueOnce(new Response(null, { status: 404 }));
  const { onBack } = await render();
  expect(container.textContent).toContain("无法查看");
  expect(container.textContent).toContain("失去访问权限");
  const backBtn = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "返回任务列表",
  )!;
  await act(async () => {
    backBtn.click();
  });
  expect(onBack).toHaveBeenCalled();
});

function okDetailJson() {
  return {
    work: {
      id: "w1",
      title: "整理周风险清单",
      state: "pending_review",
      revision: 3,
      criteriaVersion: 1,
      currentDeliveryId: "d1",
      creator: { id: "u1", name: "夏总" },
      reviewer: { id: "u1", name: "夏总" },
      leadBot: { id: "b1", name: "Torchling 夏总" },
      createdAt: "2026-12-13T09:00:00Z",
      updatedAt: "2026-12-13T10:00:00Z",
      objective: "汇总本周进度风险",
      scope: "本周全部项目",
      deliverable: "风险清单文档",
      criteria: "风险项齐全",
      source: null,
      reviewerActive: true,
    },
  };
}

it("shows Bot submission with delegated-by person", async () => {
  request.mockResolvedValueOnce(
    okDetail({
      deliveries: [
        {
          id: "d1",
          batchNo: 1,
          submitter: { id: "b1", name: "进化官" },
          submittedAt: "2026-12-13T10:00:00Z",
          submitterKind: "bot",
          delegatedBy: { id: "u1", name: "夏总" },
          summary: "初稿完成",
          version: "v1",
          evidence: "周风险清单 v1",
          criteriaVersion: 1,
          review: null,
        },
      ],
    }),
  );
  await render();
  expect(container.textContent).toContain("Bot 代交");
  expect(container.textContent).toContain("发起人 夏总");
});

it("shows human submission without delegated-by", async () => {
  request.mockResolvedValueOnce(
    okDetail({
      deliveries: [
        {
          id: "d1",
          batchNo: 1,
          submitter: { id: "u1", name: "夏总" },
          submittedAt: "2026-12-13T10:00:00Z",
          submitterKind: "human",
          delegatedBy: null,
          summary: "初稿完成",
          version: "v1",
          evidence: "周风险清单 v1",
          criteriaVersion: 1,
          review: null,
        },
      ],
    }),
  );
  await render();
  expect(container.textContent).not.toContain("Bot 代交");
  expect(container.textContent).not.toContain("发起人");
});

it("shows Bot actor in events", async () => {
  request.mockResolvedValueOnce(
    okDetail({
      events: [
        {
          revision: 1,
          action: "submit",
          actor: { id: "b1", name: "进化官" },
          actorKind: "bot",
          at: "2026-12-13T10:00:00Z",
          deliveryId: "d1",
          previousReviewer: null,
          reviewer: { id: "u1", name: "夏总" },
        },
      ],
    }),
  );
  await render();
  expect(container.textContent).toContain("进化官（Bot）");
});

function reviewButton(name: string) {
  const button = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === name,
  );
  if (!button) throw new Error(`Missing ${name}`);
  return button;
}
it("identifies the current Bot batch, signed-in admin and reviewer and rejects delegated decisions", async () => {
  const data = await okDetail().json();
  data.work.reviewer = { id: "u2", name: "李明" };
  data.deliveries.unshift({
    ...data.deliveries[0],
    id: "previous",
    submitter: { id: "b2", name: "旧提交人" },
  });
  request.mockResolvedValueOnce(Response.json(data));
  await render();
  const rows = Array.from(container.querySelectorAll("dt"), (el) => [
    el.textContent,
    el.nextElementSibling?.textContent,
  ]);
  expect(rows).toContainEqual(["本批提交人", "进化官（Bot 代交，发起人 夏总）"]);
  expect(rows).toContainEqual(["当前账号", "夏总"]);
  expect(rows).toContainEqual(["当前指定验收人", "李明"]);
  expect(container.textContent).toContain("当前账号不是本批指定验收人");
  for (const name of ["验收通过", "驳回并退回"]) {
    expect(reviewButton(name).disabled).toBe(true);
    await act(async () => reviewButton(name).click());
  }
  expect(request).toHaveBeenCalledTimes(1);
});
it.each([
  ["failed", "执行失败未恢复"],
  ["conflict", "交付冲突未清除"],
])("blocks %s until the server reports recovery", async (execState, reason) => {
  const data = await okDetail().json();
  request
    .mockResolvedValueOnce(
      okDetail({
        work: { ...data.work, execState },
        permissions: { ...data.permissions, canReview: false },
      }),
    )
    .mockResolvedValueOnce(Response.json({ workId: "w1", revision: 3, grants: [], receipts: [] }))
    .mockResolvedValueOnce(okDetail({ work: { ...data.work, execState: "ok" } }))
    .mockResolvedValueOnce(Response.json({ workId: "w1", revision: 3, grants: [], receipts: [] }));
  await render();
  expect(container.textContent).toContain(reason);
  for (const name of ["验收通过", "驳回并退回"]) expect(reviewButton(name).disabled).toBe(true);
  await act(async () => reviewButton("重新读取").click());
  expect(container.textContent).not.toContain(reason);
  expect(reviewButton("验收通过").disabled).toBe(false);
  expect(reviewButton("驳回并退回").disabled).toBe(true);
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    "/api/torchling/work/w1",
    "/api/v1/torchling/work/w1/execution",
    "/api/torchling/work/w1",
    "/api/v1/torchling/work/w1/execution",
  ]);
});
it("retains approval after a manual refresh with no execution", async () => {
  const data = await okDetail().json();
  const empty = () =>
    Response.json({
      workId: "w1",
      revision: 3,
      route: null,
      outbox: null,
      grants: [],
      receipts: [],
    });
  request
    .mockResolvedValueOnce(okDetail({ work: { ...data.work, state: "approved", execState: null } }))
    .mockResolvedValueOnce(empty())
    .mockResolvedValueOnce(empty());
  await render();
  await act(async () => reviewButton("检查本机执行条件").click());
  expect(container.textContent).toContain("工作单已验收");
  expect(container.textContent).not.toContain("本机 Orca 已验收");
  expect(request).toHaveBeenCalledTimes(3);
});
it("shows the recorded local route and receipt on an approved detail mount", async () => {
  const data = await okDetail().json();
  request
    .mockResolvedValueOnce(okDetail({ work: { ...data.work, state: "approved", execState: "ok" } }))
    .mockResolvedValueOnce(
      Response.json({
        workId: "w1",
        revision: 3,
        route: { path: "orca_local" },
        grants: [],
        outbox: { dispatchState: "completed", artifacts: [] },
        receipts: [{ eventSeq: 2, kind: "completed", at: "2026-12-13T11:00:00Z" }],
      }),
    );
  await render();
  expect(container.textContent).toContain("本机 Orca 已验收");
  expect(container.textContent).toContain("回执 2");
  expect(container.textContent).not.toMatch(/执行宿主未开放|待同事验收/);
});
it("offers neither execution dispatch nor native Bot submission while hosts are closed", async () => {
  request.mockResolvedValueOnce(okDetail());
  await render();
  expect(container.textContent).toContain("执行宿主未开放");
  expect(container.textContent).toContain("远程 Gateway");
  for (const button of container.querySelectorAll("button"))
    expect(button.textContent).not.toMatch(/派发|代交|执行任务/);
});

async function typeField(id: string, value: string) {
  const field = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      field instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype,
      "value",
    )!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return field;
}

async function openSubmission() {
  request.mockResolvedValueOnce(
    okDetail({
      work: { ...okDetailJson().work, state: "open", currentDeliveryId: null },
      deliveries: [],
      permissions: { canSubmit: true, canSetReviewer: false, canReview: false },
    }),
  );
  await render();
  await act(async () => reviewButton("提交验收").click());
}

it("requires evidence without issuing a request, including whitespace-only input", async () => {
  await openSubmission();
  await typeField("submit-summary", "交付摘要");
  await typeField("submit-version", "v1");
  const confirm = reviewButton("确认提交");
  await act(async () => confirm.click());
  expect(container.querySelector("#submit-evidence-error")?.textContent).toContain(
    "请填写交付证据",
  );
  const evidence = await typeField("submit-evidence", " \t\n ");
  await act(async () => confirm.click());
  expect(evidence.getAttribute("aria-invalid")).toBe("true");
  expect(request).toHaveBeenCalledTimes(1);
});

it("enforces all three submission limits and marks each invalid field inline", async () => {
  await openSubmission();
  for (const [id, limit] of [
    ["summary", 4000],
    ["version", 160],
    ["evidence", 8000],
  ] as const) {
    const field = await typeField(`submit-${id}`, "甲".repeat(limit + 1));
    expect(field.maxLength).toBe(limit);
  }
  await act(async () => reviewButton("确认提交").click());
  for (const id of ["summary", "version", "evidence"])
    expect(container.querySelector(`#submit-${id}-error`)?.textContent).toContain("不能超过");
  expect(request).toHaveBeenCalledTimes(1);
});

it("keeps return unavailable for an invalid reason without affecting approval", async () => {
  request.mockResolvedValueOnce(okDetail());
  await render();
  const field = await typeField("reject-reason", "  ");
  expect(field.maxLength).toBe(1000);
  expect(container.querySelector("#reject-reason-error")?.textContent).toContain("请填写退回理由");
  await typeField("reject-reason", "甲".repeat(1001));
  expect(reviewButton("驳回并退回").disabled).toBe(true);
  expect(reviewButton("验收通过").disabled).toBe(false);
  await typeField("reject-reason", "请补证据");
  expect(reviewButton("驳回并退回").disabled).toBe(false);
  expect(container.querySelector("#reject-reason-error")).toBeNull();
});

it("keeps the submission editable when a request ID was reused with different evidence", async () => {
  await openSubmission();
  await typeField("submit-summary", "核对摘要");
  await typeField("submit-version", "v1");
  await typeField("submit-evidence", "核对证据");
  request.mockResolvedValueOnce(
    Response.json({ error: "提交标识已复用", code: "REQUEST_ID_REUSED" }, { status: 409 }),
  );
  await act(async () => reviewButton("确认提交").click());
  expect(container.textContent).toContain("提交标识已复用");
  expect(container.textContent).not.toContain("其他人修改");
  expect(reviewButton("确认提交").disabled).toBe(false);
});

it("submits trimmed evidence only once and shows a rejected save in the form", async () => {
  await openSubmission();
  await typeField("submit-summary", " 摘要 ");
  await typeField("submit-version", " v1 ");
  await typeField("submit-evidence", " 证据 ");
  const pending = deferred<Response>();
  request.mockReturnValueOnce(pending.promise);
  const confirm = reviewButton("确认提交");
  await act(async () => {
    confirm.click();
    confirm.click();
  });
  expect(confirm.disabled).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(request.mock.calls[1]?.[1]?.body))).toMatchObject({
    summary: "摘要",
    version: "v1",
    evidence: "证据",
  });
  await act(async () =>
    pending.resolve(
      Response.json({ error: "交付内容无法保存", code: "INVALID_INPUT" }, { status: 400 }),
    ),
  );
  expect(container.textContent).toContain("交付内容无法保存");
  expect(confirm.disabled).toBe(false);
  await typeField("submit-evidence", "补充证据");
  expect(container.textContent).not.toContain("交付内容无法保存");
});

it.each([
  ["not_dispatched", "尚未派发"],
  ["running", "执行中"],
  ["completed", "已收执行回执"],
  ["unverified", "执行记录待核实"],
])("shows %s separately from unavailable local binding", async (execState, label) => {
  const data = await okDetail().json();
  request
    .mockResolvedValueOnce(
      okDetail({
        work: { ...data.work, state: "open", execState, objective: "# 日期复查\n请核对**日期**" },
      }),
    )
    .mockResolvedValueOnce(Response.json({}, { status: 403 }));
  await render();
  expect(container.textContent).toContain(label);
  expect(container.textContent).not.toContain("执行正常");
  expect(container.textContent).not.toContain("**日期**");
  expect(Array.from(container.querySelectorAll("strong"), (n) => n.textContent)).toContain("日期");
});

it("shows denied dispatches with no member receipt even after the lead finished", async () => {
  const data = await okDetail().json();
  request
    .mockResolvedValueOnce(
      okDetail({
        work: {
          ...data.work,
          execState: "completed",
          delegations: {
            items: [],
            dispatchId: "round",
            deniedCount: 2,
            requiredTotal: 0,
            requiredReturned: 0,
          },
        },
      }),
    )
    .mockResolvedValueOnce(Response.json({}, { status: 403 }));
  await render();
  const status = container.querySelector('[aria-label="执行与交付"]')?.textContent;
  expect(status).toContain("委派未送达（被拒 2 次，成员已接收 0）");
  expect(status).not.toContain("已收执行回执");
});

it("does not query or offer 5B actions on a 5A host", async () => {
  request.mockResolvedValueOnce(okDetail());
  await render();
  expect(request).toHaveBeenCalledTimes(1);
  expect(container.textContent).not.toContain("执行追溯");
  expect(container.textContent).not.toContain("跨域重排");
});

it.each([true, false])("offers authorized 5B slots with canPlan=%s", async (canPlan) => {
  request.mockResolvedValueOnce(
    okDetail({
      localExecutionEnabled: false,
      fiveB: {
        enabled: true,
        canPlan,
        attempts: [{ attemptId: "a", attemptNo: 1, isCurrent: true }],
      },
    }),
  );
  await render();
  expect(container.textContent).toContain("执行追溯");
  expect(container.textContent?.includes("跨域重排")).toBe(canPlan);
  expect(container.textContent).not.toContain("检查本机执行条件");
});

it("shows only the current batch above approval and folds older evidence", async () => {
  const { deliveries } = await okDetail().json();
  request.mockResolvedValueOnce(
    okDetail({
      deliveries: [{ ...deliveries[0], id: "old", summary: "历史摘要" }, ...deliveries],
    }),
  );
  await render();
  const current = container.querySelector('[aria-label="当前批次交付"]')!;
  const prior = container.querySelector('[aria-label="历史批次交付"]')!;
  expect(current.textContent).toContain("初稿完成");
  expect(current.textContent).toContain("周风险清单 v1");
  expect(prior.textContent).toContain("历史摘要");
  expect(prior.closest("details")?.open).toBe(false);
  for (const label of ["验收通过", "驳回并退回"]) {
    const action = reviewButton(label);
    expect(current.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.textContent!.indexOf("风险项齐全")).toBeLessThan(
      container.textContent!.indexOf(label),
    );
  }
  expect(container.textContent).not.toContain("无可核回执");
});
