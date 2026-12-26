import { z } from "zod";
import { noticeDetail, noticeText } from "./offline.js";
import { externalClient, externalId, externalNode, taskPolicy } from "./protocol.js";

const change = { botId: externalId, expectedVersion: z.int().positive() };
export const externalBotScope = z.enum(["enterprise_public", "project_public"]);
const mutation = { clientId: externalId, expectedVersion: z.int().positive() };
export const adminAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("candidates") }),
  z.strictObject({ action: z.literal("list") }),
  z.strictObject({ action: z.literal("authorizeProjectBot"), ...change, authorized: z.boolean() }),
  z.strictObject({
    action: z.literal("reassignCustodian"),
    ...change,
    custodianUserId: externalId,
  }),
  z.strictObject({ action: z.literal("policy"), botId: externalId, policy: taskPolicy }),
  z.strictObject({
    action: z.literal("create"),
    requestId: z.uuid(),
    name: z.string().trim().min(1).max(60),
    charter: z.string().min(1).max(4000),
    nodes: z.array(externalNode).min(1).max(16),
    client: externalClient,
  }),
  z.strictObject({
    action: z.literal("replace"),
    ...mutation,
    botId: externalId,
    replacementId: externalId,
    replacementName: z.string().trim().min(1).max(120),
  }),
  z.strictObject({
    action: z.literal("publish"),
    ...mutation,
    canaryPercent: z.int().min(0).max(100),
  }),
  z.strictObject({
    action: z.literal("offline"),
    ...mutation,
    offlineNotice: z.union([noticeText, z.literal("")]).optional(),
    offlineNoticeDetail: noticeDetail.optional(),
  }),
  z.strictObject({ action: z.literal("audit"), clientId: externalId }),
]);

export type ExternalAdminAction = z.output<typeof adminAction>;
export const externalCandidates = z.strictObject({
  bots: z.array(
    z.strictObject({
      botId: externalId,
      name: z.string(),
      botScope: externalBotScope,
      projectSpaceId: externalId.optional(),
      projectSpaceName: z.string().optional(),
      custodianUserId: externalId.optional(),
      custodianName: z.string().optional(),
      externalPublishAuthorized: z.boolean(),
      hasPolicy: z.boolean(),
      hasLedger: z.boolean(),
      boundSkills: z.array(externalId),
      version: z.int().positive(),
    }),
  ),
});
export const externalServiceList = z.strictObject({
  services: z.array(
    z.strictObject({
      clientId: externalId,
      name: z.string(),
      status: z.enum(["draft", "published", "offline"]),
      version: z.int().positive(),
      edition: z.int().positive().nullable(),
      canaryPercent: z.int().min(0).max(100),
      nodes: z.array(externalNode),
      botScopes: z.array(externalBotScope),
    }),
  ),
});
