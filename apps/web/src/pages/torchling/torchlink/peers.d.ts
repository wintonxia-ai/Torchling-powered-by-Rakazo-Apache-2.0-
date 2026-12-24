// Type-only peers of the upstream declarations. The JS bundle inlines both SDKs.
// Only expose the three startup reads needed to observe the embedded mailbox becoming ready.
declare module "@torchlink/core-sdk" {
  export interface TorchlingHostCapabilities {
    protocolVersion?: 1;
    toTask?: boolean;
    toSchedule?: boolean;
    saveAttachment?: boolean;
    pickMail?: boolean;
    openDraft?: boolean;
    focusThread?: boolean;
    calendarInvite?: boolean;
  }

  export type TorchlingHostActionType =
    | "mail.ready"
    | "mail.sessionInvalid"
    | "mail.toTask"
    | "mail.toSchedule"
    | "mail.saveAttachment"
    | "mail.referenceSelected"
    | "mail.draftSaved"
    | "mail.inviteStatus";

  /**
   * Versioned host action envelope emitted from TorchLink Mount to the Torchling host.
   * HARD REDLINE: NEVER put JWTs, Cookies, full HTML bodies, or raw file bytes into this envelope.
   */
  export interface TorchlingHostActionRequest {
    v: 1;
    type: TorchlingHostActionType;
    requestId: string;
    nonce: string;
    issuedAt: string;
    mailboxId?: string;
    threadId?: string;
    messageId?: string;
    revision?: string;
    payload?: Record<string, unknown>;
  }

  export interface TorchlingHostActionResult {
    v: 1;
    type: "host.action.result";
    requestId: string;
    status: "preview" | "created" | "cancelled" | "denied" | "conflict" | "pending";
    resourceRef?: string;
    errorCode?: string;
    message?: string;
  }

  export interface TorchlingOpenDraftPreset {
    id?: string;
    mode?: "new" | "reply" | "forward";
    threadId?: string;
    senderMode?: "human" | "bot";
    to?: string[];
    cc?: string[];
    subject?: string;
    body?: string;
  }

  export interface TorchlingPickMailOptions {
    requestId?: string;
    query?: string;
    title?: string;
  }

  export interface TorchlingMountHandle {
    openDraft(preset?: TorchlingOpenDraftPreset): void;
    pickMail(options?: TorchlingPickMailOptions): Promise<TorchlingHostActionResult>;
    focusThread(threadId: string, messageId?: string): void;
    refresh(): Promise<void>;
  }
  export type MailMessageRef = unknown;
  export type MailAttachmentSource = unknown;
  export type MailMessageRefAttachmentMeta = unknown;
  export type TorchLinkHttpErrorDetails = unknown;
  export function formatActionErrorMessage(error: unknown): string;
  export const GATEWAY_FORBIDDEN_FALLBACK_MESSAGE: string;
  export function isGatewayHtmlForbiddenError(error: unknown): boolean;
  export function shouldTriggerWorkspaceForbiddenLockout(error: unknown): boolean;
  export type DataAdapter = import("@torchlink/http-adapter").HttpDataAdapter;
  export type AppRouteId = "mail" | "calendar" | "contacts" | "bots";
  export type PrivateCalendarAuthState = "authorized" | "revoked";
  export type ImipPartstat = "NEEDS-ACTION" | "ACCEPTED" | "DECLINED" | "TENTATIVE" | "CANCELLED";
  export type ExternalPreviewQuery = {
    contactId?: string;
    inviteeEmail?: string;
    weekStart?: string;
  };
  export type ReadOnlyDeadline = {
    id: string;
    title: string;
    date: string;
    time: string;
    timezone: string;
    sourceLabel: string;
    source_system: string;
    writable: false;
    immutable: true;
  };
  export type ExternalAvailabilityPreview = {
    contactId?: string;
    inviteeEmail: string;
    inviteeName: string;
    timezone: string;
    privateAuthRevoked: boolean;
    privacySummary: string;
    slots: {
      date: string;
      dayLabel: string;
      startTime: string;
      endTime: string;
      availability: "available" | "unavailable" | "proposed" | "unknown";
      displayText: string;
    }[];
  };
  export type CalendarProposalResult = unknown;
  export type CalendarInvitationMethod = "REQUEST" | "CANCEL";
  export type CalendarInvitationStatus =
    | "preview"
    | "sent"
    | "partial_failed"
    | "cancelled"
    | "failed";
  export type CalendarInvitationDeliveryStatus = "pending" | "sent" | "failed" | "skipped";
  export type CalendarInvitationPartstat = Exclude<ImipPartstat, "CANCELLED">;
  export type CalendarInvitationAttendeeRole =
    | "REQ-PARTICIPANT"
    | "OPT-PARTICIPANT"
    | "NON-PARTICIPANT"
    | "CHAIR";
  export type CalendarInvitationAttendeeVisibility = "isolated" | "shared";
  export type CalendarInvitationAttendeeInput = {
    email: string;
    name?: string;
    role?: CalendarInvitationAttendeeRole;
  };
  export type CalendarInvitationPreviewRequest = {
    icalUid?: string;
    sequence?: number;
    method: CalendarInvitationMethod;
    title: string;
    description?: string;
    location?: string;
    startIso: string;
    endIso: string;
    tzid: string;
    rrule?: string | null;
    recurrenceId?: string | null;
    organizerEmail?: string;
    organizerName?: string;
    attendees: CalendarInvitationAttendeeInput[];
    attendeeVisibility?: CalendarInvitationAttendeeVisibility;
    approvalRef?: string | null;
  };
  export type CalendarInvitationPreviewAttendee = Required<CalendarInvitationAttendeeInput> & {
    isExternal: boolean;
  };
  export type CalendarInvitationPreviewResponse = Required<
    Omit<CalendarInvitationPreviewRequest, "rrule" | "recurrenceId" | "approvalRef" | "attendees">
  > &
    Pick<CalendarInvitationPreviewRequest, "rrule" | "recurrenceId" | "approvalRef"> & {
      attendees: CalendarInvitationPreviewAttendee[];
      internalAttendeeCount: number;
      externalAttendeeCount: number;
      previewSummary: string;
      icsPreview: string;
      previewDigest: string;
    };
  export type CalendarInvitationConfirmRequest = CalendarInvitationPreviewRequest & {
    icalUid: string;
    sequence: number;
    previewDigest: string;
  };
  export type CalendarInvitationAttendeeRecord = CalendarInvitationPreviewAttendee & {
    deliveryStatus: CalendarInvitationDeliveryStatus;
    deliveryError?: string | null;
    rfcMessageId?: string | null;
    partstat: CalendarInvitationPartstat;
    replySequence: number;
    replyComment?: string | null;
    repliedAt?: string | null;
    replyMessageId?: string | null;
    updatedAt: string;
  };
  export type CalendarInvitationRecord = Omit<
    CalendarInvitationPreviewResponse,
    | "attendees"
    | "attendeeVisibility"
    | "internalAttendeeCount"
    | "externalAttendeeCount"
    | "icsPreview"
    | "previewSummary"
  > & {
    attendees: CalendarInvitationAttendeeRecord[];
    invitationId: string;
    deliveryId: string;
    status: CalendarInvitationStatus;
    createdAt: string;
    updatedAt: string;
  };
  export const CalendarInvitationMethodSchema: import("zod").ZodType<CalendarInvitationMethod>;
  export const CalendarInvitationStatusSchema: import("zod").ZodType<CalendarInvitationStatus>;
  export const CalendarInvitationDeliveryStatusSchema: import("zod").ZodType<CalendarInvitationDeliveryStatus>;
  export const CalendarInvitationPartstatSchema: import("zod").ZodType<CalendarInvitationPartstat>;
  export const CalendarInvitationAttendeeRoleSchema: import("zod").ZodType<CalendarInvitationAttendeeRole>;
  export const CalendarInvitationAttendeeVisibilitySchema: import("zod").ZodType<CalendarInvitationAttendeeVisibility>;
  export const CalendarInvitationAttendeeInputSchema: import("zod").ZodType<CalendarInvitationAttendeeInput>;
  export const CalendarInvitationPreviewRequestSchema: import("zod").ZodType<CalendarInvitationPreviewRequest>;
  export const CalendarInvitationPreviewAttendeeSchema: import("zod").ZodType<CalendarInvitationPreviewAttendee>;
  export const CalendarInvitationPreviewResponseSchema: import("zod").ZodType<CalendarInvitationPreviewResponse>;
  export const CalendarInvitationConfirmRequestSchema: import("zod").ZodType<CalendarInvitationConfirmRequest>;
  export const CalendarInvitationAttendeeRecordSchema: import("zod").ZodType<CalendarInvitationAttendeeRecord>;
  export const CalendarInvitationRecordSchema: import("zod").ZodType<CalendarInvitationRecord>;
}
declare module "@torchlink/http-adapter" {
  export interface HttpDataAdapterOptions {
    baseUrl?: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  }

  import type {
    CalendarInvitationConfirmRequest,
    CalendarInvitationPreviewRequest,
    CalendarInvitationPreviewResponse,
    CalendarInvitationRecord,
  } from "@torchlink/core-sdk";
  export class HttpDataAdapter {
    previewCalendarInvitation(
      request: CalendarInvitationPreviewRequest,
    ): Promise<CalendarInvitationPreviewResponse>;
    confirmCalendarInvitation(
      request: CalendarInvitationConfirmRequest,
      options: { idempotencyKey: string },
    ): Promise<CalendarInvitationRecord>;
    getCalendarInvitation(
      invitationId: string,
      options?: { syncReplies?: boolean; signal?: AbortSignal },
    ): Promise<CalendarInvitationRecord | null>;
    private readonly baseUrl: string;
    constructor(options?: HttpDataAdapterOptions);
    getSessionMe(): Promise<unknown>;
    getControlPlaneHealth(signal?: AbortSignal): Promise<unknown>;
    getMailboxSyncHealth(mailboxId: string): Promise<unknown>;
    listBots(
      query?: { externalBotId?: string },
      options?: { signal?: AbortSignal },
    ): Promise<
      {
        id: string;
        internalId: string;
        name: string;
        status: string;
        mailbox: string;
      }[]
    >;
    internalForwardToBot(input: {
      sourceThreadId: string;
      targetBotId: string;
      internalNote?: string;
    }): Promise<unknown>;
  }
}
