import { createFailClosedStageAPorts, ExecutionContextSchema } from "@rakazo/contracts/stage-a";
import type { Prisma } from "@rakazo/db";
import { expect, it } from "vitest";
import { checkAction } from "../access/check-action.js";
import { toolDecision } from "../access/dispatch-guard.js";
import {
  action,
  body,
  entry,
  expiry,
  facts,
  limit,
  ref,
  scope,
  signal,
  step,
  subject,
  tx,
} from "../access/fixture.js";
import { PositionCache, systemSlot } from "../access/position.prompt.js";
import { digest } from "../intent/digest.js";
import { connectTurn, observeAttempt } from "./turn.js";

it.each(["debug", "tool", "data", "disabled", "ban", "revoked"])(
  "I1, A2 classification and A1 claim before I2 after %s",
  async (change) => {
    const cache = new PositionCache();
    const first = await cache.resolve(
      scope,
      [entry("A")],
      { required: true },
      "zh",
      limit,
      async (r) => body(r.id),
    );
    if (!first) throw Error();
    const position = await cache.resolve(
      scope,
      [entry("A", "8")],
      { required: true },
      "zh",
      limit,
      async (r) => body(r.id, r.rev),
      { ...first, locked: true },
    );
    if (!position) throw Error();
    const { actorMode, ...base } = subject;
    const actor = { ...base, actorMode, position };
    const read = action("read");
    const ctx = ExecutionContextSchema.parse({
      ...base,
      position,
      permission: checkAction(actor, read, facts(read)),
    });
    const initial = { ctx, step: step(ctx), system: systemSlot(ctx, step(ctx)) };
    const record = (i: number) => {
      const next = { ...ctx, trace: { ...ctx.trace, inferenceId: "I" + i } };
      const raw = JSON.stringify({ system: systemSlot(next, step(next, i === 2)) });
      return observeAttempt(
        next,
        raw,
        {
          rootId: ctx.rootId,
          operationId: "op",
          attempt: "p" + i,
          replyId: "R",
          ordinal: i,
          tokens: { value: 20, basis: "estimate" },
        },
        "sent",
        null,
      );
    };
    expect(record(1).metrics.duplicateCount).toBe(0);
    const log: string[] = [];
    const client = {} as Prisma.TransactionClient;
    const turn = connectTurn({
      ports: createFailClosedStageAPorts(),
      signal,
      tx,
      initial,
      decode: async () => initial,
      async resolve(db, { id, name, args, phase }) {
        expect(db).toBe(phase === "commit" ? client : undefined);
        log.push("classify-" + phase);
        return {
          args: {
            actor: scope.userId,
            operationId: id,
            scope,
            action: name,
            objects: [ref("resource")],
            recipients: [],
            count: 1,
            bytes: 10,
            reversible: true,
            impact: "读取",
            contentDigest: digest(args),
            expiresAt: expiry,
            decider: "reviewer",
          },
          policy: { ref: ref("p"), batch: 10, largeBytes: 512, mandatory: [] },
        };
      },
      async facts(_c, e, handle, db, approvals) {
        expect(approvals).toEqual([]);
        expect(db).toBe(handle === tx ? undefined : client);
        const f = facts(e);
        log.push(db ? "check-commit" : "check-tool");
        if (db) {
          if (change === "tool") f.grants = [];
          if (change === "data") f.object.allowed = false;
          if (change === "disabled") f.enabled = false;
          if (change === "ban") f.prohibited = true;
          if (change === "revoked") f.appointments = [];
        }
        return f;
      },
    });
    const input = { file: "one" };
    expect((await toolDecision(turn, "read", input, "op", "tool"))?.allowed).toBe(true);
    const handle = turn.bindClaimTransaction!(client);
    const verdict = await toolDecision(turn, "read", input, "op", "commit", handle);
    turn.releaseClaimTransaction!(handle);
    await expect(toolDecision(turn, "read", input, "op", "commit", handle)).rejects.toThrow();
    expect(log).toEqual(["classify-tool", "check-tool", "classify-commit", "check-commit"]);
    expect(verdict?.allowed).toBe(change === "debug");
    if (verdict?.allowed) {
      const observed = record(2);
      expect(observed.metrics.active?.primary.rev).toBe("7");
      expect(observed.metrics.usedLockedVersion).toBe(true);
      expect(observed.metrics.duplicateCount).toBe(0);
    }
  },
);
