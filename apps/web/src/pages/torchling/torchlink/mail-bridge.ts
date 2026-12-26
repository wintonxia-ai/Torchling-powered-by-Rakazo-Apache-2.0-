import type {
  TorchlingHostActionRequest,
  TorchlingHostActionResult,
  TorchlingHostCapabilities,
  TorchlingMountHandle,
  TorchlingOpenDraftPreset,
} from "@torchlink/core-sdk";
import type { RefObject } from "react";
export type MailBridge = {
  handle: RefObject<TorchlingMountHandle | null>;
  visible: boolean;
  invalidate: () => void;
  capabilities: TorchlingHostCapabilities;
  action: (request: TorchlingHostActionRequest) => Promise<TorchlingHostActionResult | undefined>;
  onMailboxReady?: (mailboxId: string) => void;
  authenticatedMailbox?: RefObject<string>;
};
export const capabilities: TorchlingHostCapabilities = {
  protocolVersion: 1,
  calendarInvite: true,
  toTask: true,
  toSchedule: true,
  saveAttachment: true,
  pickMail: true,
  openDraft: true,
};
export function safeDraft(subject: string, body: string): TorchlingOpenDraftPreset {
  return {
    mode: "new",
    senderMode: "human",
    subject: subject.replace(/\p{Cc}/gu, " ").slice(0, 200),
    body: body.slice(0, 8000),
    to: [],
    cc: [],
  };
}
export function result(
  requestId: string,
  status: TorchlingHostActionResult["status"],
  resourceRef?: string,
  message?: string,
): TorchlingHostActionResult {
  return {
    v: 1,
    type: "host.action.result",
    requestId,
    status,
    resourceRef,
    ...(message ? { message } : {}),
  };
}
export function validMailRequest(req: TorchlingHostActionRequest, mailbox: string) {
  return (
    req.v === 1 &&
    !!req.requestId &&
    !!req.nonce &&
    !!mailbox &&
    req.mailboxId === mailbox &&
    !!req.threadId &&
    !!req.messageId &&
    Math.abs(Date.now() - Date.parse(req.issuedAt)) < 120000
  );
}
// Only locators and choices from the host UI cross the HTTP boundary. Never forward the payload.
export function command(
  req: TorchlingHostActionRequest,
  choice: { targetThread?: string; start?: Date; disk?: { id: string; kind: string } },
) {
  const base = {
    v: 1,
    requestId: req.requestId,
    type: req.type,
    threadId: req.threadId,
    messageId: req.messageId,
    confirmed: true,
  };
  if (req.type === "mail.referenceSelected" && choice.targetThread)
    return { ...base, targetThread: choice.targetThread };
  if (
    req.type === "mail.saveAttachment" &&
    choice.disk &&
    ["private", "project"].includes(choice.disk.kind) &&
    typeof req.payload?.attachmentId === "string"
  )
    return {
      ...base,
      attachmentId: req.payload.attachmentId,
      ownerObjectId: choice.disk.id,
      ownerKind: choice.disk.kind + "_disk",
    };
  if ((req.type === "mail.toTask" || req.type === "mail.toSchedule") && choice.start) {
    if (Number.isNaN(choice.start.getTime())) throw Error("请选择有效时间");
    return {
      ...base,
      startAt: choice.start.toISOString(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...(req.type === "mail.toSchedule"
        ? { endAt: new Date(choice.start.getTime() + 3600000).toISOString() }
        : {}),
    };
  }
  throw Error("邮件操作无效");
}
export function previewLocator(req: TorchlingHostActionRequest) {
  const attachmentId = req.payload?.attachmentId;
  if (
    req.type !== "mail.saveAttachment" ||
    !req.threadId ||
    !req.messageId ||
    typeof attachmentId !== "string" ||
    !attachmentId
  )
    throw Error("邮件附件不可用");
  return new URLSearchParams({
    threadId: req.threadId,
    messageId: req.messageId,
    attachmentId,
  }).toString();
}

export function mailKey(
  user: string,
  org: string,
  space: string,
  mailbox: string,
  sessionEpoch: number,
  permissionEpoch: number,
) {
  return JSON.stringify([user, org, space, mailbox, sessionEpoch, permissionEpoch]);
}
