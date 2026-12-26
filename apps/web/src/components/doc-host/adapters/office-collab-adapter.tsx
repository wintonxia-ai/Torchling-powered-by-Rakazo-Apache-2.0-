import type { AclRevokedEvent } from "@rakazo/contracts/doc-engine";
import { useEffect, useRef, useState } from "react";
import { requestCollab } from "../api";
import type { EditorProps } from "../types";

type HostMessage = {
  type?: string;
  sessionId?: string;
  event?: string;
};

export function officeHostAllowed(url: string, allowedOrigin: string) {
  try {
    const parsed = new URL(url);
    const allowed = new URL(allowedOrigin);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      (allowed.protocol === "https:" || allowed.protocol === "http:") &&
      parsed.origin !== "null" &&
      allowed.origin !== "null" &&
      parsed.origin === allowedOrigin &&
      !parsed.username &&
      !parsed.password &&
      parsed.origin !== "*" &&
      allowedOrigin !== "*"
    );
  } catch {
    return false;
  }
}

export function officeSessionUrlAllowed(url: string) {
  if (!url.startsWith("/api/v1/torchling/documents/")) return false;
  if (url.includes("//") || url.includes("\\") || url.includes("://") || url.includes(".."))
    return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) return false;
  return true;
}

export function officeHostIsolated(origin: string) {
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.origin !== "null" &&
      parsed.origin !== location.origin
    );
  } catch {
    return false;
  }
}

export function officeMessageAllowed(
  event: MessageEvent,
  iframe: HTMLIFrameElement | null,
  origin: string,
  sessionId: string,
) {
  if (!iframe || origin === "*" || event.origin !== origin) return false;
  if (event.source !== iframe.contentWindow) return false;
  const data = event.data as HostMessage | undefined;
  return Boolean(data && data.sessionId === sessionId);
}

export default function OfficeCollabAdapter({
  ticket,
  collab,
  signal,
  controls,
  callbacks,
  fail,
}: EditorProps) {
  const host = collab ?? ticket.collab;
  const iframe = useRef<HTMLIFrameElement>(null);
  // sessionId tracks the live ticket so ACL refresh does not keep a frozen first-open id.
  const sessionId = ticket.ticketId;
  const proof = useRef<{ roomId: string; token: string } | undefined>(undefined);
  const [src, setSrc] = useState<string>();
  const [origin, setOrigin] = useState<string>();
  const [ready, setReady] = useState(false);
  const [blank, setBlank] = useState(false);

  function destroy(reason: string) {
    setBlank(true);
    setReady(false);
    setSrc(undefined);
    proof.current = undefined;
    if (reason === "disconnect") callbacks.onCollabFreeze?.(reason);
  }

  useEffect(() => {
    controls.freeze = () => destroy("freeze");
    return () => {
      controls.freeze = undefined;
    };
  });

  useEffect(() => {
    if (host?.engine !== "office" || ticket.isPinnedHistoricalRevision) return;
    let live = true;
    if (!officeSessionUrlAllowed(host.sessionUrl)) {
      fail(Error("OFFICE_SESSION_URL"));
      return;
    }
    void (
      callbacks.bootstrap
        ? Promise.resolve(callbacks.bootstrap)
        : requestCollab(ticket, host.sessionUrl, signal)
    )
      .then((session) => {
        if (
          !session.roomId ||
          !session.token ||
          session.token === ticket.scopeToken ||
          !(
            Date.parse(session.expiresAt) > Date.now() &&
            Date.parse(session.expiresAt) < Date.parse(ticket.expiresAt)
          )
        )
          throw Error("OFFICE_SESSION");
        if (!live || signal.aborted) return;
        const nextOrigin = session.origin ?? "";
        const nextUrl = session.hostUrl ?? "";
        // ONLYOFFICE host page must run on an isolated origin, never the main site origin.
        if (
          !officeHostAllowed(nextUrl, nextOrigin) ||
          nextOrigin === "*" ||
          !officeHostIsolated(nextOrigin)
        )
          throw Error("OFFICE_HOST");
        proof.current = { roomId: session.roomId, token: session.token };
        setReady(false);
        setOrigin(nextOrigin);
        setSrc(nextUrl);
      })
      .catch((error) => {
        if (live && !signal.aborted) fail(error);
      });
    return () => {
      live = false;
    };
  }, [
    fail,
    host,
    signal,
    ticket.contentUrl,
    ticket.isPinnedHistoricalRevision,
    ticket.scopeToken,
    ticket.ticketId,
  ]);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (!origin || !officeMessageAllowed(event, iframe.current, origin, sessionId)) return;
      if (event.data.type === "torchling.office.ready") setReady(true);
      if (event.data.type === "torchling.office.review" && typeof event.data.id === "string")
        callbacks.onShadowReview?.(event.data.id);
      if (event.data.type === "torchling.office.disconnect") destroy("disconnect");
    }
    function onRevoked(event: Event) {
      const detail = (event as CustomEvent<AclRevokedEvent>).detail;
      if (!detail || detail.docId !== ticket.docId) return;
      if (
        detail.topic &&
        ticket.wsRevokeChannel?.topic &&
        detail.topic !== ticket.wsRevokeChannel.topic
      )
        return;
      destroy(detail.kind);
      if (detail.kind === "revoke_read") callbacks.onCollabRevoked?.(detail);
      else void callbacks.onCollabRefresh?.(detail);
    }
    function onAbort() {
      destroy("abort");
    }
    window.addEventListener("message", onMessage);
    window.addEventListener("acl.revoked", onRevoked);
    signal.addEventListener("abort", onAbort, { once: true });
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("acl.revoked", onRevoked);
      signal.removeEventListener("abort", onAbort);
    };
  }, [callbacks, origin, sessionId, signal, ticket.docId, ticket.wsRevokeChannel?.topic]);

  if (blank)
    return (
      <div className="min-h-0 flex-1 bg-background" role="status">
        编辑器已清空
      </div>
    );
  if (!src || !origin)
    return (
      <p role="status" className="m-auto">
        正在载入协作编辑器…
      </p>
    );
  return (
    <div className="relative flex min-h-0 flex-1 flex-col" aria-busy={!ready}>
      <iframe
        ref={iframe}
        title="文档协作宿主"
        className="min-h-0 flex-1"
        src={src}
        sandbox="allow-scripts allow-same-origin allow-forms"
        referrerPolicy="no-referrer"
        onLoad={() => {
          if (!proof.current) return;
          iframe.current?.contentWindow?.postMessage(
            { type: "torchling.office.init", sessionId, ...proof.current },
            origin,
          );
          proof.current = undefined;
        }}
      />
      {!ready && (
        <div
          role="status"
          aria-live="polite"
          data-testid="office-collab-loading"
          className="absolute inset-0 flex items-center justify-center bg-background/85 text-body-sm text-muted-foreground backdrop-blur-[1px]"
        >
          正在准备协作编辑器，请稍候…
        </div>
      )}
    </div>
  );
}
