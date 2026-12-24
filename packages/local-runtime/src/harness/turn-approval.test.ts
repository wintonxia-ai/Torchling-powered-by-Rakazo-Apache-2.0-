import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { realpathSync } from "node:fs";
import type { WriteGrant, WriteMode } from "@rakazo/contracts/stage-a";
import { approvalPreimage, decisionPreimage, StepRequestSchema } from "@rakazo/contracts/stage-a";
import { expect, it, vi } from "vitest";
import { deferred } from "../../../core/src/primitives/async.test-support.js";
import { command, live } from "../queue/fixtures.js";
import type { Frame } from "../transport/protocol.js";
import { digest, dispatchIdentity } from "../transport/protocol.js";
import type { Harness } from "./session.js";
import { Turn } from "./turn.js";

const keys = generateKeyPairSync("ed25519");
function setup(mode: WriteMode, change = false) {
  const cwd = realpathSync.native(process.cwd()),
    rootRef = digest("worktree"),
    expiresAt = new Date(Date.now() + 90000).toISOString();
  const grant: WriteGrant = {
    orgId: "o",
    spaceId: "s",
    userId: "u",
    botId: "b",
    rootRef,
    runtimeVersion: "3.0.9",
    expiresAt,
    mode,
    workId: "w",
    writeVersion: 1,
    baseCommit: "b".repeat(40),
    policyDigest: digest("rules"),
    policy: { policyEpoch: "1", policyDigest: digest("rules") },
    admissionDigest: digest("admission"),
    bindingProof: digest("binding"),
    budget: { maxCount: 2, maxBytes: 12 },
    isolation: {
      mode,
      agentId: "codex",
      binaryVersion: "1",
      deviceId: "dev",
      protocolVersion: "app-server/stdio",
      runtimeVersion: "3.0.9",
      worktreeRef: digest("tmp"),
      sourceRootRef: rootRef,
      proofDigest: digest("proof"),
      baseCommit: "b".repeat(40),
      jobVerified: true,
      sourceReadOnly: true,
      sandboxVerified: true,
      expiresAt,
    },
  };
  const profile = {
    deviceId: "dev",
    agentId: "codex",
    modelId: "model",
    permissionMode: mode,
    reasoningEffort: "default",
  } as const;
  const lease = { ...live, installationId: "dev", accountRef: "u", expiresAt };
  const identity = dispatchIdentity(command({ profile, grant, lease }));
  lease.scopeDigest = digest(identity);
  const step = StepRequestSchema.parse({
    layers: [
      "local",
      "b",
      null,
      { goal: "w", constraints: [], procedure: mode, evidence: [] },
      [],
      [],
      [],
      [{ source: "conversation", trust: "untrusted", body: "test" }],
    ],
    tools: [],
  });
  const frame = command({
    profile,
    grant,
    lease,
    step,
    harnessEnvelopeV1: {
      version: 1,
      alg: "Ed25519",
      kid: "test",
      nonce: randomUUID(),
      issuedAt: new Date().toISOString(),
      expiresAt,
      connectionId: "cx",
      protocolVersion: "app-server/stdio",
      admissionDigest: grant.admissionDigest,
      scopeDigest: lease.scopeDigest,
      inputDigest: digest(step.layers[7]),
      historyDigest: digest([]),
      dimensions: { d1: "a", d2: "b", d3: "c", d4: "", basisDigest: digest("basis") },
      signature: "a".repeat(86),
    },
  });
  const wait = deferred<void>();
  const answer = vi.fn(() => wait.resolve());
  const api: Harness = {
    probe: async () => ({ enabled: true }),
    open: async () => "t",
    prompt: async () => ({ threadId: "t", turnId: "turn" }),
    async *events() {
      const ids = { threadId: "t", turnId: "turn" };
      yield {
        ...ids,
        kind: "permission",
        effect: "file",
        itemId: "i",
        rpcId: "rpc",
        requestDigest: digest("request"),
        path: "review.txt",
      };
      await wait.promise;
      yield { ...ids, kind: "terminal", status: "completed" };
    },
    respondPermission: answer,
    close: async () => ({}),
    cancel: vi.fn(),
    resume: vi.fn(),
  };
  const turn = new Turn(api);
  const auth = {
    workspace: cwd,
    rootRef,
    workId: "w",
    fence: lease.fence,
    expiresAt,
    write: true,
    isolationVerified: true,
    approvalVerified: true,
    readOnlyVerified: false,
    isolation: grant.isolation,
    isolationDigest: digest("job"),
    approvalPublicKey: keys.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  };
  const context = {
    cwd,
    identity,
    profile,
    authorization: auth,
    model: "model",
    input: "test",
    developerInstructions: "test",
    lock: "l",
    process: "p",
    cursor: "0",
  };
  const request = deferred<Frame<"approval">>();
  let calls = 0;
  const revalidate = vi.fn(async () => true);
  const callbacks = {
    request: request.resolve,
    guard: vi.fn(),
    checkpoint: vi.fn(),
    repositoryCheck: vi.fn(),
    revalidate,
    inspect: async () => ({
      target: { id: digest("file"), digest: digest("before"), rev: "1" },
      count: 1,
      bytes: 4,
      path: "review.txt",
      worktreeRef: digest("tmp"),
      change: { added: 1, removed: 0 },
      contentDigest: digest(change && calls++ ? "after" : "before"),
      reversible: true,
    }),
  };
  return { turn, context, callbacks, frame, auth, answer, request, revalidate };
}
it.each(["approve_writes", "workspace_write_approved"] as const)(
  "binds %s to the temporary root and consumes one signed decision",
  async (mode) => {
    const t = setup(mode);
    const run = t.turn.run(t.frame, t.context, t.callbacks);
    const req = await Promise.race([
      t.request.promise,
      run.then(() => {
        throw Error("missing approval");
      }),
    ]);
    const body = { ...req, decision: "allow" as const },
      kid = "test",
      permitUntil = new Date(Date.now() + 4000).toISOString();
    const signature = sign(
      null,
      approvalPreimage(digest({ body, kid, permitUntil })),
      keys.privateKey,
    ).toString("base64url");
    const allowed = {
      ...body,
      authorization: {
        kid,
        permitUntil,
        signature,
        detached: sign(
          null,
          decisionPreimage(digest({ answer: body, isolationDigest: body.write!.isolationDigest })),
          keys.privateKey,
        ).toString("base64url"),
      },
    };
    expect(() =>
      t.turn.decide({ ...allowed, write: { ...req.write!, policyEpoch: "2" } }),
    ).toThrow();
    await t.turn.decide(allowed);
    expect(() => t.turn.decide(allowed)).toThrow();
    expect(t.answer).toHaveBeenCalledWith("rpc", true);
    expect(t.revalidate).toHaveBeenLastCalledWith(t.frame, allowed);
    await run;
  },
  15000,
);
it("never approves a changed file", async () => {
  const t = setup("approve_writes", true),
    run = t.turn.run(t.frame, t.context, t.callbacks);
  const req = await Promise.race([
    t.request.promise,
    run.then(() => {
      throw Error("missing approval");
    }),
  ]);
  const body = { ...req, decision: "allow" as const },
    kid = "test",
    permitUntil = new Date(Date.now() + 4000).toISOString();
  const signature = sign(
    null,
    approvalPreimage(digest({ body, kid, permitUntil })),
    keys.privateKey,
  ).toString("base64url");
  await t.turn.decide({
    ...body,
    authorization: {
      kid,
      permitUntil,
      signature,
      detached: sign(
        null,
        decisionPreimage(digest({ answer: body, isolationDigest: body.write!.isolationDigest })),
        keys.privateKey,
      ).toString("base64url"),
    },
  });
  expect(t.answer).toHaveBeenCalledWith("rpc", false);
  await run;
}, 15000);
it("refuses a missing or substituted worktree before opening a session", async () => {
  const t = setup("approve_writes");
  t.auth.rootRef = digest("other");
  await expect(t.turn.run(t.frame, t.context, t.callbacks)).rejects.toThrow("authority");
  expect(t.revalidate).not.toHaveBeenCalled();
});
