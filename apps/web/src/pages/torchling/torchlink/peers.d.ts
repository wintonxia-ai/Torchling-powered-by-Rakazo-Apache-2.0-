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
  }

  export type TorchlingHostActionType =
    | "mail.ready"
    | "mail.sessionInvalid"
    | "mail.toTask"
    | "mail.toSchedule"
    | "mail.saveAttachment"
    | "mail.referenceSelected"
    | "mail.draftSaved";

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
}
declare module "@torchlink/http-adapter" {
  export interface HttpDataAdapterOptions {
    baseUrl?: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  }
  export class HttpDataAdapter {
    private readonly baseUrl: string;
    constructor(options?: HttpDataAdapterOptions);
    getSessionMe(): Promise<unknown>;
    getControlPlaneHealth(signal?: AbortSignal): Promise<unknown>;
    getMailboxSyncHealth(mailboxId: string): Promise<unknown>;
  }
}
