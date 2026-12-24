import type { DocumentPermission } from "./core.js";

export type CollabEngine = "yjs" | "office";
export type CollabMode = "readonly" | "comment" | "edit";
export type CollabPhase = "active" | "draining" | "closed" | "revoked";

/** Public metadata. Construct from an allowlist and a verified document UUID, without credentials. */
export interface CollabDescriptor {
  readonly engine: CollabEngine;
  readonly mode: CollabMode;
  readonly capabilities: readonly (
    | "view"
    | "comment"
    | "edit"
    | "presence"
    | "track_changes"
    | "export_original"
  )[];
  readonly sessionUrl: `/api/v1/torchling/documents/${string}/collab/session`;
  readonly limits: {
    readonly maxDocumentBytes: number;
    readonly maxParticipants?: number;
    readonly maxFrameBytes?: number;
    readonly maxAwarenessBytes?: number;
  };
  /** ISO 8601 UTC. */
  readonly expiresAt: string;
}

// Internal only. A new generation always gets a new roomId, even for the same revision.
export interface CollabRoom {
  readonly org: string;
  readonly docId: string;
  readonly roomId: string;
}

export interface RoomBinding extends CollabRoom {
  readonly ticketId: string;
  readonly userId: string;
  readonly memberId: string;
  readonly sessionId: string;
  readonly botId?: string;
  readonly conversationId?: string;
  readonly baseRevisionId: string;
  readonly baseEtag: string;
  readonly globalEpoch: number;
  readonly userEpoch: number;
  readonly derivedPerm: DocumentPermission;
  /** ISO 8601 UTC, strictly earlier than the authorizing ticket's expiry. */
  readonly expiresAt: string;
}

// A refresh invalidates the current ticket even when another participant was the target.
export type AclRevokedEvent = {
  type: "acl.revoked";
  topic: string;
  docId: string;
  newGlobalAclEpoch: number;
  newUserAclEpoch?: number;
} & (
  | { kind: "revoke_read"; clientDirective: "purge_and_blank_immediately" }
  | {
      kind: "downgrade_readonly" | "downgrade_comment" | "refresh";
      clientDirective: "freeze_readonly_and_reissue_read_ticket";
    }
);

export interface CollabPort {
  readonly engine: CollabEngine;
  open(binding: RoomBinding): Promise<CollabDescriptor>;
  freeze(room: CollabRoom): Promise<void>;
  revoke(room: CollabRoom, event: AclRevokedEvent): Promise<void>;
  checkpoint(
    binding: RoomBinding,
  ): Promise<
    | { kind: "pending"; requestId: string }
    | { kind: "snapshot"; receiptId: string }
    | { kind: "published"; revisionId: string; etag: string }
  >;
  close(room: CollabRoom): Promise<void>;
}

// The caller supplies the current transaction's locked document, never client assertions.
// Reject legacy writes in active/draining rooms. Before committing, recheck channel, generation,
// live ticket, identity, source ACL, edit permission, revision, etag and both epochs under lock.
export interface CollabWriteGuard<Locked = unknown> {
  assertCanWrite(
    locked: Locked,
    write:
      | { channel: CollabEngine; binding: RoomBinding }
      | {
          channel: "save" | "restore" | "wopi" | "range" | "ai_apply";
          binding?: never;
          baseRevisionId: string;
          baseEtag: string;
        },
  ): Promise<void>;
}

// Private adapter result. A verified callback still needs authorization and a durable receipt.
export type OfficeCallback = {
  documentKey: string;
  participantIds: readonly string[];
} & (
  | { kind: "presence" | "closed" | "save_failed" | "snapshot_failed" }
  | { kind: "snapshot"; requestId: string; downloadUrl: string }
  | { kind: "final"; downloadUrl: string }
);

export interface OfficeCollabProvider {
  /** Only the isolated editor host consumes the signed configuration. */
  createConfig(input: {
    documentKey: string;
    participantId: string;
    participantName?: string;
    downloadId: string;
    fileName: string;
    mode: CollabMode;
    canDownload: boolean;
  }): Promise<Readonly<Record<string, unknown>>>;
  /** Verify the signed request against the requested opaque download ID or throw. */
  verifyDownload(request: Request, downloadId: string): Promise<void>;
  verifyCallback(request: Request): Promise<OfficeCallback>;
  /** Resolves on command acknowledgement. Only a verified callback confirms the snapshot. */
  forceSave(documentKey: string, requestId: string): Promise<void>;
  /** Omit the participant to disconnect the entire generation. */
  drop(documentKey: string, participantId?: string): Promise<void>;
}
