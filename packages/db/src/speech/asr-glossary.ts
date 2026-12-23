import { ClientError } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import type { PrismaClient } from "../database/client.js";
import { runAsTenant } from "../database/row-security.js";
import { companyPolicyOrg } from "../spaces/company-policy.js";
import { companyWorkspaceOrg } from "../spaces/company-workspace.js";
import type { AsrGlossaryEntry } from "./apply-asr-glossary.js";
import { applyAsrGlossary, defaultAsrGlossary } from "./apply-asr-glossary.js";

export type { AsrGlossaryEntry };
export { applyAsrGlossary, defaultAsrGlossary };

type Listener = { spaceId: string; userId: string };

export async function readAsrGlossary(prisma: PrismaClient, actor: Listener) {
  if (companyWorkspaceOrg())
    return manageGlossary(prisma, actor, false, ({ org, personal }) =>
      effectiveEntries(org, personal),
    );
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

type Vocabulary = { org: AsrGlossaryEntry[]; personal: AsrGlossaryEntry[] };
type Scope = keyof Vocabulary;
const key = (value: string) => Array.from(value, (c) => c.toLowerCase()).join("");
const limit = 1000;

// Reserve company slots even if an administrator adds terms after a personal import.
// Personal overrides occupy the slot of the company spelling they replace.
export function effectiveEntries(org: AsrGlossaryEntry[], personal: AsrGlossaryEntry[]) {
  const shared = new Set(org.slice(0, limit).map((e) => key(e.wrong_text)));
  let spare = limit - shared.size;
  const overrides = new Set<string>();
  const mine = personal.filter((e) => {
    const k = key(e.wrong_text);
    if (!shared.has(k) && spare-- <= 0) return false;
    overrides.add(k);
    return true;
  });
  return [...mine, ...org.filter((e) => !overrides.has(key(e.wrong_text)))].slice(0, limit);
}

type Save = (entries: AsrGlossaryEntry[], previous?: AsrGlossaryEntry) => Promise<void>;
async function manageGlossary<R>(
  prisma: PrismaClient,
  actor: Listener,
  write: Scope | false,
  run: (data: Vocabulary & { canManage: boolean }, save: Save) => R | Promise<R>,
): Promise<R> {
  return runAsTenant(actor, () =>
    prisma.$transaction(async (tx) => {
      const org = await companyPolicyOrg(tx, actor, write === "org");
      if (!org) throw new ClientError("FORBIDDEN", "仅适用于企业工作区");
      const [member] = await tx.$queryRaw<
        { role: string }[]
      >`SELECT set_config('app.org_id',${org},true),role FROM public.member WHERE "organizationId"=${org} AND "userId"=${actor.userId}`;
      if (!member) throw new ClientError("FORBIDDEN", "企业成员身份失效");
      if (write)
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${org}, 783))`;
      const rows = await tx.$queryRaw<(AsrGlossaryEntry & { personal: boolean })[]>`
      SELECT user_id IS NOT NULL AS personal,kind,wrong_text,correct_text
      FROM torchling_governance.a_asr_glossary_entries WHERE org_id=${org} AND (user_id IS NULL OR user_id=${actor.userId})
      ORDER BY kind DESC,wrong_text COLLATE "C"`;
      const data: Vocabulary = { org: [], personal: [] };
      for (const { personal, ...entry } of rows) data[personal ? "personal" : "org"].push(entry);
      return run(
        { ...data, canManage: ["admin", "owner"].includes(member.role) },
        async (entries, previous) => {
          if (!write) throw new Error("Read only");
          const owner = write === "org" ? null : actor.userId;
          if (!previous) {
            await tx.$executeRaw`INSERT INTO torchling_governance.a_asr_glossary_entries(org_id,user_id,kind,wrong_text,correct_text)
          SELECT ${org},${owner}::text,kind,wrong_text,correct_text FROM jsonb_to_recordset(${JSON.stringify(entries)}::jsonb) AS x(kind text,wrong_text text,correct_text text)`;
          } else {
            const count = !entries.length
              ? await tx.$executeRaw`DELETE FROM torchling_governance.a_asr_glossary_entries WHERE org_id=${org} AND user_id IS NOT DISTINCT FROM ${owner}::text
          AND wrong_text=${previous.wrong_text} AND correct_text=${previous.correct_text} AND kind=${previous.kind}`
              : await tx.$executeRaw`UPDATE torchling_governance.a_asr_glossary_entries SET wrong_text=${entries[0]!.wrong_text},correct_text=${entries[0]!.correct_text},kind=${entries[0]!.kind}
          WHERE org_id=${org} AND user_id IS NOT DISTINCT FROM ${owner}::text AND wrong_text=${previous.wrong_text} AND correct_text=${previous.correct_text} AND kind=${previous.kind}`;
            if (count !== 1) throw new ClientError("CONFLICT", "词条已变更，请刷新后重试");
          }
        },
      );
    }),
  );
}

export function listGlossary(prisma: PrismaClient, actor: Listener) {
  return manageGlossary(prisma, actor, false, (data) => ({
    ...data,
    inactive: Math.max(
      0,
      new Set([...data.org, ...data.personal].map((e) => key(e.wrong_text))).size - limit,
    ),
  }));
}

export function validateEntry(entry: AsrGlossaryEntry) {
  for (const text of [entry.wrong_text, entry.correct_text]) {
    if (
      !text.trim() ||
      text !== text.trim() ||
      Array.from(text).length > 80 ||
      /\p{Cc}|\p{Cs}/u.test(text)
    )
      return "每项限 1–80 字，不含首尾空格和控制字符";
  }
  if (entry.kind !== "pin" && entry.kind !== "misheard") return "类型须为 pin 或 misheard";
  if (entry.kind === "misheard" && entry.wrong_text === entry.correct_text)
    return "同值词请选择保护";
}

type Change =
  | { scope: Scope; previous: AsrGlossaryEntry; entry?: AsrGlossaryEntry }
  | { scope: Scope; entry: AsrGlossaryEntry; previous?: AsrGlossaryEntry };
export function changeGlossary(prisma: PrismaClient, actor: Listener, change: Change) {
  const { scope, entry, previous } = change;
  return manageGlossary(prisma, actor, scope, async (data, save) => {
    if (entry) {
      const issue = validateEntry(entry);
      if (issue) throw new ClientError("BAD_REQUEST", issue);
      const existing = data[scope].filter((e) => e.wrong_text !== previous?.wrong_text);
      if (existing.some((e) => key(e.wrong_text) === key(entry.wrong_text)))
        throw new ClientError("CONFLICT", "同一词表中已有此误写");
      if (
        existing.length >= limit ||
        (scope === "personal" &&
          new Set([...data.org, ...existing, entry].map((e) => key(e.wrong_text))).size > limit)
      )
        throw new ClientError("CONFLICT", "已达 1000 条生效上限，请先精简词表");
    }
    await save(entry ? [entry] : [], previous);
    return { count: 1 };
  });
}
export function importGlossary(
  prisma: PrismaClient,
  actor: Listener,
  input: { scope: Scope; content: string; commit: boolean },
) {
  return manageGlossary(prisma, actor, input.scope, async (data, save) => {
    const { entries, issues } = preflightGlossary(data, input.scope, input.content);
    const committed = input.commit && !issues.length;
    if (committed) await save(entries);
    return { issues, count: entries.length, committed };
  });
}

export function preflightGlossary(data: Vocabulary, scope: Scope, content: string) {
  const seen = new Set(data[scope].map((e) => key(e.wrong_text)));
  const union = new Set([...seen, ...data.org.map((e) => key(e.wrong_text))]);
  const issues: { line: number; message: string }[] = [];
  const entries: AsrGlossaryEntry[] = [];
  const lines = content.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) continue;
    const fields = line.split(/[,\t，]/).map((field) => field.trim());
    const [
      wrong_text = "",
      correct_text = wrong_text,
      kind = fields.length === 1 ? "pin" : "misheard",
    ] = fields;
    const entry = { wrong_text, correct_text, kind: kind as AsrGlossaryEntry["kind"] };
    const k = key(wrong_text);
    const error =
      fields.length > 3 || /\p{Cc}/u.test(line.replaceAll("\t", ""))
        ? "格式错误"
        : (validateEntry(entry) ?? (seen.has(k) ? "词条冲突或重复" : undefined));
    seen.add(k);
    union.add(k);
    if (error || union.size > limit)
      issues.push({ line: i + 1, message: error ?? "合计超过 1000 条生效上限" });
    else entries.push(entry);
    if (issues.length >= 50) break;
  }
  if (!entries.length && !issues.length) issues.push({ line: 1, message: "请粘贴词条" });
  return { entries, issues };
}
