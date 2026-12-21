import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { sendAsUser } from "../../threads/thread-send.js";
import { confirmMember, proposeMember, removeMember } from "./ai-team-members.js";

const setup = vi.hoisted(() => vi.fn());
vi.mock("@rakazo/adapters", () => ({}));
vi.mock("../shared.js", () => ({ modelSetup: setup }));
vi.mock("../../bots/taught-skills.js", () => ({}));
vi.mock("../../threads/thread-target.js", () => ({
  resolveThreadTarget: async () => ({ kind: "group", groupId: "group" }),
}));
vi.mock("../../threads/thread-stop.js", () => ({}));
vi.mock("../../threads/thread-takeover.js", () => ({}));
vi.mock("../torchling-work-binding/ticket.js", () => ({}));

const teamId = randomUUID(),
  proposalId = randomUUID();
const receiptRequest = {
  leader: "lead",
  threadId: "private-chat",
  teamId,
  proposalId,
  nonce: randomUUID(),
  confirm: true,
};
const submit = (change: object) =>
  proposeMember.safeParse({
    id: teamId,
    revision: 1,
    memberRevision: 2,
    action: "proposeMember",
    change,
  }).success;
beforeEach(() => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "synthetic-org");
  setup.mockReset().mockRejectedValue(new Error("normal send path"));
});
it("requires the exact confirmation identity and an explicit positive decision", () => {
  expect(confirmMember.safeParse(receiptRequest).success).toBe(true);
  for (const extra of [
    { confirm: false },
    { confirm: undefined },
    { nonce: "" },
    { threadId: "" },
    { actor: "other" },
    { change: {} },
    { botId: "other" },
    { artifactIds: ["file"] },
    { text: "confirmed" },
  ])
    expect(confirmMember.safeParse({ ...receiptRequest, ...extra }).success).toBe(false);
});
it("binds directory removal to an explicit decision, kind and member snapshot", () => {
  const input = {
    action: "removeMember",
    id: teamId,
    revision: 1,
    memberRevision: 2,
    nonce: randomUUID(),
    bot: "member",
    membershipKind: "native",
    confirm: true,
  };
  expect(removeMember.safeParse(input).success).toBe(true);
  expect(removeMember.safeParse({ ...input, membershipKind: "external_link" }).success).toBe(true);
  for (const patch of [
    { confirm: false },
    { nonce: undefined },
    { memberRevision: 0 },
    { revision: 0 },
    { membershipKind: undefined },
    { deleteMemories: true },
    { leader: "wrong" },
    { bot: "" },
  ]) {
    expect(removeMember.safeParse({ ...input, ...patch }).success).toBe(false);
  }
});
it("binds position revision and disallows restricted, duplicate and empty role sets", () => {
  const assign = { op: "assign", bot: "member", positionRevision: 1, roles: ["ROLE-002"] };
  expect(submit(assign)).toBe(true);
  expect(submit({ ...assign, positionRevision: undefined })).toBe(false);
  for (const roles of [[], ["ROLE-009"], ["ROLE-010"], ["ROLE-002", "ROLE-002"]])
    expect(submit({ ...assign, roles })).toBe(false);
});
it("allows one operation, rejecting hierarchy, identity and mixed fields", () => {
  expect(submit({ op: "add", template: "BOT-005" })).toBe(true);
  expect(submit({ op: "attach", bot: "existing" })).toBe(true);
  expect(submit({ op: "remove", bot: "existing" })).toBe(true);
  for (const c of [
    { op: "add", template: "BOT-005", parent: "other" },
    { op: "remove", bot: "x", template: "BOT-002" },
    { op: "attach", bot: "x", owner: "x" },
    { op: "rename", bot: "a" },
  ])
    expect(submit(c)).toBe(false);
});
it("keeps old member commands and mixed sends out of model setup and history", async () => {
  const text = "确认组织成员 " + proposalId;
  const send = (input: Parameters<typeof sendAsUser>[2]) =>
    sendAsUser(
      {} as Parameters<typeof sendAsUser>[0],
      {
        userId: "owner",
        email: "member@example.invalid",
        spaceId: "team",
        isDeploymentOwner: false,
      },
      input,
    );
  for (const patch of [
    {},
    { fromPage: true as const },
    { artifactIds: ["file"] },
    { replyToMessageId: "message" },
    { groupId: "group" },
  ]) {
    await expect(send({ text, clientNonce: randomUUID(), ...patch })).rejects.toThrow("确认按钮");
  }
  expect(setup).not.toHaveBeenCalled();
  await expect(send({ groupId: "group", text: "请解释如何确认组织成员的提案" })).rejects.toThrow(
    "normal send path",
  );
  expect(setup).toHaveBeenCalledOnce();
});
