import { createHash, randomUUID } from "node:crypto";
import type {
  A4Ports,
  RecallAndStopState,
  Ref,
  Scope,
  StageATx,
  Trace,
} from "@rakazo/contracts/stage-a";
import { OperationSchema } from "@rakazo/contracts/stage-a";
import type { Branch } from "./stop.js";
import { disposition } from "./stop.js";

export function fingerprint(...target: unknown[]) {
  return createHash("sha256").update(JSON.stringify(target)).digest("hex");
}
export interface Root {
  origin: Trace;
  revision: string;
  sender: string;
  dispositionId?: string;
  branches: Branch[];
}
export interface TurnTransaction {
  // Must check visibility before lookup, lock root before descendants and pin the revision.
  lock(origin: Trace, scope?: Scope): Promise<Root>;
  readDecision(actor: string, key: string, digest: string): Promise<boolean>;
  cancelPending(root: Root, id: string): Promise<void>;
  record(
    root: Root,
    id: string,
    key: string,
    digest: string,
    state: RecallAndStopState,
  ): Promise<void>;
  commit(root: Root, state: RecallAndStopState): Promise<Ref>;
}
export function bindTurns(
  resolve: (handle: StageATx) => TurnTransaction,
): Pick<A4Ports, "commitTurn" | "checkActive" | "recallAndStop"> {
  return {
    async checkActive(origin, handle, signal) {
      const root = await resolve(handle).lock(origin);
      signal.throwIfAborted();
      return root.dispositionId
        ? disposition(root.dispositionId, root.branches)
        : { state: "active" as const };
    },
    async commitTurn(handle, origin, state, signal) {
      const db = resolve(handle),
        root = await db.lock(origin);
      signal.throwIfAborted();
      if (
        root.dispositionId &&
        (state.state === "active" ||
          state.dispositionId !== root.dispositionId ||
          state.state === "completed")
      )
        throw Error("撤回后不能再提交完成");
      return db.commit(root, state);
    },
    async recallAndStop(scope, origin, key, handle, signal) {
      const db = resolve(handle),
        root = await db.lock(origin, scope);
      OperationSchema.parse(key);
      if (
        root.sender !== scope.userId ||
        key.actor !== scope.userId ||
        key.orgId !== scope.orgId ||
        key.rootId !== root.origin.turnId ||
        key.action !== "recall" ||
        root.origin.messageId !== origin.messageId
      )
        throw Error("仅本人可撤回这条消息");
      const replay = await db.readDecision(key.actor, key.operationId, key.digest);
      const id = root.dispositionId ?? randomUUID();
      if (replay && !root.dispositionId) throw Error("无法确认撤回结果");
      signal.throwIfAborted();
      if (!root.dispositionId) await db.cancelPending(root, id);
      const state = disposition(id, root.branches);
      if (!replay) await db.record(root, id, key.operationId, key.digest, state);
      return state;
    },
  };
}
