import type { Pool } from "@rakazo/db";
import { companyWorkspaceOrg } from "@rakazo/db";
import type { Handler, Hono, Context as Http } from "hono";
import { z } from "zod";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { activateWave5 } from "../../routes/torchling-work/access.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, parse, source, uuid } from "../../routes/torchling-work/model.js";
import { runConfirmedRoutine } from "../../routines/routine-runs.js";
import { decideSeals, sealDraft } from "./collab-blind-seal.js";
import { claim } from "./collab-board.js";
import { closeRound, lockRound } from "./collab-config.js";
import { changeGrant, grantSchema } from "./object-grants.js";
import { registerWavePool } from "./pool-role.js";
import { confirmRoutine, ruleInput, triggerInput } from "./routine-derivation.js";
import { dynamicCard } from "./work-dynamic-cards.js";
import { beginIntent, intake, requirements, reviseIntent } from "./work-intents.js";
import { overviewQuery, workOverview } from "./work-overview.js";
import { appendSupplement, supplementSchema } from "./work-supplements.js";

type Handle = (
  op: (c: Http, body: unknown) => (ctx: Context) => Promise<unknown>,
  connectionPool?: Pool,
) => Handler;
const hosts = new WeakMap<
  Hono,
  { pool: Pool; sealPool?: Pool; handle: Handle; execution?: Execution }
>();
// Detail must advertise capabilities only after their routes are mounted on this app.
export const wave5BHosts = new WeakSet<Hono>();
export const wave5ScheduleHosts = new WeakSet<Hono>();
export function wave5Execution(app: Hono) {
  return hosts.get(app)?.execution;
}
export function registerWave5Host(app: Hono, pool: Pool, handle: Handle, sealPool?: Pool) {
  hosts.set(app, { pool, handle, sealPool });
}
const text = z.string().trim().min(1).max(160);
const work = (c: Http) => parse(uuid, c.req.param("workId"));
const params = (c: Http, overview = false) => {
  const data: Record<string, string | string[]> = Object.create(null);
  for (const [key, value] of new URL(c.req.url).searchParams) {
    if (overview && ["messageId", "workId", "spaceId"].includes(key)) {
      data[key] ??= [];
      const a = data[key];
      check(Array.isArray(a) && a.length < 40, 400);
      a.push(value);
    } else {
      check(!(key in data), 400);
      data[key] = value;
    }
  }
  return data;
};
type Execution = (
  request: Request,
  ctx: Context,
  workId: string,
  dispatchId: string,
  slot: string,
) => Promise<string | null>;
// Called by the composition root after mountTorchlingWork. Session, request
// limits, origin, space binding and rollback all use the existing work host.
export function mountWave5P1(app: Hono, execution?: Execution) {
  const host = hosts.get(app);
  if (!host) throw new Error("Mount the work routes before Wave 5");
  if (execution) host.execution = execution;
  const { pool, handle } = host;
  const org = companyWorkspaceOrg();
  check(org, 403);
  registerWavePool(pool, "application", "rakazo_app");
  activateWave5(pool, org);
  const prefix = "/api/torchling";
  const limit = requestBodyLimit(64 * 1024);
  app.get(
    prefix + "/work-overview",
    handle((c) => (ctx) => workOverview(ctx, parse(overviewQuery, params(c, true)))),
  );
  app.get(
    prefix + "/work-cards",
    handle((c) => (ctx) => {
      const data = parse(
        source.extend({
          hostKind: z.enum(["workbench", "service_message", "managed_group", "native_group"]),
        }),
        params(c),
      );
      return dynamicCard(ctx, data.hostKind, {
        threadId: data.threadId,
        messageId: data.messageId,
      });
    }),
  );
  app.post(
    prefix + "/work-intents",
    limit,
    handle((_, b) => (ctx) => beginIntent(ctx, parse(intake, b))),
  );
  app.patch(
    prefix + "/work-intents/:intentId/requirements",
    limit,
    handle(
      (c, b) => (ctx) =>
        reviseIntent(ctx, parse(uuid, c.req.param("intentId")), parse(requirements, b)),
    ),
  );
  app.post(
    prefix + "/work/:workId/supplements",
    limit,
    handle((c, b) => (ctx) => appendSupplement(ctx, work(c), parse(supplementSchema, b))),
  );
  app.post(
    prefix + "/object-grants",
    limit,
    handle((_, b) => (ctx) => changeGrant(ctx, parse(grantSchema, b))),
  );
  app.post(
    prefix + "/routines/:id/confirm",
    limit,
    handle(
      (c, b) => (ctx) => confirmRoutine(ctx, parse(text, c.req.param("id")), parse(ruleInput, b)),
    ),
  );
  app.post(
    prefix + "/routines/:id/runs",
    limit,
    handle(
      (c, b) => (ctx) =>
        runConfirmedRoutine(ctx, parse(text, c.req.param("id")), parse(triggerInput, b)),
    ),
  );
  const collab = prefix + "/work/:workId/collab";
  app.post(
    collab + "/seal",
    limit,
    handle((c, b) => async (ctx) => {
      const x = parse(
        z.strictObject({
          dispatchId: text,
          slotKey: text,
          body: z.string().trim().min(1).max(16000),
          draftVersion: text,
        }),
        b,
      );
      const bot = await execution?.(c.req.raw, ctx, work(c), x.dispatchId, x.slotKey);
      check(bot, 403);
      return sealDraft(ctx, work(c), x.dispatchId, x.slotKey, bot, x.body, x.draftVersion);
    }),
  );
  app.post(
    collab + "/unseal",
    limit,
    handle(
      (c, b) => (ctx) => {
        const x = parse(
          z.strictObject({
            dispatchId: text,
            decisionKind: z.enum(["unseal", "switch_public_review", "exposure_detected"]),
            targetVersion: text,
            exposure: z.strictObject({ bot: text, channel: text }).optional(),
          }),
          b,
        );
        check((x.decisionKind === "exposure_detected") === !!x.exposure, 400);
        return decideSeals(ctx, work(c), x.dispatchId, x.decisionKind, x.targetVersion, x.exposure);
      },
      host.sealPool,
    ),
  );
  app.post(
    collab + "/board/:slotKey/claim",
    limit,
    handle((c, b) => async (ctx) => {
      const x = parse(z.strictObject({ dispatchId: text, boardVersion: z.int32().positive() }), b),
        slot = parse(text, c.req.param("slotKey"));
      const bot = await execution?.(c.req.raw, ctx, work(c), x.dispatchId, slot);
      check(bot, 403);
      return claim(ctx, work(c), slot, x.boardVersion, x.dispatchId, bot);
    }),
  );
  app.post(
    collab + "/retry",
    limit,
    handle((c, b) => async (ctx) => {
      const { dispatchId } = parse(z.strictObject({ dispatchId: text }), b);
      const round = await lockRound(ctx, work(c), dispatchId);
      return { ok: true, state: await closeRound(ctx, round, "retry") };
    }),
  );
}
