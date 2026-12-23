import type { AccessFacts } from "@rakazo/db";
import { expect, it } from "vitest";
import { approvalDigest, checkAction } from "./check-action.js";
import {
  action,
  body,
  entry,
  expiry,
  facts,
  grant,
  limit,
  ref,
  scope,
  subject,
} from "./fixture.js";
import { PositionCache } from "./position.prompt.js";

const e = action("write");
const allow = (edits: Partial<AccessFacts> = {}) =>
  checkAction(subject, e, { ...facts(e), ...edits }).allowed;
it("separates governance, deployment, step owner, appointment and publication", () => {
  expect(allow({ membership: "owner", governance: "enterprise" })).toBe(true);
  expect(allow({ membership: "admin", governance: "deploy" })).toBe(false);
  expect(allow({ membership: "admin", governance: "project", leads: ["other"] })).toBe(false);
  expect(allow({ governance: "project", leads: [scope.userId] })).toBe(true);
  expect(allow({ governance: "project", leads: [scope.userId, "other"] })).toBe(false);
  expect(
    allow({ governance: "publishSkill", designated: scope.userId, applicant: scope.userId }),
  ).toBe(false);
  expect(
    allow({ governance: "appointment", applicant: "user", summer: scope.userId, recused: false }),
  ).toBe(true);
  expect(
    allow({ governance: "appointment", applicant: "user", summer: scope.userId, recused: true }),
  ).toBe(false);
  expect(allow({ governance: "accept", designated: scope.userId, currentStep: "later" })).toBe(
    false,
  );
  expect(allow({ governance: "accept", designated: scope.userId, currentStep: "step" })).toBe(true);
  expect(allow({ governance: "coordinate", coordinator: "other" })).toBe(false);
});
it("separates recipients, periods, threads and revocation domains", () => {
  expect(allow({ owner: "other" })).toBe(false);
  expect(allow({ space: "project", member: false })).toBe(false);
  expect(allow({ space: "public", audience: false })).toBe(false);
  expect(allow({ space: "ai", participant: false })).toBe(false);
  expect(allow({ eventSeq: "12", periods: [{ from: "1", until: "10" }, { from: "14" }] })).toBe(
    false,
  );
  expect(allow({ eventSeq: "14", periods: [{ from: "14" }] })).toBe(true);
  expect(allow({ scope: { ...scope, threadId: "other" } })).toBe(false);
  expect(allow({ domain: "debug", access: ["service", "supervise", "write"] })).toBe(false);
  expect(allow({ revoked: ["execution"] })).toBe(false);
  expect(allow({ revoked: ["debug"] })).toBe(true);
  for (const name of [
    "read",
    "chat",
    "profile",
    "spec",
    "disable",
    "archive",
    "notify",
    "search",
    "cache",
    "backfill",
  ]) {
    const op = action(name);
    expect(
      checkAction(subject, op, { ...facts(op), domain: "conversation", revoked: ["conversation"] })
        .allowed,
    ).toBe(false);
  }
});
it("intersects delegation grants and never takes permissions from auxiliary jobs", async () => {
  const f = facts(e);
  for (const source of ["person", "bot"])
    expect(allow({ grants: f.grants.filter((g) => g.source !== source) })).toBe(false);
  for (const source of ["directory", "engine", "data", "skill"] as const) {
    const g = grant(source, "grant", e);
    expect(allow({ dependencies: [g], grants: [...f.grants, g] })).toBe(true);
    expect(allow({ dependencies: [g] })).toBe(false);
  }
  const position = await new PositionCache().resolve(
    scope,
    [entry("A"), entry("B", "7", false)],
    { required: true, aux: [{ role: "B", dutyIds: ["review"] }] },
    "zh",
    limit,
    async (r) => body(r.id),
  );
  const c = { ...subject, position, actorMode: "position" as const };
  f.actorMode = "position";
  f.grants = f.grants.filter((g) => g.source !== "person");
  expect(checkAction(c, e, f).allowed).toBe(true);
  f.grants = f.grants.map((g) => (g.source === "position" ? { ...g, subject: "office-B" } : g));
  expect(checkAction(c, e, f).allowed).toBe(false);
  expect(checkAction(subject, e, f).allowed).toBe(false);
  const disk = action("disk.delegate");
  expect(checkAction(subject, disk, facts(disk)).allowed).toBe(false);
});
it("stops after failed layers and composes once, preserving mandatory confirmations", () => {
  const f = facts(e);
  f.confirmation.review = "ask";
  expect(checkAction(subject, e, f).decision).toBe("confirm");
  f.confirmation.exempt = true;
  expect(checkAction(subject, e, f).decision).toBe("confirm");
  f.space = "public";
  expect(checkAction(subject, e, f).decision).toBe("allow");
  f.confirmation.required = ["B11", "collaboration"];
  expect(checkAction(subject, e, f).decision).toBe("confirm");
  f.prohibited = true;
  expect(checkAction(subject, e, f).layers.map((l) => l.result)).toEqual([
    "deny",
    "skipped",
    "skipped",
    "skipped",
  ]);
  f.prohibited = false;
  f.confirmation.required = [];
  f.space = "private";
  f.confirmation.enterprise = "run_all";
  f.confirmation.personal = "auto_review";
  expect(checkAction(subject, e, f).decision).toBe("confirm");
  f.confirmation.personal = "inherit";
  expect(checkAction(subject, e, f).decision).toBe("allow");
  f.confirmation.ask = true;
  expect(checkAction(subject, e, f).decision).toBe("confirm");
});
it("expires approvals on binding, request, policy, argument or decision changes", () => {
  const op = { ...e, approvalId: "receipt" },
    f = facts(op),
    binding = ref("device");
  f.terminal = true;
  const engine = grant("engine", "local", op);
  f.dependencies = [engine];
  f.grants = [...f.grants, engine];
  f.currentBinding = binding;
  f.confirmation.terminalRule = "ask";
  f.grants = [
    ...f.grants,
    grant("device", binding.id, { ...e, action: "execute", target: binding }),
  ];
  const c = { ...subject, binding };
  const r = {
    id: "receipt",
    state: "approved" as const,
    decider: "reviewer",
    validUntil: expiry,
    digest: approvalDigest(c, op, f),
  };
  f.confirmation.receipt = r;
  expect(checkAction(c, op, f).allowed).toBe(true);
  expect(checkAction(subject, op, f).allowed).toBe(false);
  expect(checkAction(c, op, { ...f, currentBinding: ref("other") }).allowed).toBe(false);
  expect(checkAction(c, op, { ...f, policyRev: "2" }).allowed).toBe(false);
  const changed = { ...op, bytes: 30 };
  expect(checkAction(c, changed, { ...f, classification: changed }).allowed).toBe(false);
  for (const state of ["denied", "timeout", "revoked", "pending"] as const) {
    f.confirmation.receipt = { ...r, state };
    expect(checkAction(c, op, f).allowed).toBe(false);
  }
  f.confirmation.receipt = { ...r, validUntil: "2020-12-03T00:00:00.000Z" };
  expect(checkAction(c, op, f).allowed).toBe(false);
});

it.each(["private", "ai"] as const)(
  "never waives enterprise Auto for personal run_all in %s",
  (space) => {
    const f = facts(e);
    f.space = space;
    Object.assign(f.confirmation, {
      review: "ask",
      personal: "run_all",
      enterprise: "auto_review",
      personalExempt: true,
    });
    expect(checkAction(subject, e, f).decision).toBe("confirm");
    f.confirmation.enterprise = "run_all";
    expect(checkAction(subject, e, f).decision).toBe("allow");
    f.confirmation.review = "deny";
    expect(checkAction(subject, e, f).decision).toBe("deny");
  },
);
it("requires all three waivers and never lets a terminal allow override Auto", () => {
  const f = facts(e),
    binding = ref("device");
  f.terminal = true;
  const engine = grant("engine", "local", e);
  f.dependencies = [engine];
  f.grants = [
    ...f.grants,
    engine,
    grant("device", binding.id, { ...e, action: "execute", target: binding }),
  ];
  f.currentBinding = binding;
  Object.assign(f.confirmation, {
    terminalRule: "allow",
    review: "ask",
    personal: "run_all",
    enterprise: "auto_review",
  });
  const ctx = { ...subject, binding };
  expect(checkAction(ctx, e, f).decision).toBe("confirm");
  f.confirmation.enterprise = "run_all";
  expect(checkAction(ctx, e, f).decision).toBe("allow");
  f.confirmation.terminalRule = "review";
  expect(checkAction(ctx, e, f).decision).toBe("confirm");
  f.confirmation.terminalRule = "ask";
  f.confirmation.review = "safe";
  expect(checkAction(ctx, e, f).decision).toBe("confirm");
});
