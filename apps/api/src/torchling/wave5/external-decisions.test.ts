import { randomUUID } from "node:crypto";
import type { WorkDecisionRecord } from "@rakazo/contracts";
import { AnswerWorkDecisionInputSchema } from "@rakazo/contracts";
import { externalDecisionRequest } from "@rakazo/contracts/external-ai-org";
import { expect, it, vi } from "vitest";
import type { Context } from "../../routes/torchling-work/model.js";
import { authorizeExternalAnswer, createExternalDecision } from "./work-decisions.js";

const userId = "owner",
  approve = { expectedVersion: 1, selectedOptionIndex: 0 };
const review = {
  targetUser: { id: userId },
  externalWriteback: { requiresDisclaimerAck: true, decisionKind: "asset_review" },
} as WorkDecisionRecord;
it.each(["missing", "failed static", "failed simulation", "expired", "changed script"])(
  "rejects %s gate evidence before creating a W5 decision",
  async (reason) => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("external_decision_source"))
        return { rows: [{ source: { kind: "microgrid_control" } }] };
      expect(sql).toContain("a_microgrid_gate_attestations");
      return {
        rows: [
          {
            static_pass: reason !== "failed static",
            sim_pass: reason !== "failed simulation",
            valid: reason !== "expired",
            script_sha256: reason === "changed script" ? "b".repeat(64) : "a".repeat(64),
          },
        ],
      };
    });
    const ctx = { userId, tx: { query } } as unknown as Context;
    await expect(
      createExternalDecision(ctx, {
        decisionKind: "microgrid_control",
        dispatchId: randomUUID(),
        workItemId: randomUUID(),
        threadId: "thread",
        ...(reason === "missing"
          ? {}
          : { attestationId: randomUUID(), scriptSha256: "a".repeat(64) }),
      }),
    ).rejects.toMatchObject({ status: 400, code: "MICROGRID_GATE_INCOMPLETE" });
    expect(query).toHaveBeenCalledTimes(reason === "missing" ? 1 : 2);
  },
);
it("does not let a non-target approve a visible decision", async () => {
  await expect(
    authorizeExternalAnswer({ userId: "other" } as Context, review, {
      ...approve,
      disclaimerAcknowledged: true,
    }),
  ).rejects.toMatchObject({ status: 403 });
});
it("requires recent identity before issuing a rollback capability", async () => {
  const signer = vi.fn();
  const confirm = vi.fn(async () => {
    throw Object.assign(new Error("confirm"), {
      status: 403,
      code: "IDENTITY_CONFIRMATION_REQUIRED",
    });
  });
  const d = {
    ...review,
    externalWriteback: { requiresConfirmIdentity: true, decisionKind: "microgrid_control" },
  } as WorkDecisionRecord;
  await expect(
    authorizeExternalAnswer({ userId } as Context, d, approve, { confirm, signer }),
  ).rejects.toMatchObject({ status: 403, code: "IDENTITY_CONFIRMATION_REQUIRED" });
  expect(signer).not.toHaveBeenCalled();
});
it("requires explicit human acknowledgement for approval alone", async () => {
  const ctx = { userId } as Context;
  await expect(authorizeExternalAnswer(ctx, review, approve)).rejects.toMatchObject({
    status: 400,
    code: "DISCLAIMER_ACK_REQUIRED",
  });
  await authorizeExternalAnswer(ctx, review, { ...approve, disclaimerAcknowledged: true });
  await authorizeExternalAnswer(ctx, review, { expectedVersion: 1, selectedOptionIndex: 1 });
});
it("forbids prechecked fields and acknowledgements supplied by a proposal", () => {
  expect(
    AnswerWorkDecisionInputSchema.safeParse({ ...approve, disclaimerPreChecked: false }).success,
  ).toBe(false);
  const create = {
    dispatchId: randomUUID(),
    workItemId: randomUUID(),
    threadId: "thread",
    decisionKind: "lead_review",
  };
  expect(
    externalDecisionRequest.safeParse({ ...create, disclaimerAcknowledged: true }).success,
  ).toBe(false);
  expect(
    externalDecisionRequest.safeParse({ ...create, payload: { disclaimerPreChecked: true } })
      .success,
  ).toBe(false);
});

// The catalog bot's storage space has no employees. It can never own the native thread.
it("binds W5 and the writeback to the local lead when the public reviewer lives in a separate space", async () => {
  const workItemId = randomUUID(),
    dispatchId = randomUUID(),
    spaceId = "project",
    threadId = "native";
  const reviewer = { id: "reviewer", spaceId: "resource", members: [] };
  const lead = { id: "project-lead", spaceId };
  const now = new Date().toISOString();
  let decisionId = "";
  let bound = false;
  const query = async (sql: string, args: unknown[] = []) => {
    if (sql.includes("external_decision_source"))
      return {
        rows: [
          {
            source: {
              kind: "asset_review",
              botId: reviewer.id,
              callbackBase: "https://cb.example/api/callbacks",
              hosts: ["cb.example"],
              summary: "Initial review",
            },
          },
        ],
      };
    if (sql.includes("SELECT w.lead_bot_id")) {
      expect(args).toEqual(["org", spaceId, workItemId, userId]);
      return { rows: [{ lead_bot_id: lead.id }] };
    }
    if (sql.includes("JOIN public.threads t")) {
      expect(args.slice(0, 6)).toEqual(["org", spaceId, userId, lead.id, threadId, workItemId]);
      return {
        rows: [{ id: workItemId, creator_id: userId, task_no: "T-1", message_id: "origin" }],
      };
    }
    if (sql.startsWith("SELECT u.id FROM public.space_members")) {
      expect(args).toEqual(["org", spaceId, userId]);
      return { rows: args[1] === reviewer.spaceId ? reviewer.members : [{ id: userId }] };
    }
    if (sql.includes("INSERT INTO torchling_governance.a_w5_work_decisions")) {
      decisionId = String(args[11]);
      expect(args[5]).toBe(lead.id);
      expect(args[12]).toBe(threadId);
      expect(args[14]).toBe(`external:${dispatchId}`);
      expect(args[15]).toMatch(/^[a-f0-9]{64}$/);
    }
    if (sql.includes("INSERT INTO torchling_governance.a_decision_external_writebacks")) {
      bound = true;
      expect(args).toEqual([
        "org",
        spaceId,
        decisionId,
        dispatchId,
        null,
        "asset_review",
        threadId,
        lead.id,
      ]);
    }
    if (sql.includes("to_regclass")) return { rows: [{ ready: true }] };
    if (sql.includes("AS record"))
      return {
        rows: [
          {
            record: {
              decisionId,
              orgId: "org",
              spaceId,
              spaceName: "Project",
              workItemId,
              taskNo: "T-1",
              workTitle: "Review",
              workflowRunId: null,
              workflowNodeId: null,
              source: {
                hostKind: "workbench",
                threadId,
                messageId: "origin",
                botId: lead.id,
                groupId: null,
                assignmentId: null,
              },
              requesterBot: { id: lead.id, name: "Lead", color: null, avatarSet: null },
              targetUser: { id: userId, name: "Owner" },
              question: "Approve?",
              context: "Review",
              options: [
                { label: "Approve", summary: "Apply" },
                { label: "Reject", summary: "Stop" },
              ],
              recommendedIndex: 1,
              status: "open",
              selectedOptionIndex: null,
              customReply: null,
              answeredBy: null,
              answeredAt: null,
              version: 1,
              canAnswer: true,
              createdAt: now,
              updatedAt: now,
              receiptMessageId: null,
              continuationRunId: null,
            },
          },
        ],
      };
    return { rows: [] };
  };
  const ctx = {
    org: "org",
    spaceId,
    userId,
    space: { name: "Project" },
    tx: { query },
  } as unknown as Context;
  const result = await createExternalDecision(ctx, {
    decisionKind: "asset_review",
    dispatchId,
    workItemId,
    threadId,
  });
  expect(bound).toBe(true);
  expect(result.decision.source.botId).toBe(lead.id);
  expect(result.decision.spaceId).not.toBe(reviewer.spaceId);
});
it("does not substitute the public reviewer for a missing active local lead", async () => {
  const query = vi.fn(async (sql: string) =>
    sql.includes("external_decision_source")
      ? {
          rows: [
            {
              source: {
                kind: "lead_review",
                botId: "reviewer",
                callbackBase: "https://cb.example/api/callbacks",
                hosts: ["cb.example"],
              },
            },
          ],
        }
      : { rows: [] },
  );
  const ctx = { org: "org", spaceId: "private", userId, tx: { query } } as unknown as Context;
  await expect(
    createExternalDecision(ctx, {
      decisionKind: "lead_review",
      dispatchId: randomUUID(),
      workItemId: randomUUID(),
      threadId: "native",
    }),
  ).rejects.toMatchObject({ status: 403 });
  expect(query).toHaveBeenCalledTimes(2);
});
