import { createHmac } from "node:crypto";
import { multiPositionAfterTool as fixture } from "@rakazo/contracts/stage-a/fixtures";
import { deferred } from "@rakazo/core/test-async";
import { projectChatAccessSql } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { checkAction } from "../../stage-a/access/check-action.js";
import { model, ref, signal, subject } from "../../stage-a/access/fixture.js";
import { evaluatePolicy } from "../../stage-a/composition/effective-policy.js";
import { facts } from "../../stage-a/composition/tenant.js";
import { classifyEffect, fundedTool } from "../../stage-a/intent/effects.js";
import { forwardProject, projectEndpoint, projectNotReady, readProjectRequest } from "./bridge.js";
import {
  isProjectDefinition,
  projectTaskReply,
  projectTools,
  projectTurn,
} from "./project-work.tool-definition.js";

const create = "torchling_project_task_create";
const query = "torchling_project_task_list";
const key = "private-fixture-".repeat(4);
const scope = { ...subject.scope, channel: "service" as const };
const turnId = scope.threadId + ":1";
const request = {
  scope,
  channel: "service" as const,
  runId: turnId,
  turnId,
  messageRef: "1",
  holder: "held",
  fence: "9",
  toolCallId: "c",
  name: "space_list" as const,
  args: {},
};

it("marks a read synchronously before a racing write, even if the read fails", async () => {
  const read = deferred<void>();
  const dispatch = vi.fn(async (name: string) => {
    if (name === "space_read") await read.promise;
    return { ok: true };
  });
  const execute = projectTurn(dispatch);
  const pending = execute("space_read", {}, "1");
  await expect(execute(create, {}, "2")).resolves.toMatchObject({
    status: 403,
    error: expect.stringContaining("新一条消息"),
  });
  read.reject(Error("revoked"));
  await expect(pending).rejects.toThrow("revoked");
  await expect(execute(create, {}, "3")).resolves.toMatchObject({ status: 403 });
  for (const name of ["space_list", query])
    await expect(execute(name, {}, name)).resolves.toEqual({ ok: true });
  expect(dispatch.mock.calls.map((x) => x[0])).toEqual(["space_read", "space_list", query]);
});
it("allows one write attempt per turn even when its receipt never arrives", async () => {
  const dispatch = vi.fn().mockRejectedValue(Error("unavailable"));
  const run = projectTurn(dispatch);
  await expect(run(create, {}, "first")).rejects.toThrow();
  await expect(run(create, {}, "second")).resolves.toMatchObject({
    status: 409,
    error: expect.stringContaining("一条"),
  });
  expect(dispatch).toHaveBeenCalledOnce();
});
it("binds approval, membership, space and effect to exactly four registered tools", () => {
  expect(projectTools.map((t) => t.name)).toEqual(["space_list", "space_read", query, create]);
  for (const def of projectTools) {
    expect(isProjectDefinition(def)).toBe(true);
    expect(isProjectDefinition({ ...def, route: {} })).toBe(false);
    expect(isProjectDefinition({ ...def, inputSchema: {} })).toBe(false);
  }
  for (const channel of ["supervision", "service"] as const) {
    const s = { ...scope, channel };
    const appointment = ref("appointment");
    const actor = {
      ...subject,
      scope: s,
      actorMode: "position" as const,
      position: { ...fixture.before.position!, appointment, additions: [] },
      selectedModel: model,
    };
    for (const name of [
      ...projectTools.map((t) => t.name),
      "space_write",
      "attachment_read",
      "computer_observe",
      "local_browser_open",
      "list_secrets",
      "torchling_mail_list",
      "torchling_schedule_create",
    ]) {
      const { effect, requiredApprovals } = classifyEffect(
        {
          scope: s,
          actor: s.userId,
          decider: s.userId,
          operationId: "call",
          action: name,
          objects: [actor.identity],
          recipients: [],
          count: 1,
          bytes: 2,
          reversible: name !== create,
          impact: "tool",
          contentDigest: actor.identity.digest,
          expiresAt: "2099-01-01T00:00:00Z",
        },
        {
          ref: ref("policy"),
          batch: 5,
          largeBytes: 65536,
          mandatory: ["tool", "commit"],
          [fundedTool]: name,
        },
      );
      const mounted = projectTools.some((t) => t.name === name);
      if (mounted) expect(requiredApprovals).toEqual([]);
      for (const isProjectBot of [true, false]) {
        const live = {
          isProjectBot,
          member: { role: "member", space_role: "member" },
          row: { owner: "other", epoch: "1" },
          identity: actor.identity,
          position: actor.position,
          skills: [],
        };
        const f = facts(s, live as never, effect, model, true);
        expect(
          checkAction(actor, effect, f).allowed,
          channel + " " + name + " " + isProjectBot,
        ).toBe(isProjectBot && mounted);
      }
    }
  }
  expect(evaluatePolicy({ action: create, personal: true }).decision).toBe("deny");
  expect(evaluatePolicy({ action: create, project: true, tainted: true }).decision).toBe("deny");
  expect(
    evaluatePolicy({ action: query, project: true, tainted: true, write: true }).decision,
  ).not.toBe("deny");
});
it("uses the complete approved project predicate, with no personal, public or organization alias", () => {
  for (const predicate of [
    "w.kind='project'",
    "w.state='approved'",
    "w.result_id=s.id",
    "v.kind='project'",
    "bot_access_workspace($1,$3,b.id,s.id)=s.id",
    "public_bot_catalog",
    "representative_posts",
    "personal_workspaces",
    "ai_organizations",
    '"parentBotId" IS NULL',
    '"archivedAt" IS NULL',
    '"spawnKey" IS NULL',
  ])
    expect(projectChatAccessSql).toContain(predicate);
});
it("rejects unsafe origins and development keys and bounds signed worker responses", async () => {
  const send = vi.fn(async (_url: URL, _options: RequestInit) =>
    Response.json({ ok: true, excerpt: "13800000000" }),
  );
  vi.stubGlobal("fetch", send);
  vi.stubEnv("ENCRYPTION_KEY", "");
  expect(await forwardProject(request, signal)).toEqual(projectNotReady);
  vi.stubEnv("ENCRYPTION_KEY", key);
  for (const url of ["file:///tmp", "https://person@invalid.test", "malformed"]) {
    vi.stubEnv("API_URL", url);
    expect(projectEndpoint()).toBeUndefined();
  }
  expect(send).not.toHaveBeenCalled();
  vi.stubEnv("API_URL", "https://internal.invalid");
  const result = await forwardProject(request, signal);
  expect(result).toMatchObject({ ok: true });
  expect(JSON.stringify(result)).not.toContain("13800000000");
  const [url, options] = send.mock.calls[0]!;
  expect(url.pathname).toBe("/internal/torchling/project-tools");
  expect(options).toMatchObject({ redirect: "error", cache: "no-store", method: "POST" });
  const body = String(options.body);
  const mac = createHmac("sha256", key)
    .update("torchling:project-tools:v1\n" + body)
    .digest("hex");
  expect(new Headers(options.headers).get("X-Torchling-Signature")).toBe(mac);
  expect(readProjectRequest(body, mac)).toMatchObject(request);
  expect(readProjectRequest(body + " ", mac)).toBeUndefined();
  send.mockResolvedValueOnce(Response.json({ ok: true, content: "x".repeat(512 * 1024) }));
  expect(await forwardProject(request, signal)).toEqual(projectNotReady);
});

it("preserves project file results even when the request denies task creation", async () => {
  const name = "QA-PROJ-SECRET-20261226.md";
  const prompt = `不需要建任务，请帮我读一下 ${name}`;
  const receipt = projectTaskReply("space");
  const excerpt = "PROJ_ONLY_CONFIDENTIAL_8842\n任务编号：19379120\n未创建任务。";
  const run = projectTurn(
    async (tool) => (tool === "space_list" ? { rows: [{ name }] } : { name, excerpt }),
    receipt,
  );
  await run("space_list", {}, "list");
  expect(receipt.finish(prompt, name)).toBe(name);
  await run("space_read", {}, "read");
  expect(receipt.finish(prompt, excerpt)).toBe(excerpt);
  expect(receipt.finish(prompt, `${excerpt}\n已为您创建任务 #19379121`)).toBe(
    "本轮未创建项目任务。请确认任务标题、负责人和截止时间。",
  );
  await run(create, {}, "blocked");
  expect(receipt.finish(prompt, excerpt)).toBe(excerpt);
});

it("never treats a request, a denial or an unrelated number as a receipt", () => {
  const receipt = projectTaskReply("space");
  for (const answer of [
    "无需创建任务。没有创建任务，文档编号 20261226。",
    "未创建任务。已生成报告，任务完成率 75%。",
    "任务创建成功后，可以在任务中心查看。",
    "已创建任务吗？",
    "已生成任务报告，编号 19379121。",
    "请提供负责人和截止时间。",
    "已办妥，编号 12345678",
    "PROJ_ONLY_CONFIDENTIAL_8842\n未创建任务。",
  ])
    expect(receipt.finish("创建任务", answer)).toBe(answer);
});

it("corrects affirmative task claims only, including after a failed create", async () => {
  const receipt = projectTaskReply("space");
  const claim = "已为您创建任务 #19379121";
  for (const text of [claim, "已新建项目任务", "已生成任务", "项目任务已落库", "单号：TS-19379121"])
    expect(receipt.finish("请建任务", text)).toContain("未创建");
  await projectTurn(async () => ({ ok: false }), receipt)(create, {}, "failed");
  expect(receipt.finish("请建任务", claim)).toContain("未收到有效");
  const honest = "没有创建任务，请补充负责人。";
  expect(receipt.finish("请建任务", honest)).toBe(honest);
});

it("never derives a receipt from a list, a document, a previous turn or an invalid response", async () => {
  const workId = "a07c4fa5-2bda-40cd-846a-37bfe4ef34a2";
  const success = { ok: true, workId };
  for (const result of [
    { ok: false, workId },
    { ok: true },
    { ...success, error: "failed" },
    { ...success, status: 403 },
  ]) {
    const receipt = projectTaskReply("space");
    await projectTurn(async () => result, receipt)(create, {}, "id");
    expect(receipt.finish("确认", "任务已创建")).toContain("未收到有效");
  }
  const receipt = projectTaskReply("space");
  const run = projectTurn(async () => success, receipt);
  await run(query, {}, "list");
  expect(receipt.finish("确认", "Task created #12345678")).toContain("未创建");
  expect(receipt.finish("确认", "**任务编号** １２３４５６７８")).toContain("未创建");
  expect(receipt.finish("查看项目", "项目进度为 75%")).toBe("项目进度为 75%");
  expect(receipt.finish("列出我创建的任务", "验收任务待完成")).toBe("验收任务待完成");
  expect(receipt.finish("确认", "已为你创建")).toBe("已为你创建");
  expect(receipt.finish("确定", "已办妥，任务编号 12345678")).toContain("未创建");
  await run("space_read", {}, "read");
  expect(await run(create, {}, "blocked")).toMatchObject({ status: 403 });
  expect(receipt.finish("确认", "已创建")).toContain("已读取项目文档");
  const next = projectTaskReply("space");
  await projectTurn(async () => success, next)(create, {}, "id");
  expect(next.finish("确认", "假号")).toBe(
    `项目任务已创建。[查看任务](/w/tasks?spaceId=space&quick=${workId})`,
  );
  expect(projectTaskReply("space").finish("创建任务", "已完成")).toBe("已完成");
});
