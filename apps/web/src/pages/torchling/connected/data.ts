import { useTimeout } from "@rakazo/chat-ui/hooks";
import { deadlineSignal } from "@rakazo/core";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { followStream } from "../../../lib/query/follow-stream";
import { recheckSessionOnUnauthorized, rpc } from "../../../lib/query/rpc";
import type { ConnectedSection, SectionAccount } from "./model";
import { scheduleBlocks } from "./model";
import { fetchWorkItems, WaveError, workScheduleKey } from "./wave5/schedule-work-api";

/** The signed-in member's directory, read from the same endpoint the workspace shell opens with. */
export type WorkspaceDirectory = {
  uid: string;
  admin?: boolean;
  spaces: { id: string; kind: string; manager?: boolean }[];
};

// A shared directory may be browsable without allowing work in that space.
export function scheduleSpaces(spaces: WorkspaceDirectory["spaces"]) {
  return spaces
    .filter(
      ({ kind, manager }) =>
        kind === "private" ||
        kind === "project" ||
        kind === "ai-organization" ||
        (kind === "shared" && manager === true),
    )
    .map(({ id }) => id);
}

/** What the read-only accounts route answers for one section. */
export type ConnectedAccounts = {
  uid: string;
  spaceId: string;
  section: ConnectedSection;
  accounts: SectionAccount[];
  content: {
    available: boolean;
    reason?: string;
    preview?: boolean;
    readOnly?: boolean;
    canSend?: boolean;
    external?: boolean;
    accountId?: string;
  };
};

const directoryKey = (uid: string) => ["torchling", "directory", uid] as const;

/** A refusal the page shows as a state, never as data: a switched account or a closed workspace. */
export class ConnectedAccessError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ConnectedAccessError";
  }
}

/**
 * Standalone readers have no shell directory. The workspace passes its live query
 * to the reader instead, retaining its authorization checks and subscription headers.
 */
export function useWorkspaceDirectory(uid: string) {
  return useQuery({
    queryKey: directoryKey(uid),
    queryFn: async ({ signal }): Promise<WorkspaceDirectory> => {
      const response = await fetch("/api/v1/torchling/workspaces", {
        cache: "no-store",
        credentials: "include",
        mode: "same-origin",
        redirect: "error",
        signal,
      });
      if (response.status === 401) {
        recheckSessionOnUnauthorized(401);
        throw new ConnectedAccessError("UNAUTHENTICATED", "登录状态已变化");
      }
      if (!response.ok) throw new Error("workspace-unavailable");
      return (await response.json()) as WorkspaceDirectory;
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: "always",
  });
}

/**
 * The caller's own connection rows for one section, resolved by the server from the session and
 * the private workspace. The key carries the account and space, and the cache is dropped on
 * unmount, so switching account never paints the previous account's rows.
 */
export function useConnectedAccounts(
  uid: string,
  section: ConnectedSection,
  spaceId: string | undefined,
) {
  return useQuery({
    queryKey: ["torchling", uid, "connected", section, spaceId ?? null],
    enabled: Boolean(spaceId),
    queryFn: async ({ signal }): Promise<ConnectedAccounts> => {
      if (!spaceId) throw new ConnectedAccessError("NO_PRIVATE_SPACE", "私人工作台不可用");
      const response = await fetch(`/api/v1/torchling/connected/accounts?section=${section}`, {
        cache: "no-store",
        credentials: "include",
        mode: "same-origin",
        redirect: "error",
        headers: { "x-rakazo-space-id": spaceId },
        signal: section === "mail" ? deadlineSignal(8_000, signal) : signal,
      });
      if (response.status === 401) {
        recheckSessionOnUnauthorized(401);
        throw new ConnectedAccessError("UNAUTHENTICATED", "登录状态已变化");
      }
      if (response.status === 404 || response.status === 501)
        throw new ConnectedAccessError("UNAVAILABLE", "连接服务暂不可用");
      if (!response.ok) {
        const failure = (await response.json().catch((e: unknown) => {
          if (e instanceof SyntaxError) return null;
          throw e;
        })) as {
          code?: string;
          error?: string;
        } | null;
        if (response.status === 400 || response.status === 403 || response.status === 409) {
          throw new ConnectedAccessError(
            failure?.code ?? "FORBIDDEN",
            failure?.error ?? "当前账号无权读取",
          );
        }
        throw new Error("connected-unavailable");
      }
      const accounts = (await response.json()) as ConnectedAccounts;
      if (accounts.uid !== uid || accounts.section !== section || accounts.spaceId !== spaceId) {
        throw new ConnectedAccessError("ACCOUNT_CHANGED", "登录账号已变化");
      }
      return accounts;
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: "always",
  });
}

/**
 * The existing connection-change notification: the server publishes an `integrations` signal
 * after a connection is begun, completed, renamed or revoked, so the page re-reads its accounts
 * instead of polling. The stream is scoped to the private workspace the page reads.
 */
export function useConnectedSignals(
  spaceId: string | undefined,
  refresh: (initial: boolean) => void,
) {
  const [batch, enqueue] = useState<{ spaceId: string; initial: boolean }>();
  // The opening roster and integrations frames describe the same snapshot.
  useTimeout(
    () => {
      enqueue(undefined);
      if (batch && batch.spaceId === spaceId) refresh(batch.initial);
    },
    batch ? 40 : null,
    batch,
  );
  useEffect(() => {
    if (!spaceId) return;
    const opening = new Set(["roster", "integrations"]);
    return followStream(
      (signal) => rpc.notifications.subscribe(undefined, { signal, context: { spaceId } }),
      (frame) => {
        if (frame.type !== "integrations" && frame.type !== "roster") return;
        const initial = opening.delete(frame.type);
        if (!initial) opening.clear();
        enqueue((pending) =>
          pending?.spaceId === spaceId && (!pending.initial || initial)
            ? pending
            : { spaceId, initial },
        );
      },
    );
  }, [spaceId]);
}

export function useWorkSchedule(uid: string, from: string, to: string, spaces?: string[]) {
  const viewerTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const scope = [...new Set(spaces)].sort();
  return useQuery({
    queryKey: [...workScheduleKey, uid, viewerTz, from, to, scope],
    queryFn: async ({ signal }) => {
      const result = await Promise.allSettled(
        scope.map(async (space) => {
          const feed = await fetchWorkItems(uid, from, to, viewerTz, signal, space);
          return scheduleBlocks(feed)
            .filter((b) => !b.spaceId || b.spaceId === space)
            .map((b) => (b.spaceId ? b : { ...b, spaceId: space }));
        }),
      );
      for (const entry of result) {
        if (
          entry.status === "rejected" &&
          entry.reason instanceof WaveError &&
          entry.reason.status === 401
        )
          throw entry.reason;
      }
      const first = result[0];
      if (first?.status === "rejected" && result.every((x) => x.status === "rejected"))
        throw first.reason;
      return {
        rows: result.flatMap((entry) => (entry.status === "fulfilled" ? entry.value : [])),
        partial: result.some((entry) => entry.status === "rejected"),
      };
    },
    enabled: !!uid && !!spaces?.length,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: "always",
  });
}
