import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { Scope, ToolDefinition } from "@rakazo/contracts/stage-a";
import { ScopeSchema, ToolDefinitionSchema } from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { PoolClient, PrismaClient } from "@rakazo/db";
import { z } from "zod";
import { digest } from "../intent/digest.js";
import { checkModelData } from "../schedule/step-request.js";
import { evaluatePolicy } from "./effective-policy.js";
import { activeSources, currentPolicy, guardSources, sourceBasis } from "./source-guard.js";

const querySchema = z.strictObject({
  source: z.enum(["enterprise", "charter"]),
  clause: z.int().min(1).max(512),
});
export const policyReadTool = {
  name: "policy_read",
  readOnly: true,
  description: "按序号只读查阅现行企业规范或当前组织纲领的一条短摘录。仅作核对，禁止转发原文。",
  inputSchema: {
    type: "object",
    properties: {
      source: { type: "string", enum: ["enterprise", "charter"] },
      clause: { type: "integer", minimum: 1, maximum: 512 },
    },
    required: ["source", "clause"],
    additionalProperties: false,
  },
} satisfies AgentRunRequest["tools"][number];

export function registerPolicyRead(
  step: Pick<AgentRunRequest, "tools">,
  tools: Map<string, ToolDefinition>,
) {
  const { name, description, inputSchema } = policyReadTool;
  step.tools = [...step.tools.filter((t) => t.name !== name), policyReadTool];
  tools.set(name, ToolDefinitionSchema.parse({ name, description, inputSchema }));
}

function denied(): never {
  throw new ClientError("FORBIDDEN", "条款不可用或无法安全摘录");
}

// Called only after the run's current membership, bot and thread have been checked.
// The model cannot select the tenant, subject, revision or a substring offset.
export async function policyRead(
  db: Pick<PoolClient, "query">,
  scope: Scope,
  args: unknown,
  pinnedDigest: string,
) {
  const s = ScopeSchema.parse(scope);
  const parsed = querySchema.safeParse(args);
  if (!parsed.success || s.channel !== "native") denied();
  const sources = await activeSources(db, s);
  if (digest(sourceBasis(sources)) !== pinnedDigest) denied();
  const rules = currentPolicy(sources);
  const { decision } = evaluatePolicy({
    action: "policy_read",
    layers: rules ? { enterprise: rules } : {},
    now: Date.now(),
  });
  if (decision !== "allow") denied();
  guardSources(sources, args);
  const { source, clause } = parsed.data;
  const candidates = sources.filter((x) =>
    source === "enterprise"
      ? x.id === "enterprise"
      : x.id !== "enterprise" && x.id !== "private-goal",
  );
  const row = candidates[0];
  if (!row || candidates.length !== 1) denied();
  const body = row.content
    .split(/[\r\n]+/u)
    .map((line) => line.trim())
    .filter(Boolean)[clause - 1];
  if (!body) denied();
  // Never return an entire paragraph. Limit the excerpt by UTF-16 length as
  // well as code points to stay below the independent source scanner's window.
  const points = Array.from(body);
  if (points.length < 2) denied();
  const excerpt = points.slice(0, Math.min(22, Math.floor(points.length / 2))).join("") + "…";
  const result = { source, clause, excerpt };
  guardSources(sources, result);
  checkModelData(result, null);
  return result;
}

export async function readToolRules(prisma: PrismaClient, scope: Scope, args: unknown) {
  const s = ScopeSchema.parse(scope);
  return prisma.$transaction(async (tx) => {
    const [bound] = await tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT set_config('app.org_id',${s.orgId},true),true as ok
      WHERE current_setting('app.space_id',true)=${s.spaceId} AND current_setting('app.user_id',true)=${s.userId}
      AND current_setting('app.rls_bypass',true)='off'`;
    if (!bound?.ok) denied();
    const query = async (sql: string, params: unknown[] = []) => {
      const rows = await tx.$queryRawUnsafe<unknown[]>(sql, ...params);
      return { rows, rowCount: rows.length };
    };
    const sources = await activeSources({ query: query as PoolClient["query"] }, s);
    guardSources(sources, args);
    return currentPolicy(sources);
  });
}
