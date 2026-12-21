import type { ContentKeyRing, Pool, PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg, contentEncryptionOf } from "@rakazo/db";
import type { Handler } from "hono";
import { Hono } from "hono";
import type { SessionFor } from "./http.js";
import { asTenant, body, internal, parse, reject, respond } from "./http.js";
import type { CustomerGateway, Delivery, Store } from "./records.js";
import { command, customerDelivery, customerStore, exchange, scope, uuid } from "./records.js";

export type { CustomerGateway, CustomerScope } from "./records.js";
export { sealCustomerText } from "./records.js";

const external = "/api/v1/nexusone/customer";
const admin = "/api/v1/torchling/customer";
type Dependencies = {
  org: string;
  origin: string;
  sessionFor: SessionFor;
  store: Store;
  delivery: Delivery;
  keys?: Pick<ContentKeyRing, "current" | "byId">;
  gateway?: CustomerGateway;
};

export function customerRoutes({
  org,
  origin,
  sessionFor,
  store,
  delivery,
  keys,
  gateway,
}: Dependencies) {
  const api = new Hono();
  const handle =
    (isExternal: boolean, line: 1 | 2): Handler =>
    (c) =>
      respond(c, origin, async () => {
        const req = c.req.raw;
        const value = c.req.param("id");
        const id = value === undefined ? undefined : parse(uuid, value);
        async function active() {
          const generation = uuid.safeParse(await gateway?.generation());
          if (!generation.success || !keys || !gateway) reject("CLOSED");
          return { keys, gateway, generation: generation.data };
        }
        if (!isExternal)
          return internal(req, sessionFor, async (session) => {
            const a = await active();
            return exchange(
              { org, line, id, sessionId: session.sessionId, generation: a.generation },
              store,
              delivery,
              a.keys,
              a.gateway,
            );
          });
        if (
          ["cookie", "x-rakazo-space-id", "x-bot-token", "x-api-key"].some((h) =>
            req.headers.has(h),
          )
        )
          reject("FORBIDDEN");
        const a = await active();
        const verified = scope.safeParse(await a.gateway.resolve(req));
        if (!verified.success) reject("FORBIDDEN");
        const write = req.method === "POST" ? await body(req, command, 32768) : undefined;
        return asTenant(verified.data, () =>
          exchange(
            { org, line, id, write, scope: verified.data, generation: a.generation },
            store,
            delivery,
            a.keys,
            a.gateway,
          ),
        );
      });
  for (const path of ["/records", "/records/:id"]) api.get(external + path, handle(true, 1));
  api.post(`${external}/records`, handle(true, 1));
  for (const suffix of ["", "/:id"]) {
    api.get(`${admin}/replays${suffix}`, handle(false, 1));
    api.get(`${admin}/lines/1${suffix}`, handle(false, 1));
    api.get(`${admin}/lines/2${suffix}`, handle(false, 2));
  }
  for (const prefix of [external, admin])
    api.all(`${prefix}/*`, (c) => respond(c, origin, async () => reject("FORBIDDEN")));
  return api;
}

export function mountTorchlingCustomer(
  app: Hono,
  jobPool: Pool,
  origin: string,
  prisma: PrismaClient,
  sessionFor: SessionFor,
  gateway?: CustomerGateway,
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  app.route(
    "/",
    customerRoutes({
      org,
      origin: new URL(origin).origin,
      sessionFor,
      store: customerStore(jobPool),
      delivery: customerDelivery(jobPool),
      keys: contentEncryptionOf(prisma)?.ring,
      gateway,
    }),
  );
}
