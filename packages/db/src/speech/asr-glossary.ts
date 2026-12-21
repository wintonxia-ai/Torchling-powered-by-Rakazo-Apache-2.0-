import { bestEffort } from "@rakazo/logging";
import type { PrismaClient } from "../database/client.js";
import { runAsTenant } from "../database/row-security.js";
import type { AsrGlossaryEntry } from "./apply-asr-glossary.js";
import { applyAsrGlossary, defaultAsrGlossary } from "./apply-asr-glossary.js";

export type { AsrGlossaryEntry };
export { applyAsrGlossary, defaultAsrGlossary };

type Listener = { spaceId: string; userId: string };

export async function readAsrGlossary(prisma: PrismaClient, actor: Listener) {
  return runAsTenant(actor, () =>
    prisma.$transaction(
      async (tx) => {
        const [member] = await tx.$queryRaw<{ org: string; installed: boolean }[]>`
      SELECT set_config('app.org_id',s."organizationId",true) AS org,
        to_regclass('torchling_governance.a_asr_glossary_entries') IS NOT NULL AS installed
      FROM public.space_members m
      JOIN public.spaces s ON s.id=m."spaceId" AND s."organizationId"=m."organizationId"
      WHERE m."userId"=${actor.userId} AND s.id=${actor.spaceId} AND s."deletingAt" IS NULL`;
        if (!member?.installed) return [];
        return tx.$queryRaw<AsrGlossaryEntry[]>`
      SELECT kind, wrong_text, correct_text
      FROM torchling_governance.a_asr_glossary_entries
      WHERE org_id=${member.org} AND (user_id IS NULL OR user_id=${actor.userId})
      ORDER BY user_id NULLS LAST, kind DESC, wrong_text COLLATE "C"
      LIMIT 1000`;
      },
      { maxWait: 250, timeout: 750 },
    ),
  );
}

export async function correctVoiceTranscript(prisma: PrismaClient, actor: Listener, text: string) {
  const entries =
    text.trim() && (await bestEffort("read speech glossary", readAsrGlossary(prisma, actor)));
  return applyAsrGlossary(text, [...(entries || []), ...defaultAsrGlossary()]);
}
