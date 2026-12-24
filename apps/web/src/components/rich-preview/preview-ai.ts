import type { PreviewResult } from "@rakazo/contracts";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { DocumentError, requireActive } from "../doc-host/api";
import type { Ticket } from "../doc-host/types";
import { validResult } from "./sandbox/bridge";

type Target = { user: string; space: string; label: string; append: (file: File) => boolean };
const targets = new Map<string, Target>();
const subscribers = new Set<() => void>();
let version = 0;
function changed() {
  version++;
  for (const notify of subscribers) notify();
}
function subscribe(notify: () => void) {
  subscribers.add(notify);
  return () => subscribers.delete(notify);
}
function snapshot() {
  return version;
}
export function registerDraftTarget(target: Target) {
  const key = crypto.randomUUID();
  targets.set(key, target);
  changed();
  return {
    key,
    dispose() {
      targets.delete(key);
      changed();
    },
  };
}

// Only a live, writable composer is a destination. A remount invalidates the choice.
export function usePreviewTarget(
  user: string | null | undefined,
  space: string | null | undefined,
  conversation: string | undefined,
  label: string | undefined,
  append: (file: File) => boolean,
) {
  const pick = useRef(append);
  useLayoutEffect(() => {
    pick.current = append;
  });
  useLayoutEffect(() => {
    if (!user || !space || !conversation || !label) return;
    return registerDraftTarget({ user, space, label, append: (file) => pick.current(file) })
      .dispose;
  }, [user, space, conversation, label]);
}
function allowed(t: Ticket, space: string | null | undefined, target: Target) {
  return (
    t.canDownload &&
    t.canShare &&
    !!space &&
    space === target.space &&
    t.wsRevokeChannel.topic.split(":")[3] === target.user
  );
}
export function usePreviewTargets(t: Ticket | undefined, space: string | null | undefined) {
  useSyncExternalStore(subscribe, snapshot, snapshot);
  return [...targets].flatMap(([value, target]) =>
    t && allowed(t, space, target) ? [{ value, label: target.label }] : [],
  );
}
async function attachment(result: PreviewResult) {
  if (!validResult(result)) throw Error("无效的预览内容");
  if (result.kind === "text") {
    return new File(
      [new TextEncoder().encode(result.text)],
      `预览-第${result.page}页${result.truncated ? "-已截断" : ""}.txt`,
      { type: "text/plain" },
    );
  }
  // Re-encode pixels to discard any extra data attached to the PNG by the child.
  const bitmap = await createImageBitmap(new Blob([result.bytes], { type: "image/png" }));
  const canvas = document.createElement("canvas");
  try {
    if (bitmap.width !== result.width || bitmap.height !== result.height)
      throw Error("图片尺寸不符");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw Error("截图不可用");
    context.drawImage(bitmap, 0, 0);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png || png.size > 8 * 1024 * 1024) throw Error("截图不可用");
    return new File([png], "预览截图.png", { type: "image/png" });
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}
export async function confirmPreviewDraft(
  result: PreviewResult,
  key: string,
  t: Ticket,
  space: string | null | undefined,
  signal: AbortSignal,
  renew: () => Promise<Ticket>,
) {
  requireActive(t, signal);
  const target = targets.get(key);
  if (!target || !allowed(t, space, target)) return false;
  const file = await attachment(result);
  requireActive(t, signal);
  const current = await renew();
  requireActive(current, signal);
  requireActive(t, signal);
  if (
    t.docId !== current.docId ||
    t.revisionId !== current.revisionId ||
    t.etag !== current.etag ||
    t.wsRevokeChannel.topic !== current.wsRevokeChannel.topic ||
    t.globalAclEpoch !== current.globalAclEpoch ||
    t.userAclEpoch !== current.userAclEpoch ||
    !allowed(current, space, target)
  )
    throw new DocumentError(403, "EXPORT_DENIED");
  return targets.get(key) === target && target.append(file);
}
