import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";

const rating = z.strictObject({
  score: z.int().min(1).max(5),
  comment: z
    .string()
    .trim()
    .max(1000)
    .refine((value) => !/[\0\p{Surrogate}]/u.test(value)),
  requestLeadBotOptimization: z.boolean().optional(),
  version: z.int().positive().optional(),
});
const address = z.object({ orgId: z.uuid(), workflowId: z.uuid().optional() });
type Row = { result: { status: 200 | 400 | 403 | 409; message?: string } };
export function mountInternalWorkflows(
  app: Hono,
  db: PrismaClient,
  origin: string,
  sessionFor: (r: Request) => Promise<{ actor: Actor; sessionId?: string } | null>,
) {
  const base = "/api/v1/torchling/ai-orgs/:orgId/workflows";
  const detail = base + "/:workflowId";
  const feedback = detail + "/feedback";
  app.use(feedback, requestBodyLimit(8192));
  app.on(["GET", "POST"], [base, detail, feedback], async (c) => {
    c.header("Cache-Control", "private, no-store");
    const org = companyWorkspaceOrg();
    const session = await sessionFor(c.req.raw);
    if (!org || !session?.sessionId) return c.json({ message: "请先登录" }, 401);
    const write = c.req.method === "POST";
    const isFeedback = c.req.path.endsWith("/feedback");
    if (write && !isFeedback) return c.json({ message: "仅允许提交评分" }, 405);
    if (
      write &&
      (c.req.header("origin") !== origin ||
        c.req.header("content-type")?.split(";")[0] !== "application/json")
    )
      return c.json({ message: "请求来源无效" }, 403);
    const target = address.safeParse(c.req.param());
    const payload = write ? rating.safeParse(parseJson(await c.req.text())) : null;
    if (!target.success || (payload && !payload.success))
      return c.json({ message: "请检查工作流、星级和建议" }, 400);
    const { orgId, workflowId } = target.data;
    const op = write ? "rate" : isFeedback ? "feedback" : workflowId ? "detail" : "list";
    const [row] = await db.$queryRaw<
      Row[]
    >`SELECT torchling_governance.wf_governance(${org},${session.sessionId},${orgId}::uuid,${workflowId ?? null}::uuid,${op},${JSON.stringify(payload?.data ?? {})}::jsonb) AS result`;
    if (!row?.result?.status) return c.json({ message: "工作流暂不可用" }, 503);
    return c.json(row.result, row.result.status);
  });
}
