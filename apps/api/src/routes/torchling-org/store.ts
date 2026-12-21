import type { Prisma, PrismaClient } from "@rakazo/db";
import { mayBeChannelMessage, storedMessageBlocks } from "@rakazo/db";
import { z } from "zod";
import type { Session } from "../torchling-customer/http.js";
import { reject } from "../torchling-customer/http.js";
import type { NodeAddInput, NodeAdjustInput, NodeDeleteInput } from "./departments.js";
import { runNodeAdd, runNodeAdjust, runNodeDelete } from "./departments.js";

type Entry = { action: "entry"; teamId: string; revision: number; grantRevision: number };
type Command =
  | { action: "tree" | "design" }
  | {
      action: "prepare";
      teamId: string;
      nextLeaderId: string;
      expectedRevision: number;
      expectedGrantRevision: number;
    }
  | { action: "confirm"; confirmationId: string }
  | ({ action: "node-add" } & NodeAddInput)
  | ({ action: "node-adjust" } & NodeAdjustInput)
  | ({ action: "node-delete" } & NodeDeleteInput)
  | Entry;
export type OrgStore = (session: Session, cmd: Command) => Promise<object>;
type Projection = { value: unknown }[];
const failure = z.strictObject({ code: z.enum(["FORBIDDEN", "CONFLICT"]) });
const time = z.iso.datetime({ offset: true }).transform((v) => new Date(v).toISOString());
const nodes = z.array(
  z.strictObject({
    id: z.string(),
    parentId: z.string().nullable(),
    kind: z.enum(["enterprise", "department", "human", "bot", "aiOrg", "position"]),
    name: z.string(),
    composition: z.enum(["human", "mixed", "ai"]).nullable().optional(),
    departmentId: z.string().nullable().optional(),
    businessTitle: z.string().nullable().optional(),
  }),
);
const revisions = {
  teamId: z.uuid(),
  revision: z.int().positive(),
  grantRevision: z.int().positive(),
};
const leader = { ...revisions, leaderId: z.string() };
const tree = z.strictObject({ mode: z.literal("readonly"), revision: z.int().positive(), nodes });
const design = z.strictObject({
  mode: z.literal("design"),
  revision: z.int().positive(),
  nodes,
  teams: z.array(
    z.strictObject({
      ...leader,
      spaceId: z.string().min(1),
      name: z.string(),
      candidates: z.array(z.strictObject({ botId: z.string(), name: z.string() })),
    }),
  ),
});
const prepared = z.strictObject({
  ...revisions,
  confirmationId: z.uuid(),
  previousLeaderId: z.string(),
  nextLeaderId: z.string(),
  expiresAt: time,
});
const decided = z.strictObject({ ...leader, effectiveAt: time });
const tabs = ["企业组织", "AI组织", "AI岗位"];

async function leaderMessages(
  tx: Prisma.TransactionClient,
  org: string,
  { actor, sessionId }: Session,
  input: Entry,
) {
  const { teamId, revision, grantRevision } = input;
  // Hold both native row locks until the scoped message read completes.
  const [guard] = await tx.$queryRaw<{ leader: string; since_at: Date }[]>`
    SELECT * FROM torchling_governance.org_entry(${org},${sessionId},${teamId}::uuid,
      ${revision}::integer,${grantRevision}::integer)`;
  if (!guard) reject("FORBIDDEN");
  const rows = await tx.message.findMany({
    where: {
      thread: {
        spaceId: actor.spaceId,
        userId: actor.userId,
        botId: guard.leader,
        groupId: null,
        externalConversationId: null,
        helperBotId: null,
      },
      createdAt: { gt: guard.since_at },
      OR: [
        { role: "user", authorUserId: actor.userId },
        { role: "bot", botId: guard.leader },
      ],
    },
    orderBy: { seq: "desc" },
    take: 50,
    select: { id: true, blocks: true, role: true, createdAt: true },
  });
  const messages = rows.reverse().flatMap((row) => {
    if (mayBeChannelMessage(row)) return [];
    const text = storedMessageBlocks(row)
      .flatMap((b) => (b.kind === "text" && typeof b.text === "string" ? [b.text] : []))
      .join("\n");
    return text ? [{ role: row.role, text, createdAt: row.createdAt.toISOString() }] : [];
  });
  return { teamId, revision, grantRevision, leaderId: guard.leader, messages };
}

export async function executeOrg(
  tx: Prisma.TransactionClient,
  org: string,
  session: Session,
  input: Command,
) {
  if (input.action === "entry") return leaderMessages(tx, org, session, input);
  if (input.action === "node-add") return runNodeAdd(tx, org, session, input);
  if (input.action === "node-adjust") return runNodeAdjust(tx, org, session, input);
  if (input.action === "node-delete") return runNodeDelete(tx, org, session, input);
  const { sessionId } = session;
  let rows: Projection;
  if (input.action === "prepare") {
    rows = await tx.$queryRaw<Projection>`
      SELECT torchling_governance.org_transfer(${org},${sessionId},${input.teamId}::uuid,
        ${input.nextLeaderId},${input.expectedRevision}::integer,${input.expectedGrantRevision}::integer,NULL) AS value`;
  } else if (input.action === "confirm") {
    rows = await tx.$queryRaw<Projection>`
      SELECT torchling_governance.org_transfer(${org},${sessionId},NULL,NULL,NULL,NULL,${input.confirmationId}::uuid) AS value`;
  } else {
    rows = await tx.$queryRaw<Projection>`
      SELECT torchling_governance.org_view(${org},${sessionId},${input.action === "design"}) AS value`;
  }
  const value = rows[0]?.value;
  const error = failure.safeParse(value);
  if (error.success) reject(error.data.code);
  // Validate before the outer transaction commits, including both versions.
  switch (input.action) {
    case "tree":
      return { ...tree.parse(value), tabs };
    case "design":
      return { ...design.parse(value), tabs };
    case "prepare": {
      const result = prepared.parse(value);
      if (
        result.teamId !== input.teamId ||
        result.revision !== input.expectedRevision ||
        result.grantRevision !== input.expectedGrantRevision ||
        result.nextLeaderId !== input.nextLeaderId ||
        result.previousLeaderId === result.nextLeaderId
      )
        reject("CONFLICT");
      return result;
    }
    case "confirm":
      return decided.parse(value);
  }
}

export function orgStore(prisma: PrismaClient, org: string): OrgStore {
  return async (session, cmd) => {
    try {
      return await prisma.$transaction((tx) => executeOrg(tx, org, session, cmd));
    } catch (error) {
      // PostgreSQL diagnostics from Prisma raw queries are nested under meta.
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "P2010" &&
        "meta" in error &&
        error.meta &&
        typeof error.meta === "object" &&
        "code" in error.meta &&
        ["55P03", "40001", "40P01", "23505"].includes(String(error.meta.code))
      )
        reject("CONFLICT");
      throw error;
    }
  };
}
