import { randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  Wave5Mechanism,
  Wave5Role,
  Wave5Slot,
} from "../../../../../packages/contracts/src/torchling-wave5-collab.js";
import {
  wave5Mechanisms,
  wave5Roles,
} from "../../../../../packages/contracts/src/torchling-wave5-collab.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, hash } from "../../routes/torchling-work/model.js";
import { loadOrder } from "../../routes/torchling-work/storage.js";
import { taskGate } from "./object-grants.js";

const key = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,58}$/);
export const configSchema = z
  .strictObject({
    mechanism: z.enum(wave5Mechanisms),
    maxParallel: z.int().min(1).max(4),
    maxRounds: z.int().min(1).max(3),
    maxSteps: z.int().min(1).max(64),
    maxDurationSec: z.int().min(30).max(7200),
    frozenMetric: z.string().trim().min(1).max(4000),
    onGapAction: z.enum(["return_to_lead", "list_uncovered", "halt_for_human"]),
    slots: z
      .array(
        z.strictObject({
          slotKey: key,
          role: z.enum(wave5Roles),
          required: z.boolean(),
          dependsOn: z.array(key).max(16),
        }),
      )
      .max(16),
  })
  .superRefine((c, ctx) => {
    const seen = new Set<string>();
    const invalid = () => ctx.addIssue({ code: "custom", message: "无效的分工或轮次" });
    for (const s of c.slots) {
      if (seen.has(s.slotKey) || s.dependsOn.some((dep) => !seen.has(dep))) invalid();
      seen.add(s.slotKey);
    }
    const required = c.slots.filter((s) => s.required).map((s) => s.role);
    if (c.slots.length > c.maxSteps || (c.mechanism !== "single" && !required.length)) invalid();
    if (c.mechanism === "single" && (c.slots.length || c.maxParallel !== 1 || c.maxRounds !== 1))
      invalid();
    if (
      c.mechanism === "04" &&
      (c.maxRounds !== 1 ||
        required.length < 2 ||
        c.slots.some((s) => s.role !== "explorer" || s.dependsOn.length))
    )
      invalid();
    if (
      c.mechanism === "05" &&
      (!required.includes("red") ||
        !required.includes("blue") ||
        c.slots.some((s) => !["red", "blue"].includes(s.role) || s.dependsOn.length))
    )
      invalid();
    if (c.mechanism === "06" && (!required.includes("author") || !required.includes("evaluator")))
      invalid();
  });
export type Config = z.infer<typeof configSchema>;
export function defaultConfig(mechanism: Wave5Mechanism, metric: string): Config {
  const roles: Wave5Role[] =
    mechanism === "04"
      ? ["explorer", "explorer"]
      : mechanism === "05"
        ? ["red", "blue"]
        : mechanism === "06"
          ? ["author", "evaluator"]
          : [];
  return {
    mechanism,
    maxParallel: mechanism === "single" ? 1 : 2,
    maxRounds: mechanism === "06" ? 3 : 1,
    maxSteps: 16,
    maxDurationSec: 600,
    frozenMetric: metric,
    onGapAction: mechanism === "04" ? "list_uncovered" : "halt_for_human",
    slots: roles.map((role, i) => ({
      slotKey: role + "_" + (i + 1),
      role,
      required: true,
      dependsOn: role === "evaluator" ? ["author_1"] : [],
    })),
  };
}
export function legacyRole(role: Wave5Role) {
  if (role === "author") return role;
  if (role === "arbiter" || role === "reviewer") return "reviewer";
  if (role === "verifier" || role === "evaluator") return "verifier";
  return "specialist";
}
export async function newConfig(ctx: Context, id: string, c: Config) {
  const mode =
    c.mechanism === "04"
      ? "seal_then_synthesize"
      : c.mechanism === "05"
        ? "seal_then_exchange"
        : "direct";
  const result = await ctx.tx.query(
    `INSERT INTO torchling_governance.a_w5_collab_configs
 (org,space_id,work_id,mechanism,visibility_mode,max_parallel,max_rounds,max_steps,max_duration_sec,frozen_metric,roles_json,required_slots,on_gap_action)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      ctx.org,
      ctx.spaceId,
      id,
      c.mechanism,
      mode,
      c.maxParallel,
      c.maxRounds,
      c.maxSteps,
      c.maxDurationSec,
      c.frozenMetric,
      JSON.stringify(c.slots),
      JSON.stringify(c.slots.filter((s) => s.required).map((s) => s.slotKey)),
      c.onGapAction,
    ],
  );
  check(result.rowCount === 1);
}
export type Round = {
  id: string;
  work_id: string;
  dispatch_id: string;
  mechanism: Wave5Mechanism;
  round_no: number;
  global_round_seq: number;
  state: string;
  no_improve_streak: number;
  roles_json: Wave5Slot[];
  required_slots: string[];
  visibility_mode: string;
  max_steps: number;
  max_parallel: number;
  max_rounds: number;
  expired: boolean;
  on_gap_action: Config["onGapAction"];
  uncovered_gaps: string[];
};
const projection = `SELECT r.*,c.roles_json,c.required_slots,c.visibility_mode,c.max_steps,c.max_parallel,c.max_rounds,c.on_gap_action,
 clock_timestamp()>min(r0.created_at) OVER()+make_interval(secs=>c.max_duration_sec) AS expired
 FROM torchling_governance.a_w5_collab_rounds r JOIN torchling_governance.a_w5_collab_configs c USING(work_id,org,space_id)
 JOIN torchling_governance.a_w5_collab_rounds r0 ON r0.work_id=r.work_id AND r0.global_round_seq=1
 WHERE r.org=$1 AND r.space_id=$2 AND r.work_id=$3 ORDER BY r.global_round_seq DESC LIMIT 1`;
export async function latestRound(ctx: Context, id: string) {
  return (await ctx.tx.query<Round>(projection, [ctx.org, ctx.spaceId, id])).rows[0];
}
export async function lockRound(ctx: Context, id: string, dispatch?: string) {
  await taskGate(ctx, id);
  const w = await loadOrder(ctx, id, true);
  check(w.creator_id === ctx.userId, 403);
  const round = await latestRound(ctx, id);
  check(round?.state === "active" && (!dispatch || round.dispatch_id === dispatch));
  check(
    (
      await ctx.tx.query(
        "SELECT id FROM torchling_governance.a_w5_collab_rounds WHERE id=$1 AND state='active' FOR UPDATE",
        [round.id],
      )
    ).rowCount === 1,
  );
  return round;
}
export async function startRound(ctx: Context, id: string, dispatch: string) {
  const args = [ctx.org, ctx.spaceId, id];
  const {
    rows: [cfg],
  } = await ctx.tx.query<{
    mechanism: Wave5Mechanism;
    locked_at_dispatch_id: string | null;
    max_rounds: number;
    roles_json: Wave5Slot[];
    frozen_metric: string;
  }>(
    "SELECT mechanism,locked_at_dispatch_id,max_rounds,roles_json,frozen_metric FROM torchling_governance.a_w5_collab_configs WHERE org=$1 AND space_id=$2 AND work_id=$3",
    args,
  );
  if (!cfg || cfg.mechanism === "single") return null;
  if (!cfg.locked_at_dispatch_id)
    check(
      (
        await ctx.tx.query(
          `UPDATE torchling_governance.a_w5_collab_configs SET locked_at_dispatch_id=$4,updated_at=now()
 WHERE org=$1 AND space_id=$2 AND work_id=$3 AND locked_at_dispatch_id IS NULL`,
          [...args, dispatch],
        )
      ).rowCount === 1,
    );
  const prev = await latestRound(ctx, id);
  if (prev?.dispatch_id === dispatch && prev.state === "active") return prev;
  const seq = (prev?.global_round_seq ?? 0) + 1;
  check(
    seq <= cfg.max_rounds &&
      (!prev ||
        (prev.state === "returned_for_revision" && prev.no_improve_streak < 2 && !prev.expired)),
  );
  const inserted = await ctx.tx.query(
    `INSERT INTO torchling_governance.a_w5_collab_rounds(org,space_id,work_id,id,dispatch_id,round_no,global_round_seq,prev_round_id,mechanism,no_improve_streak,opening_streak,state)
 VALUES($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$9,'active')`,
    [
      ...args,
      randomUUID(),
      dispatch,
      seq,
      prev?.id ?? null,
      cfg.mechanism,
      prev?.no_improve_streak ?? 0,
    ],
  );
  check(inserted.rowCount === 1);
  for (const slot of cfg.roles_json)
    await ctx.tx.query(
      `INSERT INTO torchling_governance.a_w5_collab_board_items
 (org,space_id,work_id,id,dispatch_id,round_no,slot_key,title,depends_on_slots,input_version_digest,state)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        ...args,
        randomUUID(),
        dispatch,
        seq,
        slot.slotKey,
        slot.role,
        slot.dependsOn,
        hash(cfg.frozen_metric, slot, seq),
        slot.dependsOn.length ? "blocked" : "ready",
      ],
    );
  return latestRound(ctx, id);
}
export async function closeRound(
  ctx: Context,
  r: Round,
  outcome: "done" | "retry" | "stop",
  score?: number,
) {
  const {
    rows: [prior],
  } = await ctx.tx.query<{ best: number | null }>(
    "SELECT max(metric_score)::float8 best FROM torchling_governance.a_w5_collab_rounds WHERE work_id=$1 AND closed_at IS NOT NULL",
    [r.work_id],
  );
  const improved = outcome === "stop" ? null : score !== undefined && score > (prior?.best ?? 0);
  const streak = improved === null ? r.no_improve_streak : improved ? 0 : r.no_improve_streak + 1;
  const state =
    outcome === "stop"
      ? "halted_no_solution"
      : outcome === "done"
        ? "halted_converged"
        : streak >= 2
          ? "halted_no_improvement"
          : r.global_round_seq >= r.max_rounds
            ? "halted_max_rounds"
            : r.expired
              ? "halted_budget"
              : "returned_for_revision";
  check(
    (
      await ctx.tx.query(
        `UPDATE torchling_governance.a_w5_collab_rounds SET metric_score=$2,improved=$3,no_improve_streak=$4,state=$5,closed_at=clock_timestamp(),
 uncovered_gaps=CASE WHEN mechanism='04' THEN to_jsonb(ARRAY(SELECT key FROM unnest($6::text[]) key
 WHERE NOT EXISTS (SELECT FROM torchling_governance.a_w5_collab_seal_status s WHERE s.work_id=$7 AND s.dispatch_id=$8
 AND s.round_no=$9 AND s.slot_key=key AND s.lock_state='unsealed'))) ELSE uncovered_gaps END
 WHERE id=$1 AND state='active'`,
        [
          r.id,
          score ?? null,
          improved,
          streak,
          state,
          r.required_slots,
          r.work_id,
          r.dispatch_id,
          r.round_no,
        ],
      )
    ).rowCount === 1,
  );
  return state;
}
