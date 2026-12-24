import type { PreviewResult } from "@rakazo/contracts";
import type { AclRevokedEvent, CollabDescriptor } from "@rakazo/contracts/doc-engine";

export type EditorCapability =
  | "view"
  | "comment"
  | "edit"
  | "track_changes"
  | "range_io"
  | "export_original";

export type DocumentAnchor =
  | {
      kind: "heading_block";
      blockId: string;
      headingPath: string[];
      startOffset?: number;
      endOffset?: number;
    }
  | { kind: "text_lines"; startLine: number; endLine: number; startCol?: number; endCol?: number }
  | { kind: "sheet_range"; sheetName: string; a1Range: string }
  | { kind: "pdf_page"; page: number }
  | {
      kind: "pdf_region";
      page: number;
      unit: "normalized_page_0_1";
      rotation: 0 | 90 | 180 | 270;
      rects: Array<{ x: number; y: number; w: number; h: number }>;
      quote?: string;
    }
  | { kind: "slide_node"; slideIndex: number; shapeIndex?: number };

export interface DocumentOpenTicket {
  ticketId: string;
  docId: string;
  revisionId: string;
  revisionNo: number;
  etag: string;
  fileName: string;
  ext: string;
  detectedMime: string;
  sizeBytes: number;
  namespace:
    | "torchling-attachments"
    | "torchling-knowledge"
    | "torchling-artifacts"
    | "torchling-generated"
    | "torchling-temp";
  sourceLabel: string;
  isPinnedHistoricalRevision: boolean;
  derivedPerm: "read" | "comment" | "edit";
  canDownload: boolean;
  canShare: boolean;
  canDelete: boolean;
  canPromote: boolean;
  canConvertNative: boolean;
  canAiPropose: boolean;
  scopeToken: string; // 严格 43 字符无填充 base64url（32 字节随机值），TTL <= 15 分钟
  globalAclEpoch: number; // 全文档撤权水位（subject_user_id='*'）
  userAclEpoch: number; // 当前用户撤权水位
  expiresAt: string; // ISO-8601 UTC（<= issuedAt + 15min）
  contentUrl: string; // 无 Cookie 端点，必须带 Authorization: Bearer <scopeToken>
  mediaStreamUrl?: string; // 仅音视频下发：指向独立无 Cookie 域名主机（如 https://doc-stream.<domain> 或本机 http://doc-stream.localhost:54135）的短时签名流票端点（TTL <= 5 分钟），或客户端走 MSE/fetch credentials:"omit" 受控分片
  thumbnailUrl?: string;
  saveUrl?: string; // 仅 derivedPerm === "edit" 且非历史锁版时下发，否则严格省略
  annotationsUrl: string;
  wsRevokeChannel: {
    topic: string; // doc.acl:<org>:<docId>:<userId>:<sessionId>
    subscriptionToken: string;
    chat?: { botId: string; conversationId?: string; spaceId: string };
  };
  collab?: CollabDescriptor;
  wopiEligible?: boolean; // 仅服务端显式启用可选 Office 槽且格式匹配时为 true，默认 false
}

export interface SavePayload {
  baseRevisionId: string;
  baseEtag: string;
  contentType:
    | "text/markdown"
    | "text/plain"
    | "application/json"
    | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    | "text/csv"
    | "application/octet-stream";
  bodyUtf8?: string;
  bodyBase64?: string;
  logicalPatchSummary?: string;
}

export interface EditorSessionHandle {
  getPendingSavePayload(): Promise<SavePayload | null>;
  applyExternalRevision(nextTicket: DocumentOpenTicket): Promise<void>;
  highlightAnchor(anchor: DocumentAnchor): void;
  freezeReadOnly(reason: string): void;
  purgeAndBlank(reason: string): void;
  dispose(): void;
  updateAnnotations?(items: Annotation[]): void;
}

export interface DocumentEditorAdapter {
  readonly id: string;
  readonly displayName: string;
  readonly priority: number;
  readonly capabilities: readonly EditorCapability[];
  supports(
    ext: string,
    mime: string,
    mode: "view" | "comment" | "edit",
    ticket: DocumentOpenTicket,
  ): boolean;
  load(): Promise<void>;
  mount(
    container: HTMLElement,
    ticket: DocumentOpenTicket,
    callbacks: {
      onDirtyChange(dirty: boolean): void;
      onSelectionChange(anchor: DocumentAnchor | null, excerpt?: string): void;
      onSaveRequested(): Promise<void>;
      onAuthRevoked(event: {
        newGlobalAclEpoch?: number;
        newUserAclEpoch?: number;
        kind: "downgrade_readonly" | "downgrade_comment" | "revoke_read";
        reason: string;
      }): void;
      bootstrap?: {
        roomId: string;
        token: string;
        expiresAt: string;
        origin?: string;
        hostUrl?: string;
      };
      onShadowReview?: (id: string) => void;
      onCollabFreeze?(reason: string): void;
      onCollabRevoked?(event: AclRevokedEvent): void;
      onCollabRefresh?(event: AclRevokedEvent): Promise<void>;
      onConvertToNativeRequested?(): Promise<void>;
      signal?: AbortSignal;
      annotations?: Annotation[];
      onError?(error: unknown): void;
      onFallback?(): void;
      preparedCsv?: { ticketId: string; bytes: ArrayBuffer };
      onReadOnlyPreview?(): void;
      onPreviewResult?(result: PreviewResult): void;
      onSource?(text: string): void;
      onExport?(data: Blob, name: string): Promise<void>;
      renewMedia?(): Promise<Ticket>;
    },
  ): Promise<EditorSessionHandle>;
}
export type FileReference = {
  url?: string;
  name: string;
  size: number;
  mime?: string;
  space?: string | null;
  docId?: string;
  revisionId?: string;
  conversationId?: string;
  botId?: string;
};
export type Ticket = DocumentOpenTicket & { security_state?: string };
export type Revision = Pick<DocumentOpenTicket, "revisionNo" | "revisionId" | "etag"> & {
  createdAt: string;
  actorName?: string;
  actorType?: "bot" | "human" | "system_convert";
  workId?: string;
  parentRevisionId?: string;
};
export type Conflict = {
  code: "DOC_REVISION_CONFLICT";
  docId: string;
  baseRevision: Revision;
  currentRevision: Revision;
  threeWayDiff: {
    anchor: DocumentAnchor;
    baseText: string;
    currentText: string;
    proposedText: string;
  }[];
  nextActions: ("reload_current" | "merge_and_resubmit" | "discard_local")[];
};
export type Annotation = {
  anchor: DocumentAnchor;
  actorName?: string;
} & (
  | { id: string; bodyMd: string; annotationId?: string; body?: string }
  | { annotationId: string; body: string; id?: string; bodyMd?: string }
);
export function annotationText(note: Annotation) {
  return note.bodyMd ?? note.body ?? "";
}
export function annotationKey(note: Annotation) {
  return note.annotationId ?? note.id;
}
export type Suggestion = {
  patchId: string;
  rationale: string;
  baseRevisionId: string;
  baseEtag: string;
  ops: { op: string; anchor: DocumentAnchor; beforeText: string; afterText: string }[];
};
export type AccessEvent = Parameters<
  Parameters<DocumentEditorAdapter["mount"]>[2]["onAuthRevoked"]
>[0];
export type Callbacks = Parameters<DocumentEditorAdapter["mount"]>[2];
export type EditorControls = {
  save?: () => SavePayload | null;
  highlight?: (anchor: DocumentAnchor) => void;
  freeze?: () => void;
};
export type EditorProps = {
  ticket: Ticket;
  collab?: CollabDescriptor;
  callbacks: Callbacks;
  controls: EditorControls;
  signal: AbortSignal;
  blob: Blob;
  text: string;
  annotations: Annotation[];
  editable: boolean;
  fail: (error: unknown) => void;
};
export function canEdit(t: Ticket) {
  return t.derivedPerm === "edit" && !t.isPinnedHistoricalRevision && Boolean(t.saveUrl);
}
export function canComment(t: Ticket) {
  return t.derivedPerm !== "read" && !t.isPinnedHistoricalRevision;
}
export function base(t: Ticket) {
  return { baseRevisionId: t.revisionId, baseEtag: t.etag };
}
export function visibleLabel(value: string) {
  return value.replace(
    /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{32,}|[a-z0-9_-]{43,}/gi,
    "…",
  );
}
export function anchorLabel(anchor: DocumentAnchor) {
  switch (anchor.kind) {
    case "pdf_page":
      return `第 ${anchor.page} 页`;
    case "pdf_region":
      return `第 ${anchor.page} 页 · 选区`;
    case "heading_block":
      return visibleLabel(anchor.headingPath.join(" / ")) || "正文选区";
    case "text_lines":
      return `第 ${anchor.startLine}–${anchor.endLine} 行`;
    case "sheet_range":
      return visibleLabel(`${anchor.sheetName} · ${anchor.a1Range}`);
    case "slide_node":
      return `第 ${anchor.slideIndex} 张`;
  }
}
