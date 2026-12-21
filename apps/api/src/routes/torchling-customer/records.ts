import { randomUUID } from "node:crypto";
import type { ContentKeyRing, Pool } from "@rakazo/db";
import { ciphertextKeyId, decryptText, encryptText } from "@rakazo/db";
import { fenceSource } from "@rakazo/db/doc-engine";
import { z } from "zod";
import { scheduleCustomerPurge } from "../torchling-documents/revocation-sync.js";
import { reject } from "./http.js";

const identifier = z
  .string()
  .min(1)
  .max(160)
  .refine((v) => v.trim() === v && !/[\0\p{Surrogate}]/u.test(v));
export const uuid = z.uuid().transform((v) => v.toLowerCase());
export const scope = z.strictObject({
  authorizationId: uuid,
  customerKey: identifier,
  userKey: identifier,
  projectId: identifier,
  purpose: identifier,
  botId: identifier,
  permissionVersion: identifier,
  userId: identifier,
  spaceId: identifier,
});
export type CustomerScope = z.infer<typeof scope>;
export type CustomerGateway = {
  // Both values are external to database backups. Read afresh for each operation.
  generation: () => Promise<string | null>;
  resolve: (request: Request) => Promise<CustomerScope | null>;
  current: (authorizations: readonly CustomerScope[]) => Promise<readonly string[]>;
};
export const command = z.strictObject({
  requestId: uuid,
  text: z
    .string()
    .min(1)
    .max(4000)
    .refine((v) => v.trim().length > 0 && !/[\0\p{Surrogate}]/u.test(v)),
});

type Keys = Pick<ContentKeyRing, "current" | "byId">;
type Call = {
  org: string;
  generation: string;
  line: 1 | 2;
  id?: string;
  sessionId?: string;
  scope?: CustomerScope;
  write?: z.infer<typeof command>;
};
type Stored = Omit<Call, "write"> & { requestId?: string; newId?: string; sealed?: string };
export type Delivery = (
  input: Pick<Call, "org" | "generation" | "sessionId" | "scope">,
  ids: string[],
) => Promise<boolean>;

export function customerDelivery(pool: Pool): Delivery {
  return async (input, ids) => {
    const result = await pool.query<{ allowed: boolean }>(
      "SELECT torchling_governance.customer_delivery($1,$2,$3,$4,$5) AS allowed",
      [input.org, input.generation, input.sessionId ?? null, input.scope ?? null, ids],
    );
    return result.rows[0]?.allowed === true;
  };
}
export type Store = (input: Stored) => Promise<unknown>;

export function customerStore(pool: Pool): Store {
  return async (input) => {
    const tx = await pool.connect();
    try {
      await tx.query("BEGIN");
      const { rows } = await tx.query<{ value: unknown }>(
        "SELECT torchling_governance.customer_exchange($1,$2,$3,$4,$5,$6,$7,$8,$9) AS value",
        [
          input.org,
          input.generation,
          input.sessionId ?? null,
          input.scope ?? null,
          input.line,
          input.id ?? null,
          input.requestId ?? null,
          input.newId ?? null,
          input.sealed ?? null,
        ],
      );
      const value = rows[0]?.value;
      const denied = failure.safeParse(value);
      const expired = input.scope && denied.success && denied.data.code === "FORBIDDEN";
      if (expired && input.scope)
        await fenceSource(
          tx,
          input.org,
          [["customer", input.scope.authorizationId]],
          input.scope.userId,
          "customer_closed",
        );
      await tx.query("COMMIT");
      if (expired) scheduleCustomerPurge(input.org);
      return value;
    } catch (e) {
      await tx.query("ROLLBACK");
      throw e;
    } finally {
      tx.release();
    }
  };
}

const time = z.iso.datetime({ offset: true }).transform((s) => new Date(s).toISOString());
const receipt = z.strictObject({
  id: uuid,
  expiresAt: time,
  replayed: z.boolean(),
  body: z.string(),
});
const projection = z.strictObject({
  records: z.array(
    z.strictObject({
      id: uuid,
      line: z.union([z.literal(1), z.literal(2)]),
      speaker: z.enum(["customer", "admin", "assistant"]),
      createdAt: time,
      expiresAt: time,
      scope,
      body: z.string().nullable(),
    }),
  ),
});
const failure = z.strictObject({ code: z.enum(["CLOSED", "FORBIDDEN", "CONFLICT"]) });
function location(org: string, s: CustomerScope, rowId: string, line: number, speaker: string) {
  return {
    table: "customer_record",
    column: "body",
    rowId,
    owner: JSON.stringify([org, s.spaceId, s.authorizationId, line, speaker]),
  };
}

export async function sealCustomerText(
  keys: Keys,
  org: string,
  s: CustomerScope,
  id: string,
  line: number,
  speaker: string,
  text: string,
) {
  const key = await keys.current(s.spaceId);
  if (key.spaceId !== s.spaceId) reject("CLOSED");
  return encryptText(key, location(org, s, id, line, speaker), text);
}

async function open(
  keys: Keys,
  org: string,
  s: CustomerScope,
  id: string,
  line: number,
  speaker: string,
  body: string | null,
) {
  const keyId = body && ciphertextKeyId(body);
  if (!body || !keyId) reject("CLOSED");
  const key = await keys.byId(keyId);
  if (key.spaceId !== s.spaceId) reject("CLOSED");
  return decryptText(key, location(org, s, id, line, speaker), body);
}

// Reject even if the DB authorized a read just before midnight and the key
// lookup or the upstream permission check only finished on the next day.
const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" });
export function live(createdAt: string, expiresAt: string, now: number) {
  const created = Date.parse(createdAt);
  const until = Date.parse(expiresAt);
  return created <= now && now < until && dayFormat.format(created) === dayFormat.format(now);
}

export async function exchange(
  input: Call,
  store: Store,
  delivery: Delivery,
  keys: Keys,
  gateway: CustomerGateway,
) {
  const { write, ...read } = input;
  const { org, scope: customer, id, line } = read;
  async function recheck(ids: string[]) {
    if ((await gateway.generation()) !== read.generation) reject("CLOSED");
    if (!(await delivery(read, ids))) reject("FORBIDDEN");
  }
  if ((customer && (line !== 1 || input.sessionId)) || (!customer && (!input.sessionId || write)))
    reject("FORBIDDEN");
  const newId = write ? randomUUID() : undefined;
  const sealed =
    write && newId && customer
      ? await sealCustomerText(keys, org, customer, newId, 1, "customer", write.text)
      : undefined;
  if (customer && !(await gateway.current([customer])).includes(customer.authorizationId))
    reject("FORBIDDEN");
  const result = await store({ ...read, requestId: write?.requestId, newId, sealed });
  const error = failure.safeParse(result);
  if (error.success) reject(error.data.code);
  if (write && customer) {
    const row = receipt.parse(result);
    if ((await open(keys, org, customer, row.id, 1, "customer", row.body)) !== write.text)
      reject("CONFLICT");
    if (!(await gateway.current([customer])).includes(customer.authorizationId))
      reject("FORBIDDEN");
    await recheck([customer.authorizationId]);
    if (Date.parse(row.expiresAt) <= Date.now()) reject("FORBIDDEN");
    return { id: row.id, expiresAt: row.expiresAt, replayed: row.replayed };
  }
  const rows = projection.parse(result).records;
  if (id && rows.length > 1) reject("CLOSED");
  const auth = new Map<string, CustomerScope>();
  for (const row of rows) {
    if (
      row.line !== line ||
      (id && row.id !== id) ||
      (line === 1 ? row.speaker === "admin" : row.speaker === "customer") ||
      (customer && JSON.stringify(customer) !== JSON.stringify(row.scope))
    )
      reject("FORBIDDEN");
    auth.set(row.scope.authorizationId, row.scope);
  }
  const allowed = new Set(await gateway.current([...auth.values()]));
  const records = [];
  const used = new Set<string>();
  if (customer) {
    if (auth.size && !allowed.has(customer.authorizationId)) reject("FORBIDDEN");
    used.add(customer.authorizationId);
  }
  for (const row of rows) {
    const { customerKey, userKey, projectId, purpose, botId, authorizationId } = row.scope;
    if (!allowed.has(authorizationId) || !live(row.createdAt, row.expiresAt, Date.now())) continue;
    used.add(authorizationId);
    const record = {
      id: row.id,
      line,
      speaker: row.speaker,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      ...(customer ? {} : { customerKey, userKey, projectId, purpose, botId }),
    };
    records.push(
      id
        ? { ...record, text: await open(keys, org, row.scope, id, line, row.speaker, row.body) }
        : record,
    );
  }
  await recheck([...used]);
  const now = Date.now();
  const current = records.filter((row) => live(row.createdAt, row.expiresAt, now));
  if (!id) return { records: current };
  if (!current[0]) reject("UNAVAILABLE");
  return { record: current[0] };
}
