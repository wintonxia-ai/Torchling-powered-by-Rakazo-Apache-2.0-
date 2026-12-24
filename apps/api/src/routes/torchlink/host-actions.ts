import { getMailResource, liveMail } from "@rakazo/core/node/torchlink-assertion";
import type { Hono } from "hono";
import { z } from "zod";
import { saveEvent } from "../../torchling/wave5/native-events.js";
import type { Context } from "../torchling-work/model.js";
import { check, hash, parse } from "../torchling-work/model.js";
import { quickCreate } from "../torchling-work/quick-work.js";
import { copyAttachment } from "./mail-attachments.js";
import { grantMail } from "./mail-reference.js";

const id = z.string().min(1).max(300);
const envelope = z.strictObject({
  v: z.literal(1),
  requestId: id,
  threadId: id,
  messageId: id,
  confirmed: z.literal(true),
});
const time = { startAt: z.iso.datetime(), timeZone: z.string().min(1).max(80) };
export const mailAction = z.discriminatedUnion("type", [
  envelope.extend({ type: z.literal("mail.toTask"), ...time }),
  envelope.extend({ type: z.literal("mail.toSchedule"), ...time, endAt: z.iso.datetime() }),
  envelope.extend({ type: z.literal("mail.referenceSelected"), targetThread: id }),
  envelope.extend({
    type: z.literal("mail.saveAttachment"),
    attachmentId: id,
    ownerKind: z.enum(["private_disk", "project_disk"]),
    ownerObjectId: id,
  }),
]);
export async function hostAction(ctx: Context, app: Hono, req: Request, body: unknown) {
  const x = parse(mailAction, body);
  const { tx, org, userId, spaceId } = ctx;
  check(req.headers.get("x-rakazo-space-id") === spaceId && req.headers.has("cookie"), 403);
  const args = [org, spaceId, userId, x.requestId];
  const {
    rows: [person],
  } = await tx.query<{ role: "owner" | "admin" | "member"; email: string }>(
    `SELECT m.role,u.email FROM public.member m JOIN public."user" u ON u.id=m."userId"
 JOIN public.session ss ON ss."userId"=u.id AND ss.id=$4 AND ss."expiresAt">now() AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=$1)
 WHERE m."organizationId"=$1 AND u.id=$3 AND m.role IN ('owner','admin','member') AND torchling_planner.event_scope($1,$2)`,
    [org, spaceId, userId, "sessionId" in ctx ? ctx.sessionId : null],
  );
  check(person, 403);
  const scope = { ...person, userId, spaceId, org };
  const mail = await liveMail(scope, x.threadId, x.messageId).catch(() => null);
  check(mail, 403);
  const digest = hash(x, mail.contentDigest);
  const key = hash("external_mail", args);
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [key]);
  const old = (
    await tx.query<{ request_hash: string; resource_ref: string }>(
      `SELECT request_hash,resource_ref FROM torchling_planner.mail_action_receipts WHERE org=$1 AND space_id=$2 AND owner_user_id=$3 AND request_id=$4`,
      args,
    )
  ).rows[0];
  const label = { source: "external_mail" as const, tainted: true as const };
  if (old) {
    check(old.request_hash === digest, 409);
    return { ...label, resourceRef: old.resource_ref, replayed: true };
  }
  const title = ("外部邮件 · " + mail.subject.replace(/\p{Cc}/gu, " ").trim()).slice(0, 200).trim();
  const requestId =
    key.slice(0, 8) +
    "-" +
    key.slice(8, 12) +
    "-4" +
    key.slice(13, 16) +
    "-a" +
    key.slice(17, 20) +
    "-" +
    key.slice(20, 32);
  let resourceRef: string,
    content = mail.contentDigest;
  switch (x.type) {
    case "mail.toTask": {
      resourceRef = (
        await quickCreate(ctx, {
          title,
          requestId,
          assigneeId: userId,
          dueAt: x.startAt,
          timeZone: x.timeZone,
        })
      ).workId;
      break;
    }
    case "mail.toSchedule": {
      resourceRef = (
        await saveEvent(
          ctx,
          {
            title,
            requestId,
            startAt: x.startAt,
            endAt: x.endAt,
            timeZone: x.timeZone,
            allDay: false,
            notes: "",
          },
          true,
        )
      ).event.id;
      break;
    }
    case "mail.referenceSelected": {
      const grant = await grantMail(
        ctx,
        x.targetThread,
        x.threadId,
        x.messageId,
        mail.contentDigest,
      );
      resourceRef = grant.refId;
      break;
    }
    case "mail.saveAttachment": {
      const file = mail.attachmentsMeta.find((a) => a.id === x.attachmentId && a.downloadable);
      check(file, 403);
      const response = await getMailResource(scope, x.threadId, x.messageId, file.id, req.signal);
      const saved = await copyAttachment(
        app,
        req,
        response,
        file,
        { ownerKind: x.ownerKind, ownerObjectId: x.ownerObjectId },
        key,
      );
      resourceRef = saved.resourceRef;
      content = saved.digest;
      break;
    }
  }
  await tx.query(
    `INSERT INTO torchling_planner.mail_action_receipts(org,space_id,owner_user_id,request_id,action,request_hash,resource_ref,content_digest)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [...args, x.type, digest, resourceRef, content],
  );
  return { ...label, resourceRef, replayed: false };
}
