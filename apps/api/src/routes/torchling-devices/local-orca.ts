import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Pool } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import type { Context, Handler, Hono } from "hono";
import { z } from "zod";
import { parseJson, readBoundedBody } from "../../http/http-body.js";
import { isolatedOrg } from "../../torchling/directory-grants/model.js";
import {
  discoveryEnabled,
  probeLocalOrca,
  resolveProject,
} from "../../torchling/execution/local-orca-adapter.js";
import { localOrcaHostEnabled } from "../../torchling/execution/local-orca-policy.js";
import { id } from "../../torchling/execution/model.js";
export type SessionFor = (r: Request) => Promise<{ actor: Actor; sessionId: string } | null>;
type Scope = {
  pool: Pool;
  org: string;
  actor: Actor;
  sessionId: string;
  c: Context;
  body: unknown;
};
export function localRoute(
  pool: Pool,
  origin: string,
  sessionFor: SessionFor,
  run: (scope: Scope) => Promise<unknown>,
  catalog = false,
): Handler {
  return async (c) => {
    c.header("Cache-Control", "no-store");
    const h = c.req.raw.headers,
      post = c.req.method === "POST",
      org = isolatedOrg();
    const deny = () =>
      c.json({ code: "UNVERIFIED_RUNTIME", error: "本机执行未开放或授权已失效" }, 403);
    if (
      !org ||
      !(catalog ? discoveryEnabled() : localOrcaHostEnabled()) ||
      !h.has("cookie") ||
      ["authorization", "x-api-key", "x-bot-token"].some((k) => h.has(k)) ||
      ((post || h.has("origin")) && h.get("origin") !== new URL(origin).origin) ||
      (post && h.get("content-type")?.split(";")[0] !== "application/json")
    )
      return deny();
    const session = await sessionFor(c.req.raw);
    if (!session?.sessionId) return c.json({ error: "请先登录" }, 401);
    const { actor, sessionId } = session;
    if (!actor.userId || !actor.spaceId || h.get("x-rakazo-space-id") !== actor.spaceId)
      return deny();
    if (new URL(c.req.url).search) return c.json({ error: "请求无效" }, 400);
    const raw = post ? await readBoundedBody(c.req.raw, 8192) : "";
    if (raw === null) return c.json({ error: "内容过长" }, 413);
    try {
      const value = await runAsTenant(actor, async () => {
        const check = await pool.query(
          "SELECT 1 FROM torchling_governance.gov_employee($1) e WHERE e.org_id=$2 AND e.user_id=$3 AND e.scope_id=$4",
          [sessionId, org, actor.userId, actor.spaceId],
        );
        return check.rowCount === 1
          ? run({ pool, org, actor, sessionId, c, body: post ? parseJson(raw) : null })
          : null;
      });
      if (!value || typeof value !== "object") return deny();
      if (
        "code" in value &&
        "status" in value &&
        "http" in value &&
        "error" in value &&
        "botId" in value &&
        "attempt" in value &&
        "workId" in value &&
        typeof value.code === "string" &&
        value.code.startsWith("TERMINAL_REVIEW_")
      )
        return c.json(
          {
            code: value.code,
            status: value.status,
            error: value.error,
            botId: value.botId,
            attempt: value.attempt,
            workId: value.workId,
          },
          value.http === 403 ? 403 : value.http === 503 ? 503 : 409,
        );
      if ("code" in value)
        return c.json(
          {
            code: value.code,
            error:
              errors[String(value.code)] ??
              (value.code === "INVALID_WORKSPACE_OR_ORDER"
                ? "规格、岗位或工作树不符合安全要求，检查敏感文件、链接及限量"
                : value.code === "UNSUPPORTED_LOCAL_ORDER"
                  ? "正文须在 16 KiB 内，不能含非法控制字符"
                  : value.code === "WORKSPACE_BUSY"
                    ? "该工作树仍有未结束的执行"
                    : "执行条件已变更，请重新核对"),
          },
          409,
        );
      return c.json(value);
    } catch (e) {
      if (e instanceof z.ZodError || e instanceof SyntaxError)
        return c.json({ error: "请求或宿主数据无效" }, 400);
      if (e instanceof ClientError)
        return c.json({ code: e.code, error: errors[String(e.code)] ?? "本机操作被拒绝" }, 403);
      if (
        e instanceof Error &&
        "code" in e &&
        ["23505", "55P03", "40001", "40P01"].includes(String(e.code))
      )
        return c.json({ error: "授权或执行状态已变化" }, 409);
      return c.json({ code: "HOST_UNCERTAIN", error: "未取得可信结果，保留路径待核实" }, 503);
    }
  };
}
const binding = { bindingVersion: z.int().positive() };
const proposal = z.strictObject({
  requestId: z.uuidv4(),
  expectedRevision: z.int().nonnegative(),
  target: z
    .strictObject({ hostId: z.string().min(1).max(200), id: z.uuid(), runtimeId: z.uuid() })
    .nullable(),
  confirmationId: z.uuid().optional(),
});
async function discoverHost() {
  try {
    return await probeLocalOrca();
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return null;
  }
}
const errors: Record<string, string> = {
  TARGET_OFFLINE: "目标 Orca Bot 不可达、已暂停或身份已变更，请刷新发现",
  HOST_EXPIRED: "宿主配对已过期，请重新配对并授权目录",
  RUNNER_DENIED: "受限工作树与目标 Orca Bot 不匹配，已阻断执行",
  DIRECTORY_FORBIDDEN: "目录执行授权已撤销、过期或不属于当前绑定",
  STALE_BINDING: "主责 Bot 绑定已失效或已更换，请重新选择目标",
  VERSION_CONFLICT: "绑定版本已更新，请刷新后重试",
  TARGET_BUSY: "此 Orca Bot 已被绑定，请选择其他目标",
  REQUEST_CONFLICT: "请求与原预览不一致，请重新选择",
  CONFIRMATION_INVALID: "确认已失效，请重新预览",
  BINDING_IN_USE: "该绑定仍有执行中的工作单，请先完成或取消执行",
  UNVERIFIED_RUNTIME: "无法核实 Orca 宿主或执行结果，操作已阻断",
};
const select = z.strictObject({
  ...binding,
  repoIdOrPathKey: z.uuidv4(),
  actions: z
    .array(z.enum(["read", "search", "execute_local"]))
    .min(1)
    .max(3),
  expiresAt: z.iso.datetime(),
});
export function mountTorchlingLocalOrca(
  app: Hono,
  pool: Pool,
  origin: string,
  sessionFor: SessionFor,
) {
  const route = (run: (s: Scope) => Promise<unknown>) => localRoute(pool, origin, sessionFor, run);
  const catalog = (run: (s: Scope) => Promise<unknown>) =>
    localRoute(pool, origin, sessionFor, run, true);
  const root = "/api/torchling/devices";
  app.get(
    `${root}/local-orca/probe`,
    route(() => probeLocalOrca()),
  );
  app.post(
    `${root}/local-orca/pair`,
    route(async ({ org, actor, sessionId, body }) => {
      z.strictObject({ requestId: z.uuid() }).parse(body);
      const { runtime } = await probeLocalOrca();
      return (
        await pool.query(
          "SELECT torchling_governance.device_pair_local_orca($1,$2,$3,$4,$5,$6) AS value",
          [org, actor.spaceId, sessionId, runtime.runtimeId, runtime.appVersion, process.platform],
        )
      ).rows[0]?.value;
    }),
  );
  app.get(
    `${root}/harness`,
    catalog(async ({ org, sessionId }) => {
      const value = (
        await pool.query("SELECT torchling_governance.harness_catalog($1,$2) AS value", [
          org,
          sessionId,
        ])
      ).rows[0]?.value;
      if (!value) return null;
      const discovery = await discoverHost();
      return { ...value, discovery };
    }),
  );
  app.post(
    `${root}/:botId/harness`,
    catalog(async ({ org, sessionId, c, body }) => {
      const input = proposal.parse(body);
      const target = input.target;
      let choice = null;
      if (target) {
        const live = await discoverHost();
        const found = live?.targets.find(
          (t) => t.hostId === target.hostId && t.id === target.id && !t.paused && t.online,
        );
        if (!live || live.runtime.runtimeId !== target.runtimeId || !found)
          return { code: "TARGET_OFFLINE" };
        choice = {
          id: found.id,
          name: found.name,
          hostId: found.hostId,
          agent: found.agent,
          runtimeId: live.runtime.runtimeId,
          version: live.runtime.appVersion,
        };
      }
      return (
        await pool.query(
          "SELECT torchling_governance.harness_change($1,$2,$3,$4,$5,$6::jsonb,$7,$8) AS value",
          [
            org,
            sessionId,
            id.parse(c.req.param("botId")),
            input.requestId,
            input.expectedRevision,
            choice ? JSON.stringify(choice) : null,
            input.confirmationId ?? null,
            process.platform,
          ],
        )
      ).rows[0]?.value;
    }),
  );
  app.post(
    `${root}/bindings/:bindingId/directories/select-local`,
    route(async ({ org, actor, sessionId, c, body }) => {
      const input = select.parse(body),
        { runtime, repos } = await probeLocalOrca();
      const repo = repos.find((r) => r.repoId === input.repoIdOrPathKey);
      if (!repo) return null;
      return (
        await pool.query(
          "SELECT torchling_governance.directory_register_local_selection($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) AS value",
          [
            org,
            actor.spaceId,
            sessionId,
            z.uuid().parse(c.req.param("bindingId")),
            input.bindingVersion,
            runtime.runtimeId,
            randomUUID(),
            repo.repoId,
            repo.label,
            await resolveProject(repo.repoId, runtime.runtimeId),
            JSON.stringify(input.actions),
            input.expiresAt,
          ],
        )
      ).rows[0]?.value;
    }),
  );
}
