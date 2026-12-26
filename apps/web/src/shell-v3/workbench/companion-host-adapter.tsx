import type {
  ApplyTurnPatchPayload,
  CommitApprovalPayload,
  CompanionAsset,
  CompanionHostAdapter,
  RevokeOrClosePayload,
  SetDraftContextPayload,
  TorchlingCompanionBridge,
} from "@rakazo/contracts/companion-bridge";
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";

export type CompanionHostSnapshot = {
  draftContext: SetDraftContextPayload | null;
  turnPatch: ApplyTurnPatchPayload | null;
  lastApproval: CommitApprovalPayload | null;
  lastRevoke: RevokeOrClosePayload | null;
  reviewFirst: boolean;
  returnBannerVisible: boolean;
  pendingAsset: CompanionAsset | null;
};

export type CompanionHostStore = CompanionHostAdapter &
  TorchlingCompanionBridge & {
    getSnapshot(): CompanionHostSnapshot;
    subscribe(listener: () => void): () => void;
    setReturnBannerVisible(visible: boolean): void;
  };

const EMPTY_SNAPSHOT: CompanionHostSnapshot = {
  draftContext: null,
  turnPatch: null,
  lastApproval: null,
  lastRevoke: null,
  reviewFirst: false,
  returnBannerVisible: false,
  pendingAsset: null,
};

function hasServerApprovalIds(approval: CommitApprovalPayload): boolean {
  return Boolean(approval.finalEntryId || approval.finalDocAssetId);
}

export function createCompanionHostStore(
  actions?: Pick<CompanionHostAdapter, "invalidateCard" | "openAsset">,
): CompanionHostStore {
  let snapshot: CompanionHostSnapshot = EMPTY_SNAPSHOT;
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of [...listeners]) listener();
  };

  const patch = (next: Partial<CompanionHostSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    emit();
  };

  return {
    version: "1.0",
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setDraftContext(context) {
      patch({
        draftContext: context,
        reviewFirst: Boolean(context?.hasActionableChanges),
      });
    },
    applyTurnPatch(turnPatch) {
      patch({ turnPatch });
    },
    commitApproval(approval) {
      if (!hasServerApprovalIds(approval)) return;
      patch({ lastApproval: approval });
    },
    revokeOrClose(event) {
      snapshot = {
        ...EMPTY_SNAPSHOT,
        lastRevoke: event,
      };
      emit();
    },
    setReviewFirst(reviewFirst) {
      patch({ reviewFirst });
    },
    invalidateCard(sessionId) {
      return actions?.invalidateCard(sessionId);
    },
    openAsset(asset) {
      if (actions) return actions.openAsset(asset);
      patch({ pendingAsset: asset });
    },
    setReturnBannerVisible(visible) {
      patch({ returnBannerVisible: visible });
    },
  };
}

const CompanionHostContext = createContext<CompanionHostStore | null>(null);

const revokedListeners = new Set<(event: RevokeOrClosePayload) => void>();

export function subscribeCompanionRevoked(listener: (event: RevokeOrClosePayload) => void) {
  revokedListeners.add(listener);
  return () => {
    revokedListeners.delete(listener);
  };
}

export function notifyCompanionRevoked(event: RevokeOrClosePayload) {
  for (const listener of [...revokedListeners]) listener(event);
}

export function CompanionHostProvider({
  children,
  store: provided,
}: {
  children: ReactNode;
  store?: CompanionHostStore;
}) {
  const store = useMemo(() => provided ?? createCompanionHostStore(), [provided]);
  useEffect(() => subscribeCompanionRevoked((event) => store.revokeOrClose(event)), [store]);
  return <CompanionHostContext.Provider value={store}>{children}</CompanionHostContext.Provider>;
}

const noopSubscribe = () => () => {};
const getEmptySnapshot = () => EMPTY_SNAPSHOT;

export function useCompanionHost(): CompanionHostStore | null {
  return useContext(CompanionHostContext);
}

export function useCompanionHostSnapshot(): CompanionHostSnapshot {
  const store = useContext(CompanionHostContext);
  return useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : getEmptySnapshot,
    getEmptySnapshot,
  );
}

export function useCompanionReviewFirst(): boolean {
  return useCompanionHostSnapshot().reviewFirst;
}

export function useCompanionHasActionableChanges(): boolean {
  return Boolean(useCompanionHostSnapshot().draftContext?.hasActionableChanges);
}
