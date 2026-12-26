import type { CompanionSummaryChip } from "@rakazo/contracts/companion-bridge";
import type { VisualSketchGroup } from "@rakazo/contracts/visual-studio";
import { useSyncExternalStore } from "react";
import type { VisualColorSlot } from "./palette";

export type VisualDraftScope = {
  orgId: string;
  spaceId: string;
  scopeType: "bot_thread" | "managed_group";
  scopeId: string;
  sessionId: string;
  userId: string;
};

export type DraftPoint = { x: number; y: number };

export type DraftSketchGroup = {
  id: string;
  colorSlot: VisualColorSlot;
  strokes: DraftPoint[][];
  note?: string;
};

export type ElementDecision = "default" | "want" | "avoid";

export type DraftConflict = {
  id: string;
  label: string;
  resolved?: "replace" | "keep_both";
};

export type VisualDraftState = {
  sketchGroups: DraftSketchGroup[];
  activeGroupId: string | null;
  decisions: Record<string, ElementDecision>;
  elementLabels: Record<string, string>;
  underlayRoundNo: number;
  referenceId?: string;
  viewingTab: "canvas" | "library";
  hoverGroupId: string | null;
  conflicts: DraftConflict[];
  selectedRoundNo: number;
};

export type VisualDraftSnapshot = VisualDraftState & {
  hasActionableChanges: boolean;
  hasUnsentSketches: boolean;
  summaryChips: CompanionSummaryChip[];
};

const STORAGE_PREFIX = "torchling.visual-draft.";
const EMPTY: VisualDraftState = {
  sketchGroups: [],
  activeGroupId: null,
  decisions: {},
  elementLabels: {},
  underlayRoundNo: 0,
  viewingTab: "canvas",
  hoverGroupId: null,
  conflicts: [],
  selectedRoundNo: 0,
};

export function visualDraftIsolationKey(scope: VisualDraftScope): string {
  return `${scope.orgId}:${scope.spaceId}:${scope.scopeType}:${scope.scopeId}:${scope.sessionId}:${scope.userId}`;
}

function cloneState(state: VisualDraftState): VisualDraftState {
  return {
    ...state,
    sketchGroups: state.sketchGroups.map((group) => ({
      ...group,
      strokes: group.strokes.map((stroke) => stroke.map((point) => ({ ...point }))),
    })),
    decisions: { ...state.decisions },
    elementLabels: { ...state.elementLabels },
    conflicts: state.conflicts.map((conflict) => ({ ...conflict })),
  };
}

function hasUnsentSketches(state: VisualDraftState): boolean {
  return state.sketchGroups.some((group) => group.strokes.some((stroke) => stroke.length > 0));
}

function hasElementChanges(state: VisualDraftState): boolean {
  return Object.values(state.decisions).some((value) => value === "want" || value === "avoid");
}

function deriveChips(state: VisualDraftState): CompanionSummaryChip[] {
  const chips: CompanionSummaryChip[] = [];
  if (state.underlayRoundNo > 0) {
    chips.push({
      id: `underlay:${state.underlayRoundNo}`,
      kind: "underlay",
      label: `基于第 ${state.underlayRoundNo} 版`,
      removable: false,
      tone: "neutral",
    });
  }
  for (const conflict of state.conflicts) {
    if (conflict.resolved) continue;
    chips.push({
      id: conflict.id,
      kind: "conflict",
      label: conflict.label,
      removable: false,
      tone: "warning",
    });
  }
  state.sketchGroups.forEach((group, index) => {
    if (!group.strokes.some((stroke) => stroke.length > 0)) return;
    chips.push({
      id: group.id,
      kind: "sketch",
      label: `标注 ${index + 1}`,
      colorToken: group.colorSlot,
      removable: true,
      tone: "neutral",
    });
  });
  for (const [id, decision] of Object.entries(state.decisions)) {
    if (decision === "default") continue;
    chips.push({
      id,
      kind: decision,
      label: state.elementLabels[id] ?? id,
      removable: true,
      tone: decision === "want" ? "positive" : "negative",
    });
  }
  return chips;
}

function snapshotOf(state: VisualDraftState): VisualDraftSnapshot {
  const unsent = hasUnsentSketches(state);
  return {
    ...cloneState(state),
    hasUnsentSketches: unsent,
    hasActionableChanges:
      unsent || hasElementChanges(state) || state.conflicts.some((c) => !c.resolved),
    summaryChips: deriveChips(state),
  };
}

function readStorage(key: string): VisualDraftState | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VisualDraftState;
    if (!parsed || !Array.isArray(parsed.sketchGroups)) return null;
    return { ...EMPTY, ...parsed };
  } catch {
    return null;
  }
}

function writeStorage(key: string, state: VisualDraftState): void {
  try {
    sessionStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(state));
  } catch {
    /* storage may be unavailable */
  }
}

function removeStorage(key: string): void {
  try {
    sessionStorage.removeItem(STORAGE_PREFIX + key);
  } catch {
    /* storage may be unavailable */
  }
}

class VisualDraftStore {
  private memory = new Map<string, VisualDraftState>();
  private listeners = new Map<string, Set<() => void>>();
  private snapshots = new Map<string, VisualDraftSnapshot>();
  private activeUserId: string | null = null;

  bindUser(userId: string): void {
    if (this.activeUserId && this.activeUserId !== userId) {
      this.destroyForUser(this.activeUserId);
    }
    this.activeUserId = userId;
  }

  private ensure(scope: VisualDraftScope): VisualDraftState {
    this.bindUser(scope.userId);
    const key = visualDraftIsolationKey(scope);
    const existing = this.memory.get(key);
    if (existing) return existing;
    const stored = readStorage(key) ?? cloneState(EMPTY);
    this.memory.set(key, stored);
    this.snapshots.set(key, snapshotOf(stored));
    return stored;
  }

  get(scope: VisualDraftScope): VisualDraftSnapshot {
    this.ensure(scope);
    const key = visualDraftIsolationKey(scope);
    return this.snapshots.get(key) ?? snapshotOf(EMPTY);
  }

  subscribe(scope: VisualDraftScope, listener: () => void): () => void {
    const key = visualDraftIsolationKey(scope);
    this.ensure(scope);
    const set = this.listeners.get(key) ?? new Set();
    set.add(listener);
    this.listeners.set(key, set);
    return () => {
      set.delete(listener);
    };
  }

  private commit(scope: VisualDraftScope, next: VisualDraftState): void {
    const key = visualDraftIsolationKey(scope);
    if (this.memory.get(key) === next) return;
    this.memory.set(key, next);
    this.snapshots.set(key, snapshotOf(next));
    writeStorage(key, next);
    for (const listener of this.listeners.get(key) ?? []) listener();
  }

  update(scope: VisualDraftScope, patch: (current: VisualDraftState) => VisualDraftState): void {
    const current = this.ensure(scope);
    const next = patch(cloneState(current));
    if (next === current) return;
    this.commit(scope, next);
  }

  setViewingTab(scope: VisualDraftScope, viewingTab: "canvas" | "library"): void {
    this.update(scope, (state) => ({ ...state, viewingTab }));
  }

  setUnderlay(scope: VisualDraftScope, underlayRoundNo: number): void {
    this.update(scope, (state) => {
      if (state.underlayRoundNo === underlayRoundNo && state.selectedRoundNo === underlayRoundNo) {
        return state;
      }
      return { ...state, underlayRoundNo, selectedRoundNo: underlayRoundNo };
    });
  }

  setSelectedRound(scope: VisualDraftScope, selectedRoundNo: number): void {
    this.update(scope, (state) => ({ ...state, selectedRoundNo }));
  }

  setReferenceId(scope: VisualDraftScope, referenceId: string | undefined): void {
    this.update(scope, (state) => ({ ...state, referenceId }));
  }

  setHoverGroup(scope: VisualDraftScope, hoverGroupId: string | null): void {
    this.update(scope, (state) => ({ ...state, hoverGroupId }));
  }

  startGroup(scope: VisualDraftScope, colorSlot: VisualColorSlot): string {
    const id = `grp_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    this.update(scope, (state) => ({
      ...state,
      sketchGroups: [...state.sketchGroups, { id, colorSlot, strokes: [] }],
      activeGroupId: id,
    }));
    return id;
  }

  selectGroup(scope: VisualDraftScope, groupId: string): void {
    this.update(scope, (state) => ({ ...state, activeGroupId: groupId }));
  }

  addStroke(scope: VisualDraftScope, points: DraftPoint[]): void {
    if (points.length === 0) return;
    this.update(scope, (state) => {
      let groups = state.sketchGroups;
      let active = state.activeGroupId;
      if (!active || !groups.some((group) => group.id === active)) {
        const id = `grp_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
        const colorSlot = ((groups.length % 5) + 1) as VisualColorSlot;
        groups = [...groups, { id, colorSlot, strokes: [] }];
        active = id;
      }
      return {
        ...state,
        activeGroupId: active,
        sketchGroups: groups.map((group) =>
          group.id === active ? { ...group, strokes: [...group.strokes, points] } : group,
        ),
      };
    });
  }

  setGroupNote(scope: VisualDraftScope, groupId: string, note: string): void {
    this.update(scope, (state) => ({
      ...state,
      sketchGroups: state.sketchGroups.map((group) =>
        group.id === groupId ? { ...group, note } : group,
      ),
    }));
  }

  removeGroup(scope: VisualDraftScope, groupId: string): void {
    this.update(scope, (state) => {
      const sketchGroups = state.sketchGroups.filter((group) => group.id !== groupId);
      return {
        ...state,
        sketchGroups,
        activeGroupId:
          state.activeGroupId === groupId ? (sketchGroups.at(-1)?.id ?? null) : state.activeGroupId,
      };
    });
  }

  setElementDecision(
    scope: VisualDraftScope,
    key: string,
    decision: ElementDecision,
    label: string,
  ): void {
    this.update(scope, (state) => {
      const decisions = { ...state.decisions };
      if (decision === "default") delete decisions[key];
      else decisions[key] = decision;
      return {
        ...state,
        decisions,
        elementLabels: { ...state.elementLabels, [key]: label },
      };
    });
  }

  setConflicts(scope: VisualDraftScope, conflicts: DraftConflict[]): void {
    this.update(scope, (state) => ({ ...state, conflicts }));
  }

  resolveConflict(scope: VisualDraftScope, id: string, choice: "replace" | "keep_both"): void {
    this.update(scope, (state) => ({
      ...state,
      conflicts: state.conflicts.map((conflict) =>
        conflict.id === id ? { ...conflict, resolved: choice } : conflict,
      ),
    }));
  }

  clearSketches(scope: VisualDraftScope): void {
    this.update(scope, (state) => ({
      ...state,
      sketchGroups: [],
      activeGroupId: null,
      hoverGroupId: null,
    }));
  }

  clearAll(scope: VisualDraftScope): void {
    this.commit(
      scope,
      cloneState({ ...EMPTY, underlayRoundNo: this.ensure(scope).underlayRoundNo }),
    );
  }

  destroy(scope: VisualDraftScope): void {
    const key = visualDraftIsolationKey(scope);
    this.memory.delete(key);
    this.snapshots.delete(key);
    removeStorage(key);
    for (const listener of this.listeners.get(key) ?? []) listener();
  }

  destroyForUser(userId: string): void {
    for (const key of [...this.memory.keys(), ...this.listStoredKeys()]) {
      if (key.endsWith(`:${userId}`)) {
        this.memory.delete(key);
        this.snapshots.delete(key);
        removeStorage(key);
        for (const listener of this.listeners.get(key) ?? []) listener();
      }
    }
  }

  destroyAll(): void {
    const keys = new Set([...this.memory.keys(), ...this.listStoredKeys()]);
    this.memory.clear();
    this.snapshots.clear();
    for (const key of keys) removeStorage(key);
    for (const set of this.listeners.values()) {
      for (const listener of set) listener();
    }
  }

  private listStoredKeys(): string[] {
    const keys: string[] = [];
    try {
      for (let i = 0; i < sessionStorage.length; i += 1) {
        const name = sessionStorage.key(i);
        if (name?.startsWith(STORAGE_PREFIX)) keys.push(name.slice(STORAGE_PREFIX.length));
      }
    } catch {
      /* storage may be unavailable */
    }
    return keys;
  }

  toIterateSketchGroups(scope: VisualDraftScope): VisualSketchGroup[] {
    return this.get(scope)
      .sketchGroups.filter((group) => group.strokes.some((stroke) => stroke.length > 0))
      .slice(0, 5)
      .map((group) => ({
        id: group.id,
        colorSlot: group.colorSlot,
        strokes: group.strokes.filter((stroke) => stroke.length > 0).slice(0, 64),
        ...(group.note ? { note: group.note } : {}),
      }));
  }
}

export const visualDraftStore = new VisualDraftStore();

export function useVisualDraft(scope: VisualDraftScope): VisualDraftSnapshot {
  return useSyncExternalStore(
    (listener) => visualDraftStore.subscribe(scope, listener),
    () => visualDraftStore.get(scope),
    () => visualDraftStore.get(scope),
  );
}

export function elementChoiceKey(refId: string, elementId: string): string {
  return `${refId}:${elementId}`;
}

export function splitElementKey(key: string): { refId: string; elementId: string } {
  const at = key.indexOf(":");
  return { refId: key.slice(0, at), elementId: key.slice(at + 1) };
}
