import type {
  AccessEvent,
  Annotation,
  Conflict,
  DocumentAnchor,
  FileReference,
  Revision,
  SavePayload,
  Suggestion,
  Ticket,
} from "./types";
import { base, canEdit } from "./types";

const root = "/api/v1/torchling";
let openSeq = 0;
export function beginOpen() {
  const seq = ++openSeq;
  const controller = new AbortController();
  return { seq, signal: controller.signal, cancel: () => controller.abort() };
}
export class DocumentError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly conflict?: Conflict,
  ) {
    super(
      code === "capability_disabled"
        ? "此文件的只读预览尚未启用。"
        : code === "queue_full" || code === "resource_pressure"
          ? "转换服务繁忙，请稍后重试。"
          : code === "timed_out"
            ? "文件转换超时，请稍后重试。"
            : status === 422
              ? "文件安全检查未通过，已停止预览。"
              : status === 403 || status === 404
                ? "找不到该文档，可能已被删除或您暂无访问权限"
                : status === 401
                  ? "文档授权已失效，请重新打开。"
                  : status === 409
                    ? "版本已变化，请重新核对。"
                    : "无法读取文档，请检查连接后重试。",
    );
  }
}
export function requireActive(t: Ticket, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!(Date.parse(t.expiresAt) > Date.now())) throw new DocumentError(401, "EXPIRED");
  if (t.security_state !== undefined && t.security_state !== "verified")
    throw new DocumentError(422, "UNVERIFIED");
}
export function sheetPreview(t: Ticket) {
  return (
    t.ext.toLowerCase() === "xlsx" &&
    (t.sizeBytes > 20971520 || ("sheetPreview" in t && t.sheetPreview === true))
  );
}
export function collaborativeEdit(t: Ticket) {
  return (
    !!t.collab &&
    t.collab.mode === "edit" &&
    t.derivedPerm === "edit" &&
    !t.isPinnedHistoricalRevision &&
    !sheetPreview(t) &&
    t.collab.capabilities.includes("edit")
  );
}
function checkDescriptor(t: Ticket) {
  const d = t.collab;
  if (!d) return;
  const office = /^(xlsx|docx|pptx)$/i.test(t.ext);
  const native = /^(native|torchling|torchdoc|tldoc)$/i.test(t.ext);
  const mode = t.derivedPerm === "read" ? "readonly" : t.derivedPerm;
  if (
    t.security_state !== "verified" ||
    !/^[A-Za-z0-9_-]+$/.test(t.docId) ||
    t.isPinnedHistoricalRevision ||
    !(d.engine === "office" ? office : d.engine === "yjs" && native) ||
    d.sessionUrl !== `${root}/documents/${encodeURIComponent(t.docId)}/collab/session` ||
    !Number.isSafeInteger(d.limits?.maxDocumentBytes) ||
    t.sizeBytes > d.limits.maxDocumentBytes ||
    !(Date.parse(d.expiresAt) > Date.now() && Date.parse(d.expiresAt) < Date.parse(t.expiresAt)) ||
    d.mode !== mode ||
    !Array.isArray(d.capabilities) ||
    !d.capabilities.includes("view") ||
    (d.mode === "edit") !== d.capabilities.includes("edit") ||
    (d.mode === "readonly" && d.capabilities.includes("comment")) ||
    (!t.canDownload && d.capabilities.includes("export_original"))
  )
    throw new DocumentError(422, "INVALID_COLLAB_DESCRIPTOR");
}
export async function requestCollab(
  t: Ticket,
  path: string,
  signal: AbortSignal,
  file?: FileReference,
  shadow?: { id: string; confirm: boolean },
) {
  if (
    !/^[\w-]+$/.test(t.docId) ||
    path !== `${root}/documents/${t.docId}/collab/session` ||
    t.isPinnedHistoricalRevision
  )
    throw new DocumentError(422, "INVALID_COLLAB_DESCRIPTOR");
  const headers = new Headers({
    "Content-Type": "application/json",
    Authorization: `Bearer ${t.scopeToken}`,
  });
  if (file?.space) headers.set("x-rakazo-space-id", file.space);
  const response = await checked(
    await fetch(shadow ? path.replace(/session$/, "shadow") : path, {
      method: "POST",
      headers,
      signal,
      credentials: "include",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      body: JSON.stringify({ botId: file?.botId, conversationId: file?.conversationId, ...shadow }),
    }),
  );
  return response.json();
}

export async function enterCollab(file: FileReference, t: Ticket, signal: AbortSignal) {
  t = checkTicket(t, t.docId, signal);
  if (!t.collab) return { ticket: t, bootstrap: undefined };
  const result = await requestCollab(t, t.collab.sessionUrl, signal, file);
  const { roomId, token, expiresAt, hostUrl, origin } = result;
  if (
    result.ok !== true ||
    result.collab?.engine !== t.collab.engine ||
    !/^[-\w]{43}$/.test(token) ||
    token === t.scopeToken ||
    !/^[a-f0-9-]{36}$/i.test(roomId) ||
    expiresAt !== result.collab.expiresAt
  )
    throw new DocumentError(409, "COLLAB_UNAVAILABLE");
  return {
    ticket: checkTicket({ ...t, collab: result.collab }, t.docId, signal),
    bootstrap: { roomId, token, expiresAt, hostUrl, origin },
  };
}
function local(path: string, prefix: string) {
  const url = new URL(path, location.origin);
  if (
    url.origin !== location.origin ||
    !url.pathname.startsWith(prefix) ||
    url.username ||
    url.password ||
    url.hash
  )
    throw new DocumentError(422, "INVALID_ADDRESS");
  return url.pathname + url.search;
}
export function checkTicket(t: Ticket, docId: string, signal: AbortSignal): Ticket {
  requireActive(t, signal);
  const topic = t.wsRevokeChannel?.topic?.split(":");
  if (!Number.isSafeInteger(t.sizeBytes) || t.sizeBytes < 0)
    throw new DocumentError(422, "INVALID_SIZE");
  const preview = sheetPreview(t);
  if (!preview) checkDescriptor(t);
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(t.scopeToken) ||
    docId !== t.docId ||
    !t.ticketId ||
    !t.revisionId ||
    !t.etag ||
    !["read", "comment", "edit"].includes(t.derivedPerm) ||
    !Number.isSafeInteger(t.revisionNo) ||
    ![t.globalAclEpoch, t.userAclEpoch].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    Date.parse(t.expiresAt) - Date.now() > 910000 ||
    topic?.length !== 5 ||
    topic[0] !== "doc.acl" ||
    topic[2] !== docId ||
    !t.wsRevokeChannel.subscriptionToken ||
    (!preview &&
      Boolean(t.saveUrl) !==
        (!t.collab && t.derivedPerm === "edit" && !t.isPinnedHistoricalRevision)) ||
    !t.contentUrl ||
    !t.annotationsUrl
  )
    throw new DocumentError(422, "INVALID_TICKET");
  for (const path of [t.contentUrl, t.saveUrl, t.annotationsUrl, t.thumbnailUrl]) {
    if (path) local(path, streamPrefix(t));
  }
  if (preview)
    return {
      ...t,
      derivedPerm: "read",
      saveUrl: undefined,
      canAiPropose: false,
      collab: undefined,
    };
  return t;
}
function streamPrefix(t: Ticket) {
  return `${root}/doc-stream/${encodeURIComponent(t.docId)}/`;
}
async function checked(response: Response) {
  if (response.ok) return response;
  const data = await response.json().catch(() => null);
  throw new DocumentError(
    response.status,
    data?.code ?? "UNAVAILABLE",
    response.status === 409 &&
      data?.code === "DOC_REVISION_CONFLICT" &&
      data.baseRevision?.etag &&
      data.currentRevision?.etag &&
      Array.isArray(data.threeWayDiff)
      ? data
      : undefined,
  );
}
async function session<T>(
  file: FileReference,
  signal: AbortSignal,
  path: string,
  body?: unknown,
): Promise<T> {
  signal.throwIfAborted();
  const headers = new Headers();
  if (file.space) headers.set("x-rakazo-space-id", file.space);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const response = await checked(
    await fetch(local(`${root}/documents/${path}`, `${root}/documents/`), {
      signal,
      headers,
      method: body === undefined ? "GET" : "POST",
      body: JSON.stringify(body),
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
      referrerPolicy: "no-referrer",
    }),
  );
  const result = await response.json();
  signal.throwIfAborted();
  return result;
}
export async function issue(
  file: FileReference,
  signal: AbortSignal,
  mode?: Ticket["derivedPerm"],
) {
  const context = { conversationId: file.conversationId, botId: file.botId };
  const resolve = () =>
    session<{ docId: string; revisionId?: string; security_state?: string }>(
      file,
      signal,
      "resolve-legacy",
      { url: local(file.url ?? "", "/api/"), ...context },
    );
  let retried = false;
  const retryStale = (error: unknown) => {
    if (
      retried ||
      signal.aborted ||
      !(error instanceof DocumentError) ||
      error.status !== 403 ||
      error.code !== "SOURCE_FENCE_STALE"
    )
      throw error;
    retried = true;
  };
  const ref = file.docId
    ? file
    : await resolve().catch((error: unknown) => {
        retryStale(error);
        return resolve();
      });
  if (
    !ref.docId ||
    ("security_state" in ref &&
      ref.security_state !== undefined &&
      ref.security_state !== "verified")
  )
    throw new DocumentError(422, "INVALID_SOURCE");
  const revisionId = file.revisionId ?? ref.revisionId;
  const docId = ref.docId;
  const requestTicket = () =>
    session<{ ok: boolean; ticket: Ticket; security_state?: string }>(
      file,
      signal,
      `${encodeURIComponent(docId)}/tickets`,
      { revisionId, ...context, mode },
    );
  const result = await requestTicket().catch(async (error: unknown) => {
    retryStale(error);
    // A cached list can have a docId already. Reauthorize that exact asset
    // before reissuing a ticket, keeping the pinned revision and mode.
    const checked = await session<{ docId: string }>(file, signal, "resolve-legacy", {
      docId,
      ...context,
    });
    if (checked.docId !== docId) throw new DocumentError(403, "TICKET_DENIED");
    return requestTicket();
  });
  const t = result.ticket;
  if (
    !result.ok ||
    !t ||
    (revisionId && t.revisionId !== revisionId) ||
    (mode === "read" && t.derivedPerm !== "read") ||
    (mode === "comment" && t.derivedPerm === "edit") ||
    (result.security_state !== undefined && result.security_state !== "verified")
  )
    throw new DocumentError(403, "TICKET_DENIED");
  return checkTicket(
    {
      ...t,
      security_state:
        t.security_state ??
        result.security_state ??
        ("security_state" in ref ? ref.security_state : undefined),
    },
    ref.docId,
    signal,
  );
}
export async function stream(
  t: Ticket,
  signal: AbortSignal,
  path: string,
  body?: unknown,
  range?: string,
  release?: "DELETE",
) {
  requireActive(t, signal);
  if (
    release &&
    (!/^cad\/jobs\/[\da-f-]{36}$/i.test(path.slice(streamPrefix(t).length)) ||
      body !== undefined ||
      range)
  )
    throw new DocumentError(422, "INVALID_ADDRESS");
  const headers = new Headers({ Authorization: `Bearer ${t.scopeToken}` });
  if (range) headers.set("Range", range);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const response = await checked(
    await fetch(local(path, streamPrefix(t)), {
      headers,
      signal,
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      method: release ?? (body === undefined ? "GET" : "POST"),
      body: JSON.stringify(body),
    }),
  );
  requireActive(t, signal);
  if (
    response.headers.has("X-Document-Security-State") &&
    response.headers.get("X-Document-Security-State") !== "verified"
  )
    throw new DocumentError(422, "UNVERIFIED");
  return response;
}
export function client(
  file: FileReference,
  t: Ticket,
  signal: AbortSignal,
  onAccessError?: (error: DocumentError) => void,
) {
  async function request<T>(path: string, body?: unknown) {
    requireActive(t, signal);
    const result = await session<T>(
      file,
      signal,
      `${encodeURIComponent(t.docId)}/${path}`,
      body,
    ).catch((error) => {
      if (
        !signal.aborted &&
        error instanceof DocumentError &&
        [401, 403, 422].includes(error.status)
      )
        onAccessError?.(error);
      throw error;
    });
    requireActive(t, signal);
    return result;
  }
  async function annotations<T>(body?: unknown): Promise<T> {
    const result = await (await stream(t, signal, t.annotationsUrl, body)).json();
    requireActive(t, signal);
    return result;
  }
  function annotate(anchor: DocumentAnchor, bodyMd: string) {
    return annotations<{ annotation: Annotation }>({ revisionId: t.revisionId, anchor, bodyMd });
  }
  async function revisions() {
    try {
      const response = await stream(t, signal, `${streamPrefix(t)}revisions`);
      const data: { revisions: Revision[] } = await response.json();
      requireActive(t, signal);
      return data.revisions;
    } catch (error) {
      if (
        !signal.aborted &&
        error instanceof DocumentError &&
        [401, 403, 422].includes(error.status)
      )
        onAccessError?.(error);
      throw error;
    }
  }
  async function restore(id: string) {
    if (!canEdit(t)) throw new DocumentError(403, "NO_EDIT");
    await stream(
      t,
      signal,
      `${streamPrefix(t)}revisions/${encodeURIComponent(id)}/restore`,
      base(t),
    );
  }
  async function saveMerged(payload: SavePayload) {
    requireActive(t, signal);
    if (!canEdit(t)) throw new DocumentError(403, "NO_EDIT");
    const latest = await issue({ ...file, docId: t.docId, revisionId: undefined }, signal, "edit");
    requireActive(t, signal);
    if (!canEdit(latest) || !latest.saveUrl) throw new DocumentError(403, "NO_EDIT");
    if (
      latest.ticketId === t.ticketId ||
      latest.scopeToken === t.scopeToken ||
      latest.revisionId !== payload.baseRevisionId ||
      latest.etag !== payload.baseEtag
    )
      throw new DocumentError(409, "STALE_MERGE");
    await stream(latest, signal, latest.saveUrl, payload);
  }
  async function save(payload: SavePayload) {
    if (!canEdit(t) || !t.saveUrl) throw new DocumentError(403, "NO_EDIT");
    await stream(t, signal, t.saveUrl, payload);
  }
  const review = async (patch: Suggestion, accept: boolean, reason = "已由审阅人拒绝") => {
    if (!canEdit(t) || patch.baseRevisionId !== t.revisionId || patch.baseEtag !== t.etag)
      throw new DocumentError(409, "STALE_PATCH");
    if (accept) {
      const reply = await request<{
        status: string;
        patchId: string;
        newRevision: { parentRevisionId: string; revisionNo: number };
      }>("ai/apply-patch", { mode: "human_accept", patchId: patch.patchId, ...base(t) });
      if (
        reply.status !== "accepted" ||
        reply.patchId !== patch.patchId ||
        reply.newRevision?.parentRevisionId !== t.revisionId ||
        reply.newRevision.revisionNo !== t.revisionNo + 1
      )
        throw new DocumentError(409, "STALE_PATCH");
      return;
    }
    const reply = await request<{
      status: string;
      patchId: string;
      appliedRevisionId: null;
      mainRevisionMutated: boolean;
      currentRevisionId: string;
    }>(`patches/${encodeURIComponent(patch.patchId)}/reject`, {
      patchId: patch.patchId,
      reason,
    });
    if (
      reply.status !== "rejected" ||
      reply.patchId !== patch.patchId ||
      reply.appliedRevisionId !== null ||
      reply.mainRevisionMutated !== false ||
      reply.currentRevisionId !== t.revisionId
    )
      throw new DocumentError(409, "STALE_PATCH");
  };
  async function assist(
    anchor: DocumentAnchor,
    action: "summarize" | "check" | "rewrite" | "annotate",
  ) {
    const range = await request<{ untrustedContent: true; revisionId: string }>("ai/read-range", {
      revisionId: t.revisionId,
      anchor,
      maxChars: 8000,
    });
    if (range.untrustedContent !== true || range.revisionId !== t.revisionId)
      throw new DocumentError(422, "RANGE");
    return request<{ text: string; proposal?: Omit<Suggestion, "patchId"> }>("ai/assist", {
      action,
      anchor,
      ...base(t),
    });
  }
  return {
    request,
    annotations,
    annotate,
    revisions,
    restore,
    saveMerged,
    save,
    review,
    assist,
    t,
    signal,
  };
}
export type Client = ReturnType<typeof client>;

export type HostEvent =
  | AccessEvent
  | { kind: "refresh"; reason: string; newGlobalAclEpoch?: number; newUserAclEpoch?: number };
export function subscribe(
  t: Ticket,
  signal: AbortSignal,
  onEvent: (event: HostEvent) => void,
  disconnect: () => void,
  subscribed?: () => void,
  persist = false,
) {
  const { topic, subscriptionToken, chat } = t.wsRevokeChannel;
  let ws: WebSocket | undefined;
  let opened = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let persistUntil = 0;
  let persistWatch: ReturnType<typeof setTimeout> | undefined;
  const policyClose = (code?: number) =>
    code === 1008 || (typeof code === "number" && code >= 4000 && code <= 4999);
  const stopPersist = () => {
    persistUntil = 0;
    if (persistWatch) clearTimeout(persistWatch);
    persistWatch = undefined;
  };
  const open = () => {
    if (signal.aborted) return;
    const url = new URL(`${root}/documents/ws`, location.origin);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(url);
    let closed = false;
    ws.onopen = () => {
      if (!signal.aborted && !closed)
        ws?.send(
          JSON.stringify({
            type: "subscribe",
            ticketId: t.ticketId,
            topic,
            subscriptionToken,
            chat,
          }),
        );
    };
    ws.onmessage = ({ data }) => {
      if (signal.aborted || closed) return;
      try {
        const payload = JSON.parse(data);
        const event = payload.wsEvent ?? payload;
        if (event.type === "subscribed" && event.topic === topic && event.docId === t.docId) {
          opened = true;
          stopPersist();
          subscribed?.();
          return;
        }
        const kind =
          event.clientDirective === "purge_and_blank_immediately" ? "revoke_read" : event.kind;
        if (
          event.topic !== topic ||
          event.docId !== t.docId ||
          !["revoke_read", "downgrade_readonly", "downgrade_comment", "refresh"].includes(kind)
        )
          return;
        onEvent({
          kind,
          reason: "权限已变更",
          newGlobalAclEpoch: event.newGlobalAclEpoch,
          newUserAclEpoch: event.newUserAclEpoch,
        });
      } catch {
        disconnect();
      }
    };
    const lost = (ev?: CloseEvent) => {
      if (signal.aborted) return;
      if (policyClose(ev?.code)) {
        closed = true;
        if (retry) clearTimeout(retry);
        retry = undefined;
        disconnect();
        return;
      }
      if (closed) return;
      closed = true;
      if (persist && opened) {
        if (!persistUntil) {
          persistUntil = Math.min(Date.now() + 45000, Date.parse(t.expiresAt) || Date.now());
          persistWatch = setTimeout(
            () => {
              persistWatch = undefined;
              if (retry) clearTimeout(retry);
              retry = undefined;
              disconnect();
            },
            Math.max(0, persistUntil - Date.now()),
          );
        }
        if (Date.now() >= persistUntil) {
          stopPersist();
          disconnect();
          return;
        }
        retry ??= setTimeout(() => {
          retry = undefined;
          if (Date.now() >= persistUntil) {
            stopPersist();
            disconnect();
            return;
          }
          open();
        }, 1000);
        return;
      }
      disconnect();
    };
    ws.onerror = () => lost();
    ws.onclose = (ev) => lost(ev);
  };
  signal.addEventListener(
    "abort",
    () => {
      if (retry) clearTimeout(retry);
      stopPersist();
      ws?.close();
    },
    { once: true },
  );
  open();
  return ws;
}

// A signature is validated by the stream server. Never put the session bearer in a media URL.
export function signedMedia(t: Ticket) {
  if (!t.mediaStreamUrl) return;
  try {
    const url = new URL(t.mediaStreamUrl);
    if (
      url.host === location.host ||
      url.username ||
      url.password ||
      url.hash ||
      url.hostname === location.hostname
    )
      return;
    const localStream =
      url.origin === "http://doc-stream.localhost:54135" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
    const domain = location.hostname.split(".").slice(1).join(".");
    if (
      !localStream &&
      !(
        url.protocol === "https:" &&
        [location.hostname, domain].some(
          (d) => d.includes(".") && url.hostname === `doc-stream.${d}`,
        )
      )
    )
      return;
    const token = url.pathname.split("/").find((part) => /^v1\.[\w-]+\.[\w-]{43}$/.test(part));
    if (!token) return;
    const payload = JSON.parse(
      atob(token.split(".")[1]!.replaceAll("-", "+").replaceAll("_", "/")),
    );
    const ttl = payload.e * 1000 - Date.now();
    if (
      typeof payload.t === "string" &&
      /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(payload.t) &&
      payload.o === t.wsRevokeChannel.topic.split(":")[1] &&
      payload.s &&
      ttl > 0 &&
      ttl <= 300000
    )
      return { url: url.href, ttl };
  } catch {
    return;
  }
}
export async function mediaChunks(
  t: Ticket,
  signal: AbortSignal,
  append: (part: ArrayBuffer) => Promise<void>,
) {
  for (let start = 0; start < t.sizeBytes; ) {
    const end = Math.min(start + 1024 * 1024, t.sizeBytes) - 1;
    const r = await stream(t, signal, t.contentUrl, undefined, `bytes=${start}-${end}`);
    if (
      r.status !== 206 ||
      r.headers.get("Content-Range") !== `bytes ${start}-${end}/${t.sizeBytes}`
    )
      throw new DocumentError(422, "RANGE");
    const bytes = await r.arrayBuffer();
    requireActive(t, signal);
    if (bytes.byteLength !== end - start + 1) throw new DocumentError(422, "SIZE");
    await append(bytes);
    start = end + 1;
  }
}
export function downloadBlob(blob: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.hidden = true;
  const url = link.href;
  try {
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    // The browser may acquire the download after this click handler returns.
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}
