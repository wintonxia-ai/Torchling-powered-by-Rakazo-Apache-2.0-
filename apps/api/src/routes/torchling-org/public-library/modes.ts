import type { Scope } from "@rakazo/contracts/stage-a";
import { PersonalitySixDimsSchema, RefSchema } from "@rakazo/contracts/stage-a";
import type { EvolutionDB } from "@rakazo/db/stage-a";
import { bindSchedule } from "@rakazo/db/stage-a";
import { transactionAdapter } from "../../stage-a/evolution/schemas.js";
import { reject } from "../../torchling-customer/http.js";
import { digest, source } from "./data.js";
import type { ApplyContext } from "./receipts.js";
import { bind } from "./receipts.js";
import type { Persona, Ref } from "./schema.js";
import { mode, persona } from "./schema.js";

export function presets(p: Persona, revision: number) {
  return mode.options.map((name, index) => {
    const dims = PersonalitySixDimsSchema.parse(
      Object.fromEntries(source.axes.map((key, i) => [key, p.modes[name][i]])),
    );
    const id = "public-mode/" + p.id + "/" + index;
    return {
      name,
      dims,
      source: RefSchema.parse({
        id,
        rev: String(revision),
        digest: digest([source.edition, revision, p, name, dims]),
      }),
    };
  });
}
export async function boundPresets(db: EvolutionDB, s: Scope) {
  if (
    !(
      await db.query(
        "SELECT to_regclass('torchling_governance.public_library_bindings') IS NOT NULL AS installed",
      )
    ).rows[0]?.installed
  )
    return;
  const row = (
    await db.query(
      `SELECT payload_snapshot,snapshot_digest,template_ref FROM torchling_governance.public_library_bindings
 WHERE org=$1 AND space=$2 AND owner_id=$3 AND object_kind='bot' AND object_id=$4 AND slot='persona' ORDER BY revision DESC LIMIT 1`,
      [s.orgId, s.spaceId, s.userId, s.botId],
    )
  ).rows[0];
  if (!row) return;
  if (digest(row.payload_snapshot) !== row.snapshot_digest) reject("CONFLICT");
  return presets(persona.parse(row.payload_snapshot), row.template_ref.revision);
}
export async function initializeMode(
  c: ApplyContext,
  space: string,
  bot: string,
  p: Persona,
  selected: string,
  ref: Ref,
) {
  const db = transactionAdapter(c.tx);
  const old = (
    await db.query(
      "SELECT current_setting('app.bot_id',true) bot,current_setting('app.thread_id',true) thread",
    )
  ).rows[0]!;
  const repo = await bindSchedule(db, {
    orgId: c.org,
    spaceId: space,
    userId: c.session.actor.userId,
    botId: bot,
    threadId: "mode",
    channel: "native",
  });
  const preset = presets(p, ref.revision).find((x) => x.name === selected);
  if (!preset || (await repo.currentMode())) reject("CONFLICT");
  await repo.appendMode(preset.dims, preset.source, "0");
  await bind(c, space, "bot", bot, "persona", ref, p);
  await db.query("SELECT set_config('app.bot_id',$1,true),set_config('app.thread_id',$2,true)", [
    old.bot ?? "",
    old.thread ?? "",
  ]);
}
