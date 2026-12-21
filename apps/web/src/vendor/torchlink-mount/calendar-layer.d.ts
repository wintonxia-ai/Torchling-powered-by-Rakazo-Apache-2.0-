import { type CalendarProposalResult, type DataAdapter, type ExternalAvailabilityPreview, type ExternalPreviewQuery, type ImipPartstat, type PrivateCalendarAuthState } from '@torchlink/core-sdk';
export interface TorchlinkExternalCalendarEvent {
    id: string;
    source: 'torchlink_mail';
    layer: 'work' | 'bot' | 'private';
    /** 仅作为炬灵 Wave 5 /w/calendar 的外部邮件图层叠加，绝不覆盖宿主任务/目标/里程碑改期能力 */
    readOnlyInHostSchedule: true;
    title: string;
    date: string;
    startTime: string;
    endTime: string;
    timezone: string;
    status: string;
    imipPartstat?: ImipPartstat;
    confirmedStatus?: 'confirmed' | 'unconfirmed' | 'declined' | 'cancelled';
    attendeeEmail?: string;
    attendeeName?: string;
    ownerType?: 'human' | 'bot';
    ownerBotId?: string;
    ownerBotName?: string;
    isPrivateBusyBlock: boolean;
    canQuickReply: boolean;
}
export interface TorchlinkExternalFreeBusySlot {
    date: string;
    dayLabel: string;
    startTime: string;
    endTime: string;
    /** 严格保留 unknown 状态，绝不把 unknown 映射为 available / free */
    status: 'available' | 'unavailable' | 'proposed' | 'unknown';
    /** 仅当 status === 'available' 且私人日历未撤权时为 true；unknown 永远为 false */
    isConfirmedFree: boolean;
    displayText: string;
}
export interface TorchlinkExternalFreeBusyResult {
    contactId?: string;
    inviteeEmail: string;
    inviteeName: string;
    timezone: string;
    privateAuthRevoked: boolean;
    privacySummary: string;
    hasUnknownSlots: boolean;
    slots: TorchlinkExternalFreeBusySlot[];
}
export interface TorchlinkCalendarLayerSnapshot {
    weekStart: string;
    weekEnd: string;
    timezone: string;
    privateAuthState: PrivateCalendarAuthState;
    privateCalendarSyncWarning?: string;
    /** 显式声明此适配器绝不覆盖或退化 Torchling Wave 5 的任务/目标/里程碑改期能力 */
    doesNotOverrideHostTasks: true;
    events: TorchlinkExternalCalendarEvent[];
}
export interface QuickReplyMeetingInviteInput {
    eventId: string;
    decision: 'decline' | 'counter' | 'cancel';
    title: string;
    date: string;
    startTime: string;
    endTime: string;
    timezone?: string;
    attendeeEmail?: string;
    note?: string;
}
export interface TorchlinkCalendarLayerAdapter {
    fetchExternalEvents(weekStart?: string): Promise<TorchlinkCalendarLayerSnapshot>;
    fetchExternalFreeBusy(query: ExternalPreviewQuery): Promise<TorchlinkExternalFreeBusyResult>;
    quickReplyMeetingInvite(input: QuickReplyMeetingInviteInput): Promise<CalendarProposalResult>;
}
export declare function normalizeExternalFreeBusyPreview(preview: ExternalAvailabilityPreview): TorchlinkExternalFreeBusyResult;
/**
 * 外部日历图层数据适配器（供炬灵 Wave 5 /w/calendar 共享同一张时间表，不建第二套日历）：
 * - 拉取 TorchLink 外部邮件日程事件（只读叠加图层）
 * - 拉取外部忙闲（明确保留 `unknown` 状态绝不视为空闲）
 * - 提供邮件会议快速答复动作（绝不覆盖或退化 Torchling Wave 5 的任务/目标/里程碑改期能力）
 */
export declare function createTorchlinkCalendarLayer(adapter: DataAdapter): TorchlinkCalendarLayerAdapter;
export interface UseTorchlinkCalendarLayerOptions {
    adapter: DataAdapter;
    weekStart?: string;
    enabled?: boolean;
}
export interface UseTorchlinkCalendarLayerResult {
    loading: boolean;
    error: string | null;
    snapshot: TorchlinkCalendarLayerSnapshot | null;
    events: TorchlinkExternalCalendarEvent[];
    privateAuthState: PrivateCalendarAuthState | null;
    refresh: () => Promise<void>;
    fetchExternalFreeBusy: (query: ExternalPreviewQuery) => Promise<TorchlinkExternalFreeBusyResult>;
    quickReplyMeetingInvite: (input: QuickReplyMeetingInviteInput) => Promise<CalendarProposalResult>;
}
export declare function useTorchlinkCalendarLayer({ adapter, weekStart, enabled, }: UseTorchlinkCalendarLayerOptions): UseTorchlinkCalendarLayerResult;
