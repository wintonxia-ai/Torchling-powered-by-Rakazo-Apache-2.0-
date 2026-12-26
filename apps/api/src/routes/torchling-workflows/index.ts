import type { ArtifactStore } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import {
  crossArtifactRequest,
  crossAuditPage,
  crossWorkflowCommand as workflowCommand,
} from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  commandCrossWorkflow,
  companyWorkspaceOrg,
  crossWorkflowTitle,
  readCrossAudit,
  readCrossWorkflows,
  startPrivateWorkflow,
  WorkflowFailure,
} from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { mountInternalWorkflows } from "../workflows/internal.js";
import { assembleView, download } from "./cross-org-handlers.js";

export { workflowCommand };

const target = z.strictObject({ teamId: z.uuid(), spaceId: z.string().trim().min(1).max(180) });
const audit = z.strictObject({
  flowId: z.uuid(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
  cursor: z.string().min(1).max(256).optional(),
});
const retired = z.object({ action: z.enum(["grant", "revoke", "initiators"]) });
const review = new Set([
  "create",
  "update",
  "enable",
  "confirm_peer",
  "start",
  "advance",
  "approve",
  "resume",
  "resume_run",
]);
export function mountOrganizationWorkflows(
  app: Hono,
  db: PrismaClient,
  origin: string,
  sessionFor: (r: Request) => Promise<{ actor: Actor; sessionId?: string } | null>,
  artifacts?: ArtifactStore,
  checkEntry = startPrivateWorkflow.intent.checkEntry,
) {
  mountInternalWorkflows(app, db, origin, sessionFor);
  const path = "/api/v1/torchling/organization-workflows";
  app.use(path, requestBodyLimit(65536));
  app.on(["GET", "POST"], [path, `${path}/:flowId/audit`], async (c) => {
    c.header("Cache-Control", "private, no-store");
    const org = companyWorkspaceOrg();
    const session = await sessionFor(c.req.raw);
    if (!org || !session?.sessionId) return c.json({ message: "请先登录" }, 401);
    const write = c.req.method === "POST";
    if (
      write &&
      (c.req.header("origin") !== origin ||
        c.req.header("content-type")?.split(";")[0] !== "application/json")
    )
      return c.json({ message: "请求来源无效" }, 403);
    const actor = { org, userId: session.actor.userId, spaceId: session.actor.spaceId };
    const query = c.req.query();
    const flowId = c.req.param("flowId");
    try {
      if (flowId) {
        if (write) return c.json({ message: "审计记录只读" }, 405);
        const page = audit.safeParse({ ...query, flowId });
        if (!page.success) return c.json({ message: "分页参数无效" }, 400);
        const data = await readCrossAudit(db, actor, flowId, page.data.limit, page.data.cursor);
        return c.json(crossAuditPage.parse(data));
      }
      if (!write && Object.hasOwn(query, "artifactVersion")) {
        const bound = crossArtifactRequest.safeParse(query);
        if (!bound.success) return c.body(null, 400);
        if (!artifacts) return c.body(null, 503);
        return await download(c, db, actor, bound.data, artifacts);
      }
      if (!write && Object.keys(query).length) {
        const internal = target.safeParse(query);
        if (!internal.success) return c.json({ message: "请同时选择组织和空间" }, 400);
        const [row] = await db.$queryRaw<
          { result: { status: 200 | 400 | 403 | 409; message?: string } }[]
        >`SELECT torchling_governance.wf_read(${org},${session.sessionId},${internal.data.teamId}::uuid,${internal.data.spaceId}) AS result`;
        if (!row?.result?.status) return c.json({ message: "流程暂不可用" }, 503);
        return c.json(row.result, row.result.status);
      }
      if (!write) return c.json(assembleView(await readCrossWorkflows(db, actor)));
      const body = parseJson(await c.req.text());
      if (retired.safeParse(body).success)
        return c.json(
          {
            status: 410,
            code: "LEGACY_ACTION_RETIRED",
            message:
              "已升级为可视化流程图「建流即授权」模式，请直接在画布中编辑节点连线并启用或暂停流程",
          },
          410,
        );
      const cmd = workflowCommand.safeParse(body);
      if (!cmd.success || Object.keys(query).length)
        return c.json({ message: "请检查流程、交付与授权信息" }, 400);
      const action = cmd.data;
      if (review.has(action.action)) {
        const context =
          "name" in action
            ? { title: action.name }
            : action.action === "start"
              ? {
                  title: action.payload.title,
                  objective: action.payload.objective ?? action.payload.title,
                }
              : { title: await crossWorkflowTitle(db, actor, action.flowId) };
        await checkEntry({
          kind: "workflow",
          trigger: action.action === "create" ? "05" : "09",
          phase: "confirm",
          org,
          data: { ...action, ...context },
          actor: actor.userId,
          space: actor.spaceId,
        });
      }
      return c.json(await commandCrossWorkflow(db, actor, action));
    } catch (error) {
      if (error instanceof WorkflowFailure) {
        if (!write && Object.hasOwn(query, "artifactVersion")) return c.body(null, error.status);
        return c.json(
          {
            status: error.status,
            code: error.reason,
            message: error.message,
            invalidEdgeIds: error.invalidEdgeIds,
          },
          error.status,
        );
      }
      if (error instanceof ClientError) {
        const status = error.kind === "FORBIDDEN" ? 403 : 409;
        return c.json({ status, code: error.code ?? error.kind, message: error.message }, status);
      }
      throw error;
    }
  });
}
