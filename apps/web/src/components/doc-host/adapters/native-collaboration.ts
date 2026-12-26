import { HocuspocusProvider } from "@hocuspocus/provider";
import type { AclRevokedEvent, CollabDescriptor } from "@rakazo/contracts/doc-engine";
import type { Editor, Extensions } from "@tiptap/core";
import { Extension } from "@tiptap/core";
import { Collaboration } from "@tiptap/extension-collaboration";
import { CollaborationCursor } from "@tiptap/extension-collaboration-cursor";
import { Plugin } from "@tiptap/pm/state";
import { ySyncPluginKey } from "y-prosemirror";
import * as Y from "yjs";
import { DocumentError, requestCollab } from "../api";
import type { EditorProps } from "../types";

const blockIds = Extension.create({
  name: "nativeBlockIds",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction(transactions, _old, state) {
          if (!transactions.some((t) => t.docChanged && !t.getMeta(ySyncPluginKey))) return null;
          const seen = new Set<string>();
          const tr = state.tr;
          state.doc.descendants((node, pos) => {
            if (!Object.hasOwn(node.attrs, "blockId")) return;
            const id = node.attrs.blockId;
            if (!id || seen.has(id))
              tr.setNodeMarkup(pos, undefined, { ...node.attrs, blockId: crypto.randomUUID() });
            else seen.add(id);
          });
          return tr.docChanged ? tr : null;
        },
      }),
    ];
  },
});

export const NATIVE_FLUSH_DELAY_MS = 40;

export interface LiveEditor {
  extensions: Extensions;
  editable: boolean;
  attach(editor: Editor): void;
}

export async function startNative(
  props: EditorProps,
  descriptor: CollabDescriptor,
  signal: AbortSignal,
  render: (live: LiveEditor | null) => void,
  onLink?: (state: "live" | "reconnecting") => void,
) {
  const { ticket, callbacks, controls, fail } = props;
  const path = `/api/v1/torchling/documents/${ticket.docId}/collab/session`;
  if (
    ticket.isPinnedHistoricalRevision ||
    !/^[\da-f-]{36}$/i.test(ticket.docId) ||
    !["native", "tldoc", "torchdoc", "torchling"].includes(ticket.ext) ||
    descriptor.engine !== "yjs" ||
    descriptor.sessionUrl !== path ||
    !(Date.parse(descriptor.expiresAt) > Date.now())
  )
    throw new Error("INVALID_SESSION");
  signal.throwIfAborted();
  const { roomId, token, expiresAt } =
    callbacks.bootstrap ?? (await requestCollab(ticket, path, signal));
  const expires = Math.min(
    Date.parse(expiresAt),
    Date.parse(descriptor.expiresAt),
    Date.parse(ticket.expiresAt),
  );
  if (
    typeof roomId !== "string" ||
    !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(roomId) ||
    typeof token !== "string" ||
    !token ||
    token.length > 2048 ||
    token === ticket.scopeToken ||
    !(expires > Date.now()) ||
    !(Date.parse(expiresAt) < Date.parse(ticket.expiresAt))
  )
    throw new Error("INVALID_SESSION");
  signal.throwIfAborted();
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment("default");
  let provider: HocuspocusProvider | undefined;
  let editor: Editor | undefined;
  let stopped = false,
    authed = false,
    synced = false,
    ready = false,
    canWrite = false;
  let dirtyLocal = false,
    pendingBatches = 0,
    lastSeq = -1;
  const expired = setTimeout(() => end("expired"), expires - Date.now());
  function lockWrite() {
    canWrite = false;
    if (editor && !editor.isDestroyed) editor.setEditable(false, false);
  }
  function end(reason: string, event?: AclRevokedEvent) {
    if (stopped) return;
    stopped = true;
    clearTimeout(expired);
    signal.removeEventListener("abort", abort);
    delete controls.freeze;
    delete controls.highlight;
    delete controls.save;
    if (editor && !editor.isDestroyed) {
      const dom = editor.view.dom;
      editor.setEditable(false, false);
      editor.destroy();
      dom.replaceChildren();
    }
    provider?.destroy();
    doc.destroy();
    if (reason === "dispose") return;
    render(null);
    callbacks.onSelectionChange(null);
    if (pendingBatches > 0 || dirtyLocal)
      fail(new Error("部分修改尚未确认保存，请重新打开文档核对。"));
    if (reason === "host") return;
    if (event?.kind === "revoke_read") {
      if (callbacks.onCollabRevoked) callbacks.onCollabRevoked(event);
      else callbacks.onAuthRevoked({ kind: event.kind, reason });
      return;
    }
    if (event && callbacks.onCollabRefresh) void callbacks.onCollabRefresh(event).catch(fail);
    else if (callbacks.onCollabFreeze) callbacks.onCollabFreeze(reason);
    else if (!callbacks.onCollabFreeze) fail(new Error("协作已中断，请重新打开文档。"));
  }
  function abort() {
    end("dispose");
  }
  signal.addEventListener("abort", abort, { once: true });
  controls.freeze = () => end("host");
  doc.on("update", (_update, _origin, _doc, tr) => {
    if (stopped) return;
    if (tr.local && ready && !canWrite) {
      lockWrite();
      return;
    }
    if (ready && tr.local) dirtyLocal = true;
  });
  const writable = () =>
    canWrite &&
    ticket.derivedPerm === "edit" &&
    descriptor.mode === "edit" &&
    descriptor.capabilities.includes("edit");
  let fresh = token;
  const nextToken = async () => {
    if (stopped) throw new Error("INVALID_SESSION");
    if (fresh) {
      const value = fresh;
      fresh = "";
      return value;
    }
    try {
      const next = await requestCollab(ticket, path, signal);
      const until = Math.min(
        Date.parse(next.expiresAt),
        Date.parse(descriptor.expiresAt),
        Date.parse(ticket.expiresAt),
      );
      if (
        next.roomId !== roomId ||
        typeof next.token !== "string" ||
        !next.token ||
        next.token.length > 2048 ||
        next.token === ticket.scopeToken ||
        !(until > Date.now())
      ) {
        end("authentication");
        throw new Error("INVALID_SESSION");
      }
      return next.token as string;
    } catch (error) {
      if (error instanceof DocumentError && [401, 403].includes(error.status))
        end("authentication");
      throw error;
    }
  };
  function mountIfReady() {
    if (stopped || !authed || !synced || !provider) return;
    if (ready) {
      if (editor && !editor.isDestroyed) editor.setEditable(writable(), false);
      onLink?.("live");
      return;
    }
    ready = true;
    render({
      editable: writable(),
      extensions: [
        blockIds,
        Extension.create({
          name: "nativeWriteGuard",
          addProseMirrorPlugins() {
            return [
              new Plugin({
                filterTransaction(tr) {
                  if (writable() || !tr.docChanged) return true;
                  return Boolean(tr.getMeta(ySyncPluginKey));
                },
              }),
            ];
          },
        }),
        // yUndoPlugin tracks only ySyncPluginKey, never provider or bot transactions.
        Collaboration.configure({
          document: doc,
          fragment,
          yUndoOptions: { trackedOrigins: [] },
        }),
        CollaborationCursor.configure({
          provider,
          user: { name: "我", color: "#4263eb" },
          render(user) {
            const caret = document.createElement("span");
            const label = document.createElement("span");
            const color = /^#[\da-f]{6}$/i.test(user.color) ? user.color : "#4263eb";
            caret.contentEditable = "false";
            caret.style.cssText =
              "position:relative;pointer-events:none;user-select:none;border-left:2px solid;margin-inline-end:-2px";
            caret.style.borderColor = color;
            label.style.cssText =
              "position:absolute;inset-inline-start:-2px;bottom:100%;z-index:1;font:500 12px/16px sans-serif;color:white;white-space:nowrap;max-width:9em;overflow:hidden;text-overflow:ellipsis;padding:1px 5px;border-radius:3px 3px 3px 0";
            label.style.backgroundColor = color;
            label.textContent = user.name;
            caret.append(label);
            return caret;
          },
        }),
      ],
      attach(value) {
        if (stopped) value.destroy();
        else {
          editor = value;
          value.setEditable(writable(), false);
        }
      },
    });
    onLink?.("live");
  }
  try {
    const ws = new URL("/api/v1/torchling/documents/collab/yjs", window.location.origin);
    ws.protocol = ws.protocol === "https:" ? "wss:" : "ws:";
    provider = new HocuspocusProvider({
      name: roomId,
      url: ws.href,
      document: doc,
      token: nextToken,
      flushDelay: NATIVE_FLUSH_DELAY_MS,
      onAuthenticated: ({ scope }) => {
        if (stopped) return;
        authed = true;
        canWrite = scope === "read-write";
        if (!canWrite) lockWrite();
        else if (editor && !editor.isDestroyed) editor.setEditable(writable(), false);
        mountIfReady();
      },
      onSynced: ({ state }) => {
        if (stopped || !state || !provider) return;
        synced = true;
        mountIfReady();
      },
      onOutgoingMessage: ({ message }) => {
        if (stopped || !ready) return;
        if (message.type === 0 && message.description === "A document update" && dirtyLocal) {
          dirtyLocal = false;
          pendingBatches++;
        }
      },
      onStateless: ({ payload }) => {
        if (stopped) return;
        let event: AclRevokedEvent | { type: "persisted"; stateSeq: number };
        try {
          event = JSON.parse(payload);
        } catch {
          end("invalid");
          return;
        }
        if (event?.type === "persisted") {
          if (
            (pendingBatches > 0 || dirtyLocal) &&
            Number.isSafeInteger(event.stateSeq) &&
            event.stateSeq >= 0 &&
            event.stateSeq >= lastSeq
          ) {
            lastSeq = event.stateSeq;
            if (pendingBatches > 0) pendingBatches--;
            else dirtyLocal = false;
          }
        } else if (event?.type === "acl.revoked" && event.docId === ticket.docId)
          end(event.kind, event);
        else end("invalid");
      },
      onAuthenticationFailed: () => end("authentication"),
      onDisconnect: () => {
        if (!stopped) onLink?.("reconnecting");
      },
      onClose: () => {
        authed = false;
        synced = false;
        if (!stopped) onLink?.("reconnecting");
      },
    });
  } catch (error) {
    end("dispose");
    throw error;
  }
}
