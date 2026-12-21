import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Pool, PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg, runAsTenant } from "@rakazo/db";
import type { Context, Handler } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import { parseJson, readBoundedBody } from "../../http/http-body.js";
import { runtime } from "./runtime.js";

const id = z
  .string()
  .min(1)
  .max(160)
  .refine((v) => v.trim() === v && !/[\0\p{Surrogate}]/u.test(v));
const uuid = z.uuid().refine((v) => v === v.toLowerCase());
const version = z.int().nonnegative();
const unbind = z.strictObject({ requestId: uuid, expectedVersion: version });
const select = unbind.extend({ deviceId: id });
const inputs = {
  bind: select,
  "prepare-replace": select,
  replace: select.extend({ confirmationId: uuid, confirm: z.literal(true) }),
  unbind,
};
type Action = keyof typeof inputs;
const date = z.iso.datetime({ offset: true }).transform((v) => new Date(v).toISOString());
const list = z.strictObject({
  space: z.strictObject({ id, name: z.string() }),
  devices: z.array(
    z.strictObject({
      deviceId: id,
      name: z.string(),
      platform: z.enum(["win32", "darwin", "linux"]),
    }),
  ),
  bots: z.array(
    z.strictObject({
      botId: id,
      name: z.string(),
      version,
      binding: z
        .strictObject({
          bindingId: uuid,
          deviceId: id,
          startsAt: date,
          state: z.enum(["bound", "unavailable"]),
        })
        .nullable(),
    }),
  ),
});
const preview = z.strictObject({ confirmationId: uuid, expiresAt: date, replayed: z.boolean() });
const change = z.strictObject({
  botId: id,
  version: z.int().positive(),
  bindingId: uuid.nullable(),
  result: z.enum(["bound", "replaced", "unbound"]),
  replayed: z.boolean(),
});

const failures = {
  INVALID_INPUT: [400, "BAD_REQUEST", "设备绑定参数无效"],
  UNAUTHENTICATED: [401, "UNAUTHORIZED", "请先登录"],
  FORBIDDEN: [403, "FORBIDDEN", "无权管理当前空间的设备绑定"],
  TOO_LARGE: [413, "BAD_REQUEST", "请求内容过大"],
  NOT_FOUND: [404, "NOT_FOUND", "Bot 或设备不可用"],
  VERSION_CONFLICT: [409, "CONFLICT", "绑定已变化，请刷新后重试"],
  ALREADY_BOUND: [409, "CONFLICT", "此 Bot 已绑定设备，请先确认更换"],
  NOT_BOUND: [409, "CONFLICT", "此 Bot 尚未绑定设备"],
  SAME_DEVICE: [409, "CONFLICT", "请选择另一台设备"],
  CONFIRMATION_INVALID: [409, "CONFLICT", "请重新确认更换设备"],
  REQUEST_CONFLICT: [409, "CONFLICT", "本次请求与原操作不符，请刷新"],
  BUSY: [409, "CONFLICT", "绑定正在变更，请刷新后重试"],
} as const;
type Code = keyof typeof failures;

class DeviceError extends ClientError {
  readonly status;
  constructor(code: Code) {
    const [status, kind, message] = failures[code];
    super(kind, message, code);
    this.status = status;
  }
}

function isolatedOrg() {
  if (process.env.NODE_ENV === "test" && process.env.TORCHLING_ISOLATED_DRAFTS === "1")
    return companyWorkspaceOrg();
}

function checkRequest(c: Context, origin: string) {
  const h = c.req.raw.headers;
  if (new URL(c.req.url).search) throw new DeviceError("INVALID_INPUT");
  if (
    h.has("authorization") ||
    h.has("x-api-key") ||
    h.has("x-bot-token") ||
    (h.has("origin") && h.get("origin") !== origin) ||
    (c.req.method === "POST" &&
      (h.get("origin") !== origin ||
        h.get("content-type")?.split(";")[0]?.trim() !== "application/json"))
  )
    throw new DeviceError("FORBIDDEN");
  if (!h.get("cookie")) throw new DeviceError("UNAUTHENTICATED");
  if (!h.get("x-rakazo-space-id")) throw new DeviceError("FORBIDDEN");
}

async function parameters(c: Context, action: Action) {
  const bot = id.safeParse(c.req.param("botId"));
  const raw = await readBoundedBody(c.req.raw, 8192);
  if (raw === null) throw new DeviceError("TOO_LARGE");
  const parsed = inputs[action].safeParse(parseJson(raw));
  if (!bot.success || !parsed.success) throw new DeviceError("INVALID_INPUT");
  const input = parsed.data;
  return [
    bot.data,
    action,
    input.requestId,
    input.expectedVersion,
    "deviceId" in input ? input.deviceId : null,
    "confirmationId" in input ? input.confirmationId : null,
    "confirm" in input && input.confirm,
  ];
}

function project(value: unknown, spaceId: string, action?: Action) {
  if (value === null) throw new DeviceError("FORBIDDEN");
  const error = z.strictObject({ code: z.string() }).safeParse(value);
  if (error.success && Object.hasOwn(failures, error.data.code))
    throw new DeviceError(error.data.code as Code);
  if (!action) {
    const result = list.safeParse(value);
    if (result.success && result.data.space.id === spaceId) return { ...result.data, runtime };
  } else {
    const result = (action === "prepare-replace" ? preview : change).safeParse(value);
    if (result.success) return result.data;
  }
  throw new Error("Invalid device binding projection");
}

export function mountTorchlingDevices(
  app: Hono,
  jobPool: Pool,
  origin: string,
  _prisma: PrismaClient,
  requestSession: (request: Request) => Promise<{ actor: Actor; sessionId: string } | null>,
) {
  const org = isolatedOrg();
  if (!org) return;
  const webOrigin = new URL(origin).origin;
  const api = new Hono();
  const handle =
    (action?: Action): Handler =>
    async (c) => {
      c.header("Cache-Control", "no-store");
      try {
        if (isolatedOrg() !== org) throw new DeviceError("FORBIDDEN");
        checkRequest(c, webOrigin);
        const session = await requestSession(c.req.raw);
        if (!session?.sessionId) throw new DeviceError("UNAUTHENTICATED");
        const { actor, sessionId } = session;
        if (!actor.userId || actor.spaceId !== c.req.header("x-rakazo-space-id"))
          throw new DeviceError("FORBIDDEN");
        const args = action ? await parameters(c, action) : [];
        // One PostgreSQL statement owns validation, locking, the change and its audit.
        const result = await runAsTenant(actor, () =>
          jobPool.query<{ value: unknown }>(
            action
              ? "SELECT torchling_governance.device_change($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS value"
              : "SELECT torchling_governance.device_list($1,$2,$3) AS value",
            [org, actor.spaceId, sessionId, ...args],
          ),
        );
        return c.json(project(result.rows[0]?.value, actor.spaceId, action));
      } catch (error) {
        if (action && error instanceof Error && "code" in error && error.code === "42501")
          return c.json(
            {
              code: "TARGET_REQUIRED",
              error: "设备绑定已升级，请在 harness 中心选择具体 Orca Bot",
            },
            409,
          );
        if (error instanceof DeviceError)
          return c.json({ error: error.message, code: error.code }, error.status);
        if (
          error instanceof Error &&
          "code" in error &&
          ["55P03", "40001", "40P01", "23505"].includes(String(error.code))
        ) {
          const busy = new DeviceError("BUSY");
          return c.json({ error: busy.message, code: busy.code }, busy.status);
        }
        // SQL diagnostics may include session parameters. Do not forward them.
        throw new Error("Device binding unavailable");
      }
    };
  api.get("/", handle());
  api.post("/:botId/bind", handle("bind"));
  api.post("/:botId/prepare-replace", handle("prepare-replace"));
  api.post("/:botId/replace", handle("replace"));
  api.post("/:botId/unbind", handle("unbind"));
  app.route("/api/torchling/devices", api);
}
