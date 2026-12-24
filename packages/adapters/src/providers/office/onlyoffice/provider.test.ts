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
    });
    expect(typeof config.token).toBe("string");
    expect(createHash("sha256").update(String(config.token)).digest("hex")).toHaveLength(64);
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
});
