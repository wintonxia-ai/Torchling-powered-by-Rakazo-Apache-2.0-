import { randomUUID } from "node:crypto";
import { renameSkillInRoutines } from "@rakazo/adapters";
import type { Scope } from "@rakazo/contracts/stage-a";
import type { Pool } from "@rakazo/db";
import { append, drift, equipped, evolutionTeam, proposalInputs } from "@rakazo/db/stage-a";
import { z } from "zod";
import { resolveSkillContent } from "../../../bots/agent-skills.js";
import { transact } from "../../../torchling/stage-a-composition/status.js";
import type { Apply, Prepared } from "./schemas.js";

// The skill ID is rendered in the stable position prefix, where UUIDs are forbidden.
export const newSkillId = () => "evo" + randomUUID().replaceAll("-", "");

export function prepareSkill(c: Apply): Prepared {
  const { s, db, plan, tx, row } = c;
  const { result } = plan;
  if (!("skill" in result) || result.diff.kind !== "skill") throw drift();
  const {
    skill: { old, previous, origin, content },
    diff,
  } = result;
  const input = proposalInputs.skill.parse(row.payload_json);
  if (resolveSkillContent({ ...input, prior: old }).content !== content) throw drift();
  const skillId = old?.id ?? newSkillId();
  const botIds = diff.targetBots
    .filter((b) => b.effect === "mount" || b.effect === "remount")
    .map((b) => b.botId);
  const version = diff.afterDigest;
  return {
    resultRef: "skill:" + skillId,
    rollbackRevision: old?.digest ?? null,
    rollbackSnapshot: { skill: old ?? null, bindings: previous, addedSpaces: diff.addedSpaces },
    readback: {
      skillId,
      afterDigest: version,
      botIds,
      privateOnly: input.availabilityScope === "private_only",
      scopeAfter: diff.scopeAfter,
    },
    async publish() {
      const written = old
        ? await db.query(
            `UPDATE public.agent_skills SET name=$1,description=$2,content=$3,"updatedAt"=clock_timestamp()
 WHERE id=$4 AND "userId"=$5 AND "spaceId"=$6 AND encode(sha256(convert_to(content,'UTF8')),'hex')=$7 RETURNING id`,
            [input.name, input.description, content, skillId, s.userId, origin, old.digest],
          )
        : await db.query(
            `INSERT INTO public.agent_skills(id,"userId","spaceId",name,description,content,source,"allSpaces","updatedAt")
 VALUES($1,$2,$3,$4,$5,$6,'user',false,clock_timestamp()) RETURNING id`,
            [skillId, s.userId, origin, input.name, input.description, content],
          );
      if (written.rowCount !== 1) throw drift();
      if (old && old.name !== input.name)
        await renameSkillInRoutines(
          tx,
          { userId: s.userId, spaceIds: diff.scopeBefore },
          skillId,
          old.name,
          input.name,
        );
      for (const space of diff.addedSpaces) {
        if (space !== s.spaceId) throw drift();
        await db.query(
          'INSERT INTO public.agent_skill_spaces("skillId","userId","spaceId") VALUES($1,$2,$3)',
          [skillId, s.userId, space],
        );
      }
      for (const bot of botIds) {
        const prior = previous.find((x) => x.bot === bot);
        const args = [s.orgId, s.spaceId, s.userId, bot];
        const params = prior?.params ?? {};
        if (origin !== s.spaceId) {
          const stream = "shared-skills:" + bot;
          const current = (
            await db.query(
              `SELECT coalesce(max(rev_after),0)::int AS n FROM torchling_governance.a_event
 WHERE org=$1 AND space_id=$2 AND actor=$3 AND stream_id=$4 AND kind='shared-skill'`,
              [...args.slice(0, 3), stream],
            )
          ).rows[0]!;
          let revision = Number(current.n);
          for (const state of prior ? ["unbound", "enabled"] : ["enabled"]) {
            const digest = state === "unbound" ? prior!.version : version;
            await append(
              db,
              s,
              stream,
              randomUUID(),
              "shared-skill",
              { id: skillId, rev: String(++revision), digest },
              JSON.stringify({ state, paramOverrides: params }),
            );
          }
          continue;
        }
        const current = (
          await db.query(
            `SELECT coalesce(max(revision),0)::int AS n FROM torchling_governance.bot_skill_bindings WHERE org=$1 AND space_id=$2 AND user_id=$3 AND bot_id=$4`,
            args,
          )
        ).rows[0]!;
        let revision = Number(current.n);
        for (const action of prior ? ["unbind", "mount"] : ["mount"]) {
          const digest = action === "unbind" ? prior!.version : version;
          const bound = await db.query(
            `INSERT INTO torchling_governance.bot_skill_bindings AS old
 (org,space_id,user_id,bot_id,skill,version,source_kind,bind_kind,state,revision,param_overrides)
 VALUES($1,$2,$3,$4,$5,$6,'custom','direct',$7,$8::int,$9::jsonb)
 ON CONFLICT(org,space_id,bot_id,skill) DO UPDATE SET version=excluded.version,state=excluded.state,revision=excluded.revision,updated_at=clock_timestamp()
 WHERE old.user_id=excluded.user_id AND old.bind_kind='direct' AND old.source_kind='custom'
 AND ((excluded.state='unbound' AND old.revision=$10::int AND old.version=excluded.version) OR (excluded.state='enabled' AND old.state='unbound')) RETURNING revision`,
            [
              ...args,
              skillId,
              digest,
              action === "unbind" ? "unbound" : "enabled",
              ++revision,
              JSON.stringify(params),
              prior?.revision ?? 0,
            ],
          );
          if (bound.rowCount !== 1) throw drift();
          await db.query(
            `INSERT INTO torchling_governance.bot_skill_events(org,space_id,actor_id,bot_id,skill,version,action,revision) VALUES($1,$2,$3,$4,$5,$6,$7,$8::int)`,
            [...args, skillId, digest, action, revision],
          );
        }
        await append(db, s, "skill-bindings:" + bot, randomUUID(), "skill-binding-changed", {
          id: bot,
          rev: String(revision),
          digest: version,
        });
      }
    },
  };
}
const receipt = z.object({
  skillId: z.string(),
  afterDigest: z.string(),
  botIds: z.array(z.string()),
});
export async function verifyCommitted(read: () => Promise<boolean>) {
  try {
    if (await read()) return { readbackStatus: "verified" as const };
  } catch {
    /* The commit is durable. Never re-enter the mutation path. */
  }
  return {
    readbackStatus: "unverified_after_commit" as const,
    readbackDetail: { message: "已提交，生效未核实", retryReadOnly: true as const },
  };
}
export function skillReadback(pool: Pool, s: Scope, sessionId: string, readback: unknown) {
  return verifyCommitted(async () => {
    const { skillId, afterDigest, botIds } = receipt.parse(readback);
    return transact(pool, s, async (db) => {
      await db.query("SET LOCAL statement_timeout='4s'");
      const team = await evolutionTeam(db, s, { sessionId });
      if (team.revoked || team.leader !== s.botId || team.thread !== s.threadId) return false;
      if (!botIds.length)
        return (
          (
            await db.query(
              `SELECT 1 FROM public.agent_skills WHERE id=$1 AND "userId"=$2 AND encode(sha256(convert_to(content,'UTF8')),'hex')=$3`,
              [skillId, s.userId, afterDigest],
            )
          ).rowCount === 1
        );
      for (const botId of botIds) {
        const list = await equipped(db, { ...s, botId });
        if (!list.some((x) => x.skill === skillId && x.version === afterDigest)) return false;
      }
      return true;
    });
  });
}
