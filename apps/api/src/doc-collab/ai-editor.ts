import { createHash, randomUUID } from "node:crypto";
import type { CollabRoom, RoomBinding } from "@rakazo/contracts/doc-engine";
import * as Y from "yjs";
import type { NativeRoom } from "./room.js";
import type { Snapshot } from "./schema.js";
import { bodyField } from "./schema.js";

type Base = Pick<
  RoomBinding,
  "org" | "docId" | "roomId" | "globalEpoch" | "baseRevisionId" | "baseEtag"
>;
export interface Run extends CollabRoom {
  runId: string;
  botId: string;
  workId: string;
  attemptId: string;
  userId: string;
}
type Batch = {
  actorType: "bot";
  run: Run;
  base: Base;
  blockId: string;
  startOffset: number;
  endOffset: number;
  beforeText: string;
  afterText: string;
  suggestionId: string;
};
export interface BotApi {
  // Suggestions are independent of the shared document and survive a refused batch.
  suggest(block: { id: string; blockId: string; text: string; run: Run | null }): Promise<void>;
  resolveRun?(run: Run): Promise<(Run & { recalled: boolean }) | null>;
  directPolicy?(batch: Batch): Promise<{
    taskBound: boolean;
    explicitDocumentWrite: boolean;
    actorAndBotOrRole: boolean;
    allowed: boolean;
    approvalRequired: boolean;
    submittedOrApproved: boolean;
  }>;
  patchPlan?(batch: Batch): Promise<boolean>;
  // Re-resolve the run, both principals, recall, policy, patchPlan and generation
  // under the write lock before CAS. A ticket is never part of this request.
  casBot?(batch: Batch, next: Snapshot): Promise<number>;
}
type Anchor = {
  id: string;
  from: Y.RelativePosition;
  to: Y.RelativePosition;
  quote: string;
  block: string;
  vector: Map<number, number>;
};
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
function find(parent: Y.XmlFragment, id: string): Y.XmlElement | undefined {
  for (const node of parent.toArray()) {
    if (!(node instanceof Y.XmlElement)) continue;
    if (node.getAttribute("blockId") === id) return node;
    const child = find(node, id);
    if (child) return child;
  }
}
function locate(doc: Y.Doc, id: string) {
  const block = find(doc.getXmlFragment(bodyField), id);
  if (block?.length !== 1) return null;
  const text = block.get(0);
  if (!(text instanceof Y.XmlText)) return null;
  const delta = text.toDelta();
  if (delta.some((part: { insert: unknown }) => typeof part.insert !== "string")) return null;
  const value = delta.map((part: { insert: string }) => part.insert).join("");
  const fingerprint = digest(JSON.stringify([block.nodeName, block.getAttributes(), delta]));
  return { text, value, fingerprint };
}
function anchor(doc: Y.Doc, id: string, start: number, end: number): Anchor | null {
  const p = locate(doc, id);
  if (
    !p ||
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end < start ||
    end > p.text.length
  )
    return null;
  return {
    id,
    from: Y.createRelativePositionFromTypeIndex(p.text, start),
    to: Y.createRelativePositionFromTypeIndex(p.text, end, -1),
    quote: digest(p.value.slice(start, end)),
    block: p.fingerprint,
    vector: Y.decodeStateVector(Y.encodeStateVector(doc)),
  };
}
function match(doc: Y.Doc, key: Anchor) {
  const current = Y.decodeStateVector(Y.encodeStateVector(doc));
  for (const [id, clock] of key.vector) if ((current.get(id) ?? 0) < clock) return null;
  const p = locate(doc, key.id);
  const from = Y.createAbsolutePositionFromRelativePosition(key.from, doc);
  const to = Y.createAbsolutePositionFromRelativePosition(key.to, doc);
  if (
    !p ||
    !from ||
    !to ||
    from.type !== p.text ||
    to.type !== p.text ||
    from.index > to.index ||
    p.fingerprint !== key.block
  )
    return null;
  const beforeText = p.value.slice(from.index, to.index);
  if (digest(beforeText) !== key.quote) return null;
  return { text: p.text, beforeText, startOffset: from.index, endOffset: to.index };
}

export function createAiEditor(
  room: NativeRoom,
  api: BotApi,
  identity: Run | null,
  selection: {
    blockId: string;
    start: number;
    end: number;
    original: string;
  },
) {
  const { blockId, start, end, original } = selection;
  const id = randomUUID();
  const run =
    identity &&
    Object.freeze({
      org: identity.org,
      docId: identity.docId,
      roomId: identity.roomId,
      userId: identity.userId,
      runId: identity.runId,
      botId: identity.botId,
      workId: identity.workId,
      attemptId: identity.attemptId,
    });
  let key = anchor(room.document, blockId, start, end);
  if (key?.quote !== digest(original)) key = null;
  let pending = "",
    suggestion = "";
  let busy = false;
  return {
    async append(chunk: string) {
      if (busy || suggestion.length + chunk.length > 100000) throw new Error("INVALID_AI_STREAM");
      busy = true;
      try {
        await api.suggest({ id, blockId, text: suggestion + chunk, run });
        suggestion += chunk;
        pending += chunk;
      } finally {
        busy = false;
      }
    },
    async flush(): Promise<"suggested" | "committed"> {
      if (busy) throw new Error("AI_BATCH_IN_PROGRESS");
      if (!pending || !key || !run) return "suggested";
      busy = true;
      const expected = key;
      key = null;
      try {
        let nextAnchor: Anchor | null = null;
        const seq = await room.botBatch(async (doc, base) => {
          if (
            !api.resolveRun ||
            !api.directPolicy ||
            !api.patchPlan ||
            !api.casBot ||
            run.org !== base.org ||
            run.docId !== base.docId ||
            run.roomId !== base.roomId
          )
            return null;
          const target = match(doc, expected);
          if (!target) return null;
          const bound = await api.resolveRun(run);
          if (
            bound?.recalled !== false ||
            (Object.keys(run) as (keyof Run)[]).some((k) => !run[k] || bound[k] !== run[k])
          )
            return null;
          const { startOffset, endOffset, beforeText, text } = target;
          const batch: Batch = {
            actorType: "bot",
            run,
            base,
            blockId,
            startOffset,
            endOffset,
            beforeText,
            afterText: pending,
            suggestionId: id,
          };
          const policy = await api.directPolicy(batch);
          if (
            policy.taskBound !== true ||
            policy.explicitDocumentWrite !== true ||
            policy.actorAndBotOrRole !== true ||
            policy.allowed !== true ||
            policy.approvalRequired !== false ||
            policy.submittedOrApproved !== false ||
            (await api.patchPlan(batch)) !== true
          )
            return null;
          doc.transact(() => {
            if (endOffset > startOffset) text.delete(startOffset, endOffset - startOffset);
            text.insert(startOffset, pending);
          }, "bot");
          const cursor = startOffset + pending.length;
          nextAnchor = anchor(doc, blockId, cursor, cursor);
          return (next) => api.casBot!(batch, next);
        });
        if (seq === null) return "suggested";
        key = nextAnchor;
        pending = "";
        return "committed";
      } finally {
        busy = false;
      }
    },
  };
}
