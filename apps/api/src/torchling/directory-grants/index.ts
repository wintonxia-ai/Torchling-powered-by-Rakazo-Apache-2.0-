import type { Actor } from "@rakazo/contracts";
import type { Pool, PrismaClient } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import type { Context, Handler, Hono } from "hono";
import { z } from "zod";
import { parseJson, readBoundedBody } from "../../http/http-body.js";
import { localOrcaHostEnabled } from "../execution/local-orca-policy.js";
import {
  changed,
  DirectoryError,
  grant,
  isolatedOrg,
  listed,
  parse,
  refusal,
  revoke,
  uuid,
  version,
} from "./model.js";

const localActions = z
  .array(z.enum(["read", "search", "execute_local"]))
  .min(1)
  .max(3)
  .refine((xs) => new Set(xs).size === xs.length);
const localGrant = grant.extend({ actions: localActions });
const localListed = z.array(
  listed.element
    .extend({ actions: localActions, displayLabel: z.string().max(320).optional() })
    .or(listed.element),
);

export { checkDirectoryAction } from "./scope.js";

type Operation = "list" | "grant" | "revoke";
const path = "/api/torchling/devices/bindings/:bindingId/directories";

function requireBrowser(request: Request, origin: string) {
  const h = request.headers;
  if (
    h.has("authorization") ||
    h.has("x-api-key") ||
    h.has("x-bot-token") ||
    (h.has("origin") && h.get("origin") !== origin) ||
    (request.method === "POST" &&
      (h.get("origin") !== origin ||
        h.get("content-type")?.split(";")[0]?.trim() !== "application/json"))
  )
    throw new DirectoryError("FORBIDDEN");
  if (!h.get("cookie")) throw new DirectoryError("UNAUTHENTICATED");
}

async function command(c: Context, operation: Operation) {
  const bindingId = parse(uuid, c.req.param("bindingId"));
  const params = new URL(c.req.url).searchParams;
  if (operation === "list") {
    const raw = params.get("bindingVersion");
    if (params.size !== 1 || !raw || !/^[1-9]\d{0,15}$/.test(raw))
      throw new DirectoryError("INVALID_INPUT");
    return { bindingId, bindingVersion: parse(version, Number(raw)), args: [] };
  }
  if (params.size) throw new DirectoryError("INVALID_INPUT");
  const body = await readBoundedBody(c.req.raw, 8192);
  if (body === null) throw new DirectoryError("TOO_LARGE");
  const json = parseJson(body);
  const input =
    operation === "grant"
      ? parse(localOrcaHostEnabled() ? localGrant.or(grant) : grant, json)
      : parse(revoke, json);
  const args =
    "selectionId" in input
      ? [
          operation,
          input.requestId,
          input.selectionId,
          input.expectedVersion,
          JSON.stringify(input.actions),
          input.expiresAt,
        ]
      : [operation, input.requestId, input.grantId, input.expectedVersion, null, null];
  return { bindingId, bindingVersion: input.bindingVersion, args };
}

import { getDeviceRuntime } from "../../routes/torchling-devices/runtime.js";

async function response(
  value: unknown,
  operation: Operation,
  bindingId: string,
  bindingVersion: number,
) {
  const { enabled } = await getDeviceRuntime();
  if (value === null) throw new DirectoryError("FORBIDDEN");
  const refused = refusal.safeParse(value);
  if (refused.success) throw new DirectoryError(refused.data.code);
  if (operation === "list") {
    const result = localListed.safeParse(value);
    if (result.success)
      return {
        bindingId,
        bindingVersion,
        grants: result.data,
        runtimeEnabled: enabled,
        grantEnabled: enabled,
        ...(!enabled ? { reason: "UNVERIFIED_HOST" } : {}),
      };
  } else {
    const result = changed.safeParse(value);
    if (result.success && result.data.result === (operation === "grant" ? "granted" : "revoked"))
      return { ...result.data, runtimeEnabled: enabled };
  }
  throw new Error("Invalid directory grant projection");
}

export function mountTorchlingDirectoryGrants(
  app: Hono,
  jobPool: Pool,
  origin: string,
  _prisma: PrismaClient,
  requestSession: (request: Request) => Promise<{ actor: Actor; sessionId: string } | null>,
) {
  const org = isolatedOrg();
  if (!org) return;
  const webOrigin = new URL(origin).origin;
  const handle =
    (operation: Operation): Handler =>
    async (c) => {
      c.header("Cache-Control", "no-store");
      try {
        if (isolatedOrg() !== org) throw new DirectoryError("FORBIDDEN");
        requireBrowser(c.req.raw, webOrigin);
        const session = await requestSession(c.req.raw);
        if (!session?.sessionId) throw new DirectoryError("UNAUTHENTICATED");
        const { actor, sessionId } = session;
        if (!actor.userId || !actor.spaceId || c.req.header("x-rakazo-space-id") !== actor.spaceId)
          throw new DirectoryError("FORBIDDEN");
        const { bindingId, bindingVersion, args } = await command(c, operation);
        const result = await runAsTenant(actor, () =>
          jobPool.query<{ value: unknown }>(
            operation === "list"
              ? localOrcaHostEnabled()
                ? "SELECT torchling_governance.directory_local_list($1,$2,$3,$4,$5) AS value"
                : "SELECT torchling_governance.directory_list($1,$2,$3,$4,$5) AS value"
              : "SELECT torchling_governance.directory_change($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS value",
            [org, actor.spaceId, sessionId, bindingId, bindingVersion, ...args],
          ),
        );
        return c.json(await response(result.rows[0]?.value, operation, bindingId, bindingVersion));
      } catch (error) {
        if (error instanceof DirectoryError)
          return c.json({ code: error.code, error: error.message }, error.status);
        if (
          error instanceof Error &&
          "code" in error &&
          ["55P03", "40001", "40P01", "23505"].includes(String(error.code))
        ) {
          const busy = new DirectoryError("BUSY");
          return c.json({ code: busy.code, error: busy.message }, busy.status);
        }
        // Database diagnostics may include the login or proof identifiers.
        throw new Error("Directory grants unavailable");
      }
    };
  app.get(path, handle("list"));
  app.post(path, handle("grant"));
  app.post(`${path}/revoke`, handle("revoke"));
}
