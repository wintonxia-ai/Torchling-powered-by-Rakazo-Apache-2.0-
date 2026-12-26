import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createOfficeProvider } from "../../../doc-engine/office-collab.js";
import { exportDocx } from "../../../doc-engine/ooxml-converter.js";
import {
  assertBoundDownloadUrl,
  parseOfficeCallbackBody,
  pullBoundOfficeFile,
  readOfficeCallback,
} from "./callback.js";
import {
  deriveDocumentKey,
  deriveParticipantId,
  officeCollabEligible,
  officePermissions,
} from "./editor.js";
import type { OfficeJwtSecrets } from "./jwt.js";
import { signOfficeJwt, verifyOfficeJwt } from "./jwt.js";

const secrets: OfficeJwtSecrets = {
  browser: randomBytes(32),
  command: randomBytes(32),
  inbox: randomBytes(32),
  outbox: randomBytes(32),
};
const keySecret = randomBytes(32);
const docx = exportDocx(["协作"]);

describe("onlyoffice provider", () => {
  it("signs and verifies each JWT direction and rejects crossed secrets", async () => {
    const payload = { key: "abc", status: 1 };
    const token = await signOfficeJwt("command", payload, secrets, 1_700_000_000);
    await expect(
      verifyOfficeJwt("command", token, secrets, payload, 1_700_000_010),
    ).resolves.toMatchObject(payload);
    await expect(
      verifyOfficeJwt("browser", token, secrets, payload, 1_700_000_010),
    ).rejects.toThrow();
    await expect(
      verifyOfficeJwt("command", token, secrets, { ...payload, key: "other" }, 1_700_000_010),
    ).rejects.toThrow("OFFICE_JWT_PAYLOAD");
  });
  it("derives a shared generation key and admits only verified OOXML", () => {
    const input = {
      org: "org",
      docId: "11111111-1111-4111-8111-111111111111",
      revisionId: "22222222-2222-4222-8222-222222222222",
      roomId: "33333333-3333-4333-8333-333333333333",
    };
    const key = deriveDocumentKey(keySecret, input);
    expect(key).toBe(deriveDocumentKey(keySecret, input));
    expect(key.length).toBeLessThanOrEqual(128);
    expect(
      deriveDocumentKey(keySecret, { ...input, roomId: "44444444-4444-4444-8444-444444444444" }),
    ).not.toBe(key);
    expect(
      deriveParticipantId(keySecret, { ticketId: "t", userId: "real-user", sessionId: "s" }),
    ).not.toBe("real-user");
    expect(
      officeCollabEligible({
        fileName: "a.docx",
        mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        bytes: docx,
        verified: true,
      }),
    ).toBe(true);
    expect(
      officeCollabEligible({
        fileName: "a.doc",
        mime: "application/msword",
        bytes: docx,
        verified: true,
      }),
    ).toBe(false);
    expect(officePermissions("readonly", false)).toMatchObject({
      edit: false,
      download: false,
      print: false,
      copy: false,
    });
  });
  it("maps callback statuses and rejects unknown ones", () => {
    expect(parseOfficeCallbackBody({ status: 1, key: "k", users: ["p"] }).kind).toBe("presence");
    expect(parseOfficeCallbackBody({ status: 4, key: "k" }).kind).toBe("closed");
    expect(parseOfficeCallbackBody({ status: 3, key: "k" }).kind).toBe("save_failed");
    expect(parseOfficeCallbackBody({ status: 7, key: "k" }).kind).toBe("snapshot_failed");
    expect(
      parseOfficeCallbackBody({
        status: 6,
        key: "k",
        url: "http://docs.local/cache/a",
        userdata: "req",
      }).kind,
    ).toBe("snapshot");
    expect(
      parseOfficeCallbackBody({ status: 2, key: "k", url: "http://docs.local/cache/a" }).kind,
    ).toBe("final");
    expect(() => parseOfficeCallbackBody({ status: 9, key: "k" })).toThrow(
      "OFFICE_CALLBACK_STATUS",
    );
  });
  it("creates a signed editor config through the frozen provider", async () => {
    const provider = createOfficeProvider({
      secrets,
      keySecret,
      downloadBaseUrl: "http://office-private.local/",
      callbackUrl: "http://office-private.local/callback",
      commandUrl: "http://docs.local/command",
      boundDownload: { protocol: "http:", hostname: "docs.local", port: "80", pathPrefix: "/" },
      now: () => 1_700_000_000,
    });
    const config = await provider.createConfig({
      documentKey: deriveDocumentKey(keySecret, {
        org: "org",
        docId: "11111111-1111-4111-8111-111111111111",
        revisionId: "22222222-2222-4222-8222-222222222222",
        roomId: "33333333-3333-4333-8333-333333333333",
      }),
      participantId: deriveParticipantId(keySecret, {
        ticketId: "t1",
        userId: "u",
        sessionId: "s",
      }),
      downloadId: "downloadiddownloadid",
      fileName: "工序.docx",
      mode: "edit",
      canDownload: false,
    });
    expect(config).toMatchObject({
      document: { permissions: { download: false, print: false, copy: false, edit: true } },
      editorConfig: {
        coEditing: { mode: "fast", change: false },
      },
    });
    const { token: browserToken, ...unsignedConfig } = config;
    expect(typeof browserToken).toBe("string");
    await expect(
      verifyOfficeJwt(
        "browser",
        String(browserToken),
        secrets,
        unsignedConfig as unknown as Record<string, unknown>,
        1_700_000_010,
      ),
    ).resolves.toMatchObject({
      editorConfig: { coEditing: { mode: "fast", change: false } },
    });
    expect(createHash("sha256").update(String(browserToken)).digest("hex")).toHaveLength(64);
  });
  it("unwraps Docs 9.4 payload wrappers and independently checks body.token", async () => {
    const flat = { key: "callback-key", status: 1, users: ["p1"] };
    const shuffled = { users: ["p1"], status: 1, key: "callback-key" };
    const wrapped = await signOfficeJwt("outbox", { payload: shuffled }, secrets, 1_700_000_000);
    const headerOnly = new Request("http://office-private.local/callback", {
      method: "POST",
      headers: { authorization: `Bearer ${wrapped}`, "content-type": "application/json" },
      body: JSON.stringify(flat),
    });
    await expect(readOfficeCallback(headerOnly, secrets, 1_700_000_010)).resolves.toMatchObject({
      kind: "presence",
      documentKey: "callback-key",
    });
    const bodyToken = await signOfficeJwt("outbox", { payload: flat }, secrets, 1_700_000_000);
    const both = new Request("http://office-private.local/callback", {
      method: "POST",
      headers: { authorization: `Bearer ${wrapped}`, "content-type": "application/json" },
      body: JSON.stringify({ ...flat, token: bodyToken }),
    });
    await expect(readOfficeCallback(both, secrets, 1_700_000_010)).resolves.toMatchObject({
      kind: "presence",
    });
    const tampered = await signOfficeJwt(
      "outbox",
      { payload: { ...flat, status: 4 } },
      secrets,
      1_700_000_000,
    );
    const bad = new Request("http://office-private.local/callback", {
      method: "POST",
      headers: { authorization: `Bearer ${wrapped}`, "content-type": "application/json" },
      body: JSON.stringify({ ...flat, token: tampered }),
    });
    await expect(readOfficeCallback(bad, secrets, 1_700_000_010)).rejects.toThrow();
    await expect(
      verifyOfficeJwt("inbox", wrapped, secrets, flat, 1_700_000_010, false),
    ).rejects.toThrow();
  });
  it("binds download URLs on segment boundaries and streams within maxBytes", async () => {
    const bound = {
      protocol: "http:" as const,
      hostname: "docs.local",
      port: "80",
      pathPrefix: "/cache",
    };
    expect(assertBoundDownloadUrl("http://docs.local/cache/file.docx", bound).pathname).toBe(
      "/cache/file.docx",
    );
    expect(() => assertBoundDownloadUrl("http://docs.local/cache-admin/file.docx", bound)).toThrow(
      "OFFICE_DOWNLOAD_TARGET",
    );
    expect(() => assertBoundDownloadUrl("http://docs.local/cache/../secret", bound)).toThrow(
      "OFFICE_DOWNLOAD_TARGET",
    );
    expect(() => assertBoundDownloadUrl("http://docs.local/cache/%2e%2e/secret", bound)).toThrow(
      "OFFICE_DOWNLOAD_TARGET",
    );
    const provider = createOfficeProvider({
      secrets,
      keySecret,
      downloadBaseUrl: "http://office-private.local/",
      callbackUrl: "http://office-private.local/callback",
      commandUrl: "http://docs.local/command",
      boundDownload: bound,
      now: () => 1_700_000_000,
    });
    const body = {
      status: 2,
      key: "k",
      url: "http://evil.local/cache/file.docx",
    };
    const token = await signOfficeJwt("outbox", body, secrets, 1_700_000_000);
    await expect(
      provider.verifyCallback(
        new Request("http://office-private.local/callback", {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      ),
    ).rejects.toThrow("OFFICE_DOWNLOAD_TARGET");
    const oversized = new Response(docx, {
      headers: { "content-length": String(docx.length) },
    });
    await expect(
      pullBoundOfficeFile({
        url: "http://docs.local/cache/file.docx",
        bound,
        fileName: "a.docx",
        mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        maxBytes: 8,
        fetchImpl: async () => oversized,
      }),
    ).rejects.toThrow("OFFICE_DOWNLOAD");
    const streamed = await pullBoundOfficeFile({
      url: "http://docs.local/cache/file.docx",
      bound,
      fileName: "a.docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      fetchImpl: async () =>
        new Response(docx, { headers: { "content-length": String(docx.length) } }),
    });
    expect(streamed.equals(docx)).toBe(true);
  });
  it("accepts ONLYOFFICE 10.0.0 status 1/4/2/6 callbacks with operation=callback and rejects wrong operation", async () => {
    const bound = {
      protocol: "https:" as const,
      hostname: "docs-internal.torchling.internal",
      port: "13444",
      pathPrefix: "/cache/files/",
      acceptedOrigins: [
        { protocol: "https:" as const, hostname: "docs.torchling.com", port: "443" },
      ],
    };
    const provider = createOfficeProvider({
      secrets,
      keySecret,
      downloadBaseUrl: "https://collab-private.torchling.internal:13443/",
      callbackUrl: "https://collab-private.torchling.internal:13443/callback",
      commandUrl: "https://docs-internal.torchling.internal:13444/command",
      boundDownload: bound,
      now: () => 1_700_000_010,
    });
    const makeOo10Request = async (
      body: Record<string, unknown>,
      bodyOp: string | undefined = "callback",
    ) => {
      const bodyClaims = bodyOp === undefined ? body : { ...body, operation: bodyOp };
      const bodyToken = await signOfficeJwt("outbox", bodyClaims, secrets, 1_700_000_000);
      const raw = { ...body, token: bodyToken };
      const headerToken = await signOfficeJwt("outbox", { payload: raw }, secrets, 1_700_000_000);
      return new Request("https://collab-private.torchling.internal:13443/callback", {
        method: "POST",
        headers: { authorization: `Bearer ${headerToken}`, "content-type": "application/json" },
        body: JSON.stringify(raw),
      });
    };
    await expect(
      provider.verifyCallback(
        await makeOo10Request({
          key: "oo10-key",
          status: 1,
          users: ["p1"],
          actions: [{ type: 1, userid: "p1" }],
        }),
      ),
    ).resolves.toEqual({ kind: "presence", documentKey: "oo10-key", participantIds: ["p1"] });
    await expect(
      provider.verifyCallback(
        await makeOo10Request({
          key: "oo10-key",
          status: 4,
          actions: [{ type: 0, userid: "p1" }],
        }),
      ),
    ).resolves.toEqual({ kind: "closed", documentKey: "oo10-key", participantIds: [] });
    const publicCacheUrl =
      "https://docs.torchling.com/cache/files/data/oo10-key/output.docx/output.docx?md5=abc&expires=1700000999&filename=output.docx";
    await expect(
      provider.verifyCallback(
        await makeOo10Request({
          key: "oo10-key",
          status: 2,
          users: ["p1"],
          url: publicCacheUrl,
        }),
      ),
    ).resolves.toMatchObject({
      kind: "final",
      documentKey: "oo10-key",
      downloadUrl: publicCacheUrl,
    });
    await expect(
      provider.verifyCallback(
        await makeOo10Request({
          key: "oo10-key",
          status: 6,
          users: ["p1"],
          userdata: "req-1",
          url: publicCacheUrl,
        }),
      ),
    ).resolves.toMatchObject({
      kind: "snapshot",
      documentKey: "oo10-key",
      requestId: "req-1",
      downloadUrl: publicCacheUrl,
    });
    await expect(
      provider.verifyCallback(
        await makeOo10Request({ key: "oo10-key", status: 1, users: ["p1"] }, "command"),
      ),
    ).rejects.toThrow("OFFICE_JWT_PAYLOAD");
  });
  it("rewrites allowlisted public cache URLs to the fixed internal origin and blocks SSRF targets", async () => {
    const bound = {
      protocol: "https:" as const,
      hostname: "docs-internal.torchling.internal",
      port: "13444",
      pathPrefix: "/cache/files/",
      acceptedOrigins: [
        { protocol: "https:" as const, hostname: "docs.torchling.com", port: "443" },
      ],
    };
    const publicUrl =
      "https://docs.torchling.com/cache/files/data/abc/output.docx/output.docx?md5=sig&expires=999";
    const expectedInternal =
      "https://docs-internal.torchling.internal:13444/cache/files/data/abc/output.docx/output.docx?md5=sig&expires=999";
    expect(assertBoundDownloadUrl(publicUrl, bound).href).toBe(expectedInternal);
    expect(assertBoundDownloadUrl(expectedInternal, bound).href).toBe(expectedInternal);
    for (const bad of [
      "https://evil.example/cache/files/data/abc/output.docx",
      "https://docs.torchling.com:8443/cache/files/data/abc/output.docx",
      "http://docs.torchling.com/cache/files/data/abc/output.docx",
      "https://docs.torchling.com/internal/secret",
      "https://docs.torchling.com/cache/files/../secret",
      "https://other.internal:13444/cache/files/data/abc/output.docx",
      "https://metadata.google.internal/cache/files/data/abc/output.docx",
      "https://169.254.169.254/cache/files/data/abc/output.docx",
    ]) {
      expect(() => assertBoundDownloadUrl(bad, bound)).toThrow("OFFICE_DOWNLOAD_TARGET");
    }
    let fetchedUrl = "";
    let fetchedRedirect = "";
    const pulled = await pullBoundOfficeFile({
      url: publicUrl,
      bound,
      fileName: "a.docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      fetchImpl: async (input, init) => {
        fetchedUrl = String(input);
        fetchedRedirect = String(init?.redirect ?? "");
        return new Response(docx, { headers: { "content-length": String(docx.length) } });
      },
    });
    expect(fetchedUrl).toBe(expectedInternal);
    expect(fetchedRedirect).toBe("error");
    expect(pulled.equals(docx)).toBe(true);
  });
  it("sets Chinese UI lang=zh, sanitizes collaborator display name, and keeps opaque HMAC user.id", async () => {
    const provider = createOfficeProvider({
      secrets,
      keySecret,
      downloadBaseUrl: "https://collab-private.torchling.internal:13443/",
      callbackUrl: "https://collab-private.torchling.internal:13443/callback",
      commandUrl: "https://docs-internal.torchling.internal:13444/command",
      boundDownload: {
        protocol: "https:",
        hostname: "docs-internal.torchling.internal",
        port: "13444",
        pathPrefix: "/cache/files/",
      },
      now: () => 1_700_000_000,
    });
    const documentKey = deriveDocumentKey(keySecret, {
      org: "org",
      docId: "11111111-1111-4111-8111-111111111111",
      revisionId: "22222222-2222-4222-8222-222222222222",
      roomId: "33333333-3333-4333-8333-333333333333",
    });
    const participantId = deriveParticipantId(keySecret, {
      ticketId: "t1",
      userId: "real-user-id-123",
      sessionId: "s1",
    });
    const named = await provider.createConfig({
      documentKey,
      participantId,
      participantName: "张伟 <研发>\n组",
      downloadId: "downloadiddownloadid",
      fileName: "工序.docx",
      mode: "edit",
      canDownload: true,
    });
    expect(named).toMatchObject({
      editorConfig: {
        lang: "zh",
        user: { id: participantId, name: "张伟 研发 组" },
      },
    });
    expect(String((named.editorConfig as { user: { id: string } }).user.id)).not.toContain(
      "real-user-id-123",
    );
    const emailFallback = await provider.createConfig({
      documentKey,
      participantId,
      participantName: "alice@example.com",
      downloadId: "downloadiddownloadid",
      fileName: "工序.docx",
      mode: "edit",
      canDownload: true,
    });
    expect(emailFallback).toMatchObject({
      editorConfig: {
        lang: "zh",
        user: { id: participantId, name: "协作者" },
      },
    });
  });
  it("signs command Authorization header with wrapped payload and body token flat", async () => {
    let seenAuth = "";
    let seenBody: Record<string, unknown> = {};
    const provider = createOfficeProvider({
      secrets,
      keySecret,
      downloadBaseUrl: "https://collab-private.torchling.internal:13443/",
      callbackUrl: "https://collab-private.torchling.internal:13443/callback",
      commandUrl: "https://docs-internal.torchling.internal:13444/command",
      boundDownload: {
        protocol: "https:",
        hostname: "docs-internal.torchling.internal",
        port: "13444",
        pathPrefix: "/cache/files/",
      },
      now: () => 1_700_000_000,
      fetchImpl: async (_input, init) => {
        seenAuth = new Headers(init?.headers).get("authorization") ?? "";
        seenBody = JSON.parse(String(init?.body ?? "{}"));
        return Response.json({ error: 0 });
      },
    });
    await provider.forceSave("doc-key-1", "req-1");
    const headerJwt = seenAuth.replace(/^Bearer /, "");
    const headerPayload = JSON.parse(Buffer.from(headerJwt.split(".")[1]!, "base64url").toString());
    expect(headerPayload.payload).toEqual({ c: "forcesave", key: "doc-key-1", userdata: "req-1" });
    await expect(
      verifyOfficeJwt(
        "command",
        String(seenBody.token),
        secrets,
        { c: "forcesave", key: "doc-key-1", userdata: "req-1" },
        1_700_000_010,
      ),
    ).resolves.toMatchObject({ c: "forcesave", key: "doc-key-1", userdata: "req-1" });
  });
});
