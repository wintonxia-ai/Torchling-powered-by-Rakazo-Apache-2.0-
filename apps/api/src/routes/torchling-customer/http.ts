import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { currentDbContext, MAX_SPACES_PER_MEMBER, runAsTenant, SpaceLimitError } from "@rakazo/db";
import type { Context } from "hono";
import type { z } from "zod";
import { clientErrorStatus } from "../../client-error-status.js";
import { parseJson, readBoundedBody } from "../../http/http-body.js";

export type Session = { actor: Actor; sessionId: string };
export type SessionFor = (request: Request) => Promise<Session | null>;

const errors = {
  INVALID_REQUEST: ["BAD_REQUEST", "请求内容无效"],
  UNAUTHORIZED: ["UNAUTHORIZED", "请先登录"],
  FORBIDDEN: ["FORBIDDEN", "无权访问"],
  UNAVAILABLE: ["NOT_FOUND", "记录不可用"],
  CONFLICT: ["CONFLICT", "状态已变化，请刷新后重试"],
  CLOSED: ["SERVICE_UNAVAILABLE", "服务暂不可用"],
  TOO_LARGE: ["BAD_REQUEST", "请求过大"],
  JSON_REQUIRED: ["BAD_REQUEST", "需要 JSON 请求"],
} as const;

class RouteError extends ClientError {}

export function reject(code: keyof typeof errors): never {
  const [kind, message] = errors[code];
  throw new RouteError(kind, message, code);
}

export function parse<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success) reject("INVALID_REQUEST");
  return result.data;
}

export async function body<T>(req: Request, schema: z.ZodType<T>, limit: number) {
  if (req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
    reject("JSON_REQUIRED");
  const raw = await readBoundedBody(req, limit);
  if (raw === null) reject("TOO_LARGE");
  return parse(schema, parseJson(raw));
}

export function asTenant<T>(actor: Pick<Actor, "userId" | "spaceId">, work: () => Promise<T>) {
  const active = currentDbContext();
  if (
    !actor.spaceId ||
    !actor.userId ||
    (active &&
      (active.kind !== "tenant" ||
        active.userId !== actor.userId ||
        active.spaceId !== actor.spaceId))
  )
    reject("FORBIDDEN");
  return runAsTenant({ userId: actor.userId, spaceId: actor.spaceId }, work);
}

export async function internal<T>(
  req: Request,
  sessionFor: SessionFor,
  run: (session: Session) => Promise<T>,
) {
  if (["authorization", "x-bot-token", "x-api-key"].some((key) => req.headers.has(key)))
    reject("FORBIDDEN");
  if (!req.headers.get("cookie")) reject("UNAUTHORIZED");
  const session = await sessionFor(req);
  if (!session?.sessionId) reject("UNAUTHORIZED");
  const space = req.headers.get("x-rakazo-space-id");
  if (space !== null && space !== session.actor.spaceId) reject("FORBIDDEN");
  return asTenant(session.actor, () => run(session));
}

export async function respond(c: Context, origin: string, run: () => Promise<object>) {
  c.header("Cache-Control", "no-store");
  try {
    const request = c.req.raw;
    const from = request.headers.get("origin");
    if ((from !== null || request.method === "POST") && from !== origin) reject("FORBIDDEN");
    if (new URL(request.url).search) reject("INVALID_REQUEST");
    return c.json(await run());
  } catch (error) {
    if (error instanceof SpaceLimitError)
      return c.json(
        {
          code: "SPACE_LIMIT",
          error: `当前活跃空间数量已达上限（${MAX_SPACES_PER_MEMBER} 个），请先归档或关闭不用的空间后再创建。`,
        },
        409,
      );
    if (error instanceof RouteError) {
      const status =
        error.code === "TOO_LARGE"
          ? 413
          : error.code === "JSON_REQUIRED"
            ? 415
            : clientErrorStatus(error.kind);
      return c.json({ code: error.code, error: error.message }, status);
    }
    // Database diagnostics can contain service or session parameters.
    const code = error instanceof Error && "code" in error ? String(error.code) : "";
    if (["55P03", "40001", "40P01", "23505"].includes(code))
      return c.json({ code: "CONFLICT", error: errors.CONFLICT[1] }, 409);
    if (code === "P1103") return c.json({ code: "FORBIDDEN", error: errors.FORBIDDEN[1] }, 403);
    return c.json({ code: "CLOSED", error: errors.CLOSED[1] }, 503);
  }
}
