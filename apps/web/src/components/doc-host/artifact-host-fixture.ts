import { act } from "react";
import { expect, vi } from "vitest";
import type { Ticket } from "./types";

const prefix = "/api/v1/torchling/doc-stream/doc/";
function ticket(derivedPerm: Ticket["derivedPerm"] = "edit"): Ticket {
  return {
    docId: "doc",
    ticketId: "ticket",
    revisionId: "rev3",
    revisionNo: 3,
    etag: "rev3-etag",
    fileName: "规范.md",
    ext: "md",
    detectedMime: "text/markdown",
    sizeBytes: 42,
    namespace: "torchling-knowledge",
    sourceLabel: "研发部",
    isPinnedHistoricalRevision: false,
    derivedPerm,
    canDownload: false,
    canShare: false,
    canDelete: false,
    canPromote: false,
    canConvertNative: false,
    canAiPropose: derivedPerm !== "read",
    scopeToken: "A".repeat(43),
    globalAclEpoch: 2,
    userAclEpoch: 4,
    expiresAt: new Date(Date.now() + 600000).toISOString(),
    contentUrl: `${prefix}content?rev=rev3`,
    annotationsUrl: `${prefix}annotations`,
    ...(derivedPerm === "edit" ? { saveUrl: `${prefix}revisions` } : {}),
    wsRevokeChannel: { topic: "doc.acl:org:doc:member:session", subscriptionToken: "B".repeat(43) },
    security_state: "verified",
  };
}

class Socket extends EventTarget {
  send = vi.fn();
  close = vi.fn();
  onopen?: () => void;
  constructor() {
    super();
    queueMicrotask(() => {
      this.onopen?.();
      this.dispatchEvent(new Event("open"));
    });
  }
}
export function authorizedArtifact(
  source: string | Promise<Uint8Array>,
  detectedMime = "text/markdown",
  canDownload = true,
) {
  const t = {
    ...ticket("read"),
    fileName: detectedMime === "text/plain" ? "notes.txt" : "notes.md",
    ext: detectedMime === "text/plain" ? "txt" : "md",
    detectedMime,
    canDownload,
  };
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/resolve-legacy")) return Response.json({ ok: true, docId: "doc" });
    if (url.endsWith("/doc/tickets")) return Response.json({ ok: true, ticket: t });
    if (
      init?.credentials !== "omit" ||
      new Headers(init.headers).get("authorization") !== "Bearer " + t.scopeToken
    )
      return new Response(null, { status: 403 });
    if (url === t.annotationsUrl) return Response.json({ annotations: [] });
    if (url === t.contentUrl)
      return new Response(typeof source === "string" ? source : new Uint8Array(await source));
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
export async function waitHost(selector: string) {
  await vi.waitFor(
    async () => {
      await act(async () => {});
      expect(document.querySelector(selector)).not.toBeNull();
    },
    { timeout: 8000 },
  );
  return document.querySelector<HTMLElement>(selector)!;
}
