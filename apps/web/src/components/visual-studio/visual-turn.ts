import type { CompanionAsset } from "@rakazo/contracts/companion-bridge";
import type { VisualIterateRequest } from "@rakazo/contracts/visual-studio";
import type { CompanionHostStore } from "../../shell-v3/workbench/companion-host-adapter";
import type { WorkbenchDocPaneActions } from "../../shell-v3/workbench/doc-pane-context";
import type { FileReference } from "../doc-host/types";
import { iterateVisualSession, VisualStudioApiError } from "./api";
import type { VisualDraftScope } from "./visual-draft-store";
import { splitElementKey, visualDraftStore } from "./visual-draft-store";

function mergeSlotId(conflictId: string): string {
  const at = conflictId.lastIndexOf(":");
  return at >= 0 ? conflictId.slice(at + 1) : conflictId;
}

export function visualTurn(
  scope: VisualDraftScope,
  baseRoundNo: number,
  composerText: string,
): VisualIterateRequest {
  const draft = visualDraftStore.get(scope);
  const collectChoices = () => {
    const wantElements = [];
    const avoidElements = [];
    for (const [key, decision] of Object.entries(draft.decisions)) {
      const pair = splitElementKey(key);
      if (decision === "want") wantElements.push(pair);
      if (decision === "avoid") avoidElements.push(pair);
    }
    return { wantElements, avoidElements };
  };

  const collectAllowMergeSlots = () =>
    draft.conflicts
      .filter((conflict) => conflict.resolved === "keep_both")
      .map((conflict) => mergeSlotId(conflict.id))
      .filter((id) => /^[a-zA-Z0-9_-]{1,64}$/.test(id))
      .slice(0, 32);

  const { wantElements, avoidElements } = collectChoices();
  const allowMergeSlots = collectAllowMergeSlots();
  const notes = draft.sketchGroups.map((group) => group.note?.trim()).filter(Boolean);
  const prompt =
    draft.sketchGroups.length <= 1
      ? composerText.trim() || notes[0] || undefined
      : [composerText.trim(), ...notes].filter(Boolean).join(" ") || undefined;

  return {
    baseRoundNo: baseRoundNo,
    ...(draft.selectedRoundNo && draft.selectedRoundNo !== baseRoundNo
      ? { underlayTarget: `draft:${draft.selectedRoundNo}` }
      : {}),
    ...(draft.referenceId ? { referenceId: draft.referenceId } : {}),
    ...(prompt ? { prompt } : {}),
    sketchGroups: visualDraftStore.toIterateSketchGroups(scope),
    ...(wantElements.length ? { wantElements } : {}),
    ...(avoidElements.length ? { avoidElements } : {}),
    ...(allowMergeSlots.length ? { allowMergeSlots } : {}),
  };
}

export async function submitVisualTurn(
  scope: VisualDraftScope,
  baseRoundNo: number,
  text: string,
  store: CompanionHostStore,
) {
  const previous = visualDraftStore.get(scope);
  try {
    const session = await iterateVisualSession(
      scope,
      scope.sessionId,
      visualTurn(scope, baseRoundNo, text),
    );
    if (store.getSnapshot().draftContext?.sessionId !== scope.sessionId) return;
    if (visualDraftStore.get(scope) === previous) {
      visualDraftStore.clearAll(scope);
      visualDraftStore.setUnderlay(scope, session.currentRoundNo);
      store.setDraftContext(null);
    }
    store.applyTurnPatch({
      session,
      references: session.references,
      versions: session.versions,
      draft: session.versions.at(-1) ?? null,
      busy: session.busy,
    });
    await store.invalidateCard(scope.sessionId);
  } catch (error) {
    if (error instanceof VisualStudioApiError && error.status === 409) {
      store.setReturnBannerVisible(true);
      throw new Error("已有新版本，请核对底图后再发送");
    }
    throw error;
  }
}

export async function visualAssetFile(
  scope: Omit<VisualDraftScope, "sessionId">,
  asset: CompanionAsset & { recipe?: boolean },
  signal: AbortSignal,
): Promise<FileReference> {
  const file = {
    name: asset.recipe ? "视觉方案配方.json" : "视觉方案.png",
    size: 0,
    space: scope.spaceId,
  };
  if (asset.docAssetId) {
    return { ...file, docId: asset.docAssetId };
  }
  const { client } = await import("../../shell-v3/file-spaces/client");
  const request = client(signal, scope.spaceId);
  const { spaces } = await request<{
    spaces: {
      id: string;
      kind: string;
      native: string | null;
      authority: boolean;
      permission: string;
    }[];
  }>("catalog");
  const disk = spaces.find((d) =>
    scope.scopeType === "bot_thread"
      ? d.kind === "private" && d.authority && d.permission === "manage"
      : d.kind === "project" && d.native === scope.spaceId,
  );
  if (!disk || !asset.entryId) throw new Error("微盘暂不可用");
  return {
    ...file,
    url:
      "/api/v1/torchling/file-spaces/read?" +
      new URLSearchParams({ space: disk.id, id: asset.entryId }),
  };
}
export async function openVisualAsset(
  scope: Omit<VisualDraftScope, "sessionId">,
  asset: CompanionAsset & { recipe?: boolean },
  pane: WorkbenchDocPaneActions,
) {
  pane.openDoc(await visualAssetFile(scope, asset, AbortSignal.timeout(15000)));
}
