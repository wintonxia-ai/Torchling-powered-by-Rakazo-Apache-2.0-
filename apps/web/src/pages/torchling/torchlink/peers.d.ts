// Type-only peers of the upstream declarations. The JS bundle inlines both SDKs.
// Only expose the three startup reads needed to observe the embedded mailbox becoming ready.
declare module "@torchlink/core-sdk" {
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
