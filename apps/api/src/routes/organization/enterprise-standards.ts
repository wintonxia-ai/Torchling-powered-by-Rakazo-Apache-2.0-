import type { Actor } from "@rakazo/contracts";
import {
  normalizePolicyText,
  policyTuning,
  policyTuningFromRules,
} from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { companyPolicyOrg, companyWorkspaceOrg } from "@rakazo/db";
import {
  EvolutionError,
  nextEnterpriseStandardVersion,
  sanitizeEnterpriseStandardTitle,
} from "@rakazo/db/stage-a";
import type { Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { checkTemplate, templateRef } from "../torchling-org/template-source.js";
import { bindCompany, mountIndustryProfile } from "./industry-profile.js";
import { compilePublishedPolicy } from "./policy-publish.js";

const path = "/api/v1/torchling/enterprise-standards";
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes("\0"));
const submission = z.union([
  z.strictObject({
    baseRevision: z.number().int().positive().max(2147483647),
    enabled: z.boolean(),
  }),
  z.strictObject({
    templateRef: templateRef.optional(),
    title: text(120).default("企业规范").transform(sanitizeEnterpriseStandardTitle),
    scope: text(500).default("全企业私人和公共 Bot"),
    baseRevision: z.number().int().nonnegative().max(2147483646),
    version: text(64).optional(),
    content: text(32000).transform(normalizePolicyText),
    tuning: policyTuning.optional(),
  }),
]);

type Publication = {
  enabled: boolean;
  title: string;
  scope: string;
  revision: number;
  version: string;
  content: string;
  publisher: string;
  publishedAt: string;
};

export function mountEnterpriseStandards(
  app: Hono,
  prisma: PrismaClient,
  origin: string,
  sessionFor: (request: Request) => Promise<{ actor: Actor } | null>,
) {
  if (!companyWorkspaceOrg()) return;
  mountIndustryProfile(app, prisma, origin, sessionFor);
  app.use(path, requestBodyLimit(256000));
  app.on(["GET", "POST"], path, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请先登录炬灵" }, 401);
    const actor = session.actor;
    const management = c.req.query("manage") === "1";
    const requested = c.req.query("revision");
    const revision = requested === undefined ? null : Number(requested);
    if (
      requested !== undefined &&
      (!/^[1-9]\d{0,9}$/.test(requested) || Number(requested) > 2147483647)
    )
      return c.json({ error: "版本序号无效" }, 400);

    let draft: z.infer<typeof submission> | undefined;
    if (c.req.method === "POST") {
      if (c.req.header("origin") !== origin) return c.json({ error: "发布来源无效" }, 403);
      if (c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json")
        return c.json({ error: "请提交 JSON 格式的企业规范" }, 415);
      const body = parseJson(await c.req.text());
      const parsed = submission.safeParse(body);
      if (
        !parsed.success &&
        body &&
        typeof body === "object" &&
        "tuning" in body &&
        !policyTuning.safeParse(body.tuning).success
      )
        return c.json({ error: "HCL-003 · 请检查阈值和叠加选项", code: "HCL-003" }, 400);
      if (!parsed.success || revision !== null)
        return c.json({ error: "HCL-001/003 · 请检查版本号、规范正文及阈值" }, 400);
      draft = parsed.data;
    }

    try {
      const result = await prisma.$transaction(async (tx) => {
        const org = await companyPolicyOrg(
          tx,
          actor,
          Boolean(draft) || revision !== null || management,
        );
        if (!org) throw new ClientError("NOT_FOUND", "当前环境未启用企业规范");
        await bindCompany(tx, org, actor);
        if (draft && "templateRef" in draft) await checkTemplate(tx, draft.templateRef, "norms");
        if (!draft) {
          const rows = await tx.$queryRaw<(Publication & { rules: unknown })[]>`
            SELECT revision, version, title, scope, enabled, content, publisher, CASE WHEN origin='enterprise_custom' THEN compiled_rules END AS rules, to_char(published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "publishedAt"
            FROM torchling_governance.enterprise_standard_versions
            WHERE org=${org} AND (${revision}::int IS NULL OR revision=${revision}::int)
            ORDER BY revision DESC LIMIT 1`;
          if (revision !== null && !rows.length)
            throw new ClientError("NOT_FOUND", "找不到这个历史版本");
          const latest =
            rows.map(({ rules, ...item }) => ({
              ...item,
              tuning: rules ? policyTuningFromRules(rules) : null,
            }))[0] ?? null;
          const history =
            management && latest && revision === null
              ? await tx.$queryRaw<{ revision: number; title: string; version: string }[]>`
            SELECT revision,title,version FROM torchling_governance.enterprise_standard_versions
            WHERE org=${org} AND revision < ${latest.revision}::int ORDER BY revision DESC`
              : [];
          return {
            publication: management || revision !== null || latest?.enabled ? latest : null,
            history,
          };
        }
        // Serialize even the first publication, when there is no previous version row to lock.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('enterprise-standards:' || ${org},0))`;
        await tx.$queryRaw`SELECT id FROM public.organization WHERE id=${org} FOR NO KEY UPDATE`;
        if ("enabled" in draft) {
          const [updated] = await tx.$queryRaw<Publication[]>`
            UPDATE torchling_governance.enterprise_standard_versions
            SET enabled=${draft.enabled} WHERE enabled<>${draft.enabled} AND org=${org} AND revision=${draft.baseRevision}::int
              AND revision=(SELECT max(revision) FROM torchling_governance.enterprise_standard_versions WHERE org=${org})
            RETURNING revision, version, title, scope, enabled, content, publisher, to_char(published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "publishedAt"`;
          if (!updated) throw new ClientError("CONFLICT", "当前版本已变化，请重新读取后操作。");
          return { publication: updated };
        }
        const policy = compilePublishedPolicy(draft.content, draft.tuning);
        let version = draft.version;
        if (version) {
          const [existing] = await tx.$queryRaw<
            (Publication & { author: string; sameRules: boolean })[]
          >`
          SELECT revision, version, title, scope, enabled, content, publisher, to_char(published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "publishedAt", published_by AS author,compiled_rules=${JSON.stringify(policy.rules)}::jsonb AS "sameRules"
          FROM torchling_governance.enterprise_standard_versions WHERE org=${org} AND version=${version}`;
          if (existing) {
            if (
              existing.sameRules &&
              existing.author === actor.userId &&
              existing.content === draft.content &&
              existing.title === draft.title &&
              existing.scope === draft.scope &&
              existing.revision === draft.baseRevision + 1
            ) {
              const { author: _author, sameRules: _sameRules, ...receipt } = existing;
              return { publication: receipt };
            }
            throw new ClientError("CONFLICT", "这个版本号已发布，请填写新的版本号。");
          }
        } else {
          const versions = await tx.$queryRaw<{ version: string }[]>`
            SELECT version FROM torchling_governance.enterprise_standard_versions
            WHERE org=${org} ORDER BY revision DESC`;
          version = nextEnterpriseStandardVersion(
            versions.map((v) => v.version),
            versions[0]?.version,
          );
        }
        const [last] = await tx.$queryRaw<{ revision: number }[]>`
          SELECT revision FROM torchling_governance.enterprise_standard_versions
          WHERE org=${org} ORDER BY revision DESC LIMIT 1`;
        if ((last?.revision ?? 0) !== draft.baseRevision)
          throw new ClientError("CONFLICT", "当前版本已更新，请核对后再发布。");
        const [published] = await tx.$queryRaw<Publication[]>`
          INSERT INTO torchling_governance.enterprise_standard_versions
            (org, revision, version, title, scope, content, published_by, publisher,origin,compiled_digest,compiled_digest_sha256,compiled_rules,rules_schema_version)
          SELECT ${org}, ${draft.baseRevision + 1}::int, ${version}, ${draft.title}, ${draft.scope}, ${policy.content}, u.id, coalesce(nullif(u.name,''),u.email),${policy.origin},${policy.digest},${policy.digestSha256},${JSON.stringify(policy.rules)}::jsonb,${policy.rulesSchemaVersion}
          FROM public."user" u WHERE u.id=${actor.userId}
          RETURNING revision, version, title, scope, enabled, content, publisher, to_char(published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "publishedAt"`;
        if (!published) throw new Error("Missing enterprise standard publication");
        return { publication: published };
      });
      return c.json(result);
    } catch (error) {
      if (error instanceof EvolutionError)
        return c.json(
          { error: error.code + " · " + error.message, code: error.code },
          error.status,
        );
      if (!(error instanceof ClientError)) throw error;
      if (error.kind === "FORBIDDEN") return c.json({ error: error.message }, 403);
      if (error.kind === "CONFLICT") return c.json({ error: error.message }, 409);
      if (error.kind === "NOT_FOUND") return c.json({ error: error.message }, 404);
      throw error;
    }
  });
}
