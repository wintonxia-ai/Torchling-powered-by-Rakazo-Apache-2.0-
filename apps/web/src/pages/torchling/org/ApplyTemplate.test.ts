// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { PendingPost } from "../../../stage-a/access/public-post";
import { applyPublic, emptyPost, postFields } from "../../../stage-a/access/public-post";
import { assign } from "./ApplyTemplate";
import type { Instance } from "./studio";

const bot: Instance = {
  id: "assistant",
  name: "文档助手",
  kind: "private",
  main: false,
  edit: true,
  pending: false,
  team: null,
  roles: [],
  positionRevision: 0,
  subject: null,
  space: "home",
  color: "teal",
};
const role = {
  name: "研究分析师",
  body: "核对来源",
  base: "ROLE-003",
  notes: "引用公开材料",
  members: [],
};
afterEach(() => vi.unstubAllGlobals());
it("submits public and project appointments for approval only", async () => {
  const send = vi.fn().mockImplementation(async () => Response.json({ traceId: "request" }));
  vi.stubGlobal("fetch", send);
  for (const kind of ["public", "project"] as const) {
    await assign(
      { ...bot, kind, subject: "subject" },
      undefined,
      role,
      role.body,
      "request",
      {
        subjects: [{ id: "subject", positionId: null, version: 3 }],
        positions: [{ id: "approved", name: "研究岗" }],
      },
      "approved",
    );
  }
  expect(send).toHaveBeenCalledTimes(2);
  for (const [path, init] of send.mock.calls) {
    expect(path).toBe("/api/v1/torchling/governance/appointments");
    expect(JSON.parse(init.body)).toMatchObject({
      operation: "appoint",
      target: "subject",
      baseVersion: 3,
      position: "approved",
      action: "request",
    });
  }
});
it("keeps private and team assignment flows separate", async () => {
  const send = vi
    .fn()
    .mockImplementation(async () =>
      Response.json({ revision: 4, roles: ["ROLE-002", "ROLE-007"] }),
    );
  vi.stubGlobal("fetch", send);
  await assign(bot, undefined, role, role.body, "private");
  expect(JSON.parse(send.mock.calls[1]?.[1].body)).toMatchObject({
    action: "assign",
    roles: ["ROLE-002", "ROLE-007", role.base],
    revision: 4,
  });
  const team = {
    id: "team",
    revision: 2,
    memberRevision: 3,
    space: "group",
    name: "研发",
    edit: true,
    leader: "coordinator",
  };
  await assign(
    { ...bot, kind: "team", space: "group", team: team.id },
    team,
    role,
    "更新后的职责",
    "team",
  );
  expect(send.mock.calls[2]?.[0]).toBe("/api/v1/torchling/ai-organizations");
  expect(JSON.parse(send.mock.calls[2]?.[1].body)).toMatchObject({
    action: "proposeMember",
    change: { op: "assign", duties: "更新后的职责" },
  });
  await expect(
    assign({ ...bot, edit: false }, undefined, role, role.body, "denied"),
  ).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(3);
});

it("retains the created bot and receipt key across application retries", async () => {
  const draft = {
    ...emptyPost,
    postName: "公共岗",
    responsibilities: "公开职责",
    reason: "提供服务",
    brief: "独立介绍",
    audience: "id1",
  };
  const create = vi.fn(async () => ({ bot: "original" }));
  const send = vi
    .fn()
    .mockResolvedValueOnce(Response.json({}, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ id: "receipt" }));
  vi.stubGlobal("fetch", send);
  let saved: PendingPost | undefined;
  function save(value?: PendingPost) {
    saved = value;
  }
  await expect(applyPublic("home", draft, "receipt", create, undefined, save)).rejects.toThrow();
  expect(saved).toEqual({ bot: "original", key: "receipt" });
  await expect(applyPublic("home", draft, "other", create, saved, save)).resolves.toBe("original");
  expect(saved).toBeUndefined();
  expect(create).toHaveBeenCalledTimes(1);
  for (const [, init] of send.mock.calls) {
    expect(init.headers["Idempotency-Key"]).toBe("receipt");
    expect(JSON.parse(init.body)).toEqual({
      action: "bot",
      writeMode: "none",
      bot: "original",
      postName: "公共岗",
      reason: "提供服务",
      brief: "独立介绍",
      guide: { responsibilities: "公开职责", collaboration: "", example: "" },
      recipients: ["id1"],
      skillIds: [],
    });
  }
  for (const [field, max] of [
    ["postName", 160],
    ["reason", 500],
    ["brief", 8000],
    ["responsibilities", 3000],
    ["collaboration", 3000],
    ["example", 800],
  ] as const) {
    expect(() => postFields({ ...draft, [field]: "字".repeat(max + 1) })).toThrow();
  }
  await expect(applyPublic("home", emptyPost, "other", create, saved, save)).rejects.toThrow();
  expect(create).toHaveBeenCalledTimes(1);
});
