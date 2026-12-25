import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "@rakazo/db";
import { DocError } from "@rakazo/db/doc-engine";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { docs } from "./acl-and-tickets.js";
import type { P2Docs } from "./resumable-uploads.js";
import { mountResumableUploads } from "./resumable-uploads.js";
import { blockedUploadError } from "./upload-filename.js";

const origin = "https://app.example.invalid";
const digest = (name: string) => createHash("sha256").update(name).digest("hex");

function body(fileName: string) {
  return {
    ownerKind: "private_disk" as const,
    ownerObjectId: randomUUID(),
    fileName,
    expectedSizeBytes: 12,
    expectedSha256: digest(fileName),
    idempotencyKey: randomUUID(),
  };
}

function fakePool() {
  const connect = vi.fn(async () => ({
    query: vi.fn(async (sql: string) => {
      if (sql.includes("current_user as role")) {
        return {
          rows: [{ role: "rakazo_doc_engine", login: "rakazo_doc_engine" }],
          rowCount: 1,
        };
      }
      if (sql.includes('from public.member where "organizationId"=$1')) {
        return { rows: [{ id: "member-1" }], rowCount: 1 };
      }
      if (sql.includes("join public.session s")) {
        return { rows: [{ ok: 1 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }),
    release: vi.fn(),
  }));
  return { pool: { connect } as unknown as Pool, connect };
}

function setup(authenticated: boolean) {
  const app = new Hono();
  app.onError((e, c) => {
    if (e instanceof DocError) return c.json(e.details ?? { ok: false, code: e.code }, e.status);
    return c.json({ ok: false, code: "DOCUMENT_UNAVAILABLE" }, 503);
  });
  const { pool, connect } = fakePool();
  const resolveUpload = vi.fn(async () => {
    throw new DocError("UPLOAD_REACHED_RESOLVE", 409);
  });
  const stop = mountResumableUploads(app, {
    org: "org-1",
    origin,
    pool,
    store: {} as P2Docs["store"],
    resolveUpload,
    sessionFor: async () =>
      authenticated
        ? { sessionId: "session-1", actor: { userId: "user-1", spaceId: "space-1" } }
        : null,
  } as unknown as P2Docs);
  return { app, connect, resolveUpload, stop };
}

it("rejects unauthenticated or cross-origin uploads/init before parsing json or fileName", async () => {
  const anon = setup(false);
  try {
    const htmlRes = await anon.app.request(`${docs}/uploads/init`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body("page.html")),
    });
    expect(htmlRes.status).toBe(403);
    await expect(htmlRes.json()).resolves.toMatchObject({
      ok: false,
      code: "DOC_ACCESS_REVOKED",
    });

    const badJsonRes = await anon.app.request(`${docs}/uploads/init`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: "{not-json",
    });
    expect(badJsonRes.status).toBe(403);
    await expect(badJsonRes.json()).resolves.toMatchObject({
      ok: false,
      code: "DOC_ACCESS_REVOKED",
    });
    expect(anon.connect).not.toHaveBeenCalled();
    expect(anon.resolveUpload).not.toHaveBeenCalled();
  } finally {
    anon.stop();
  }

  const authed = setup(true);
  try {
    const crossOriginHtml = await authed.app.request(`${docs}/uploads/init`, {
      method: "POST",
      headers: {
        origin: "https://evil.example.invalid",
        "content-type": "application/json",
      },
      body: JSON.stringify(body("page.html")),
    });
    expect(crossOriginHtml.status).toBe(403);
    await expect(crossOriginHtml.json()).resolves.toMatchObject({
      ok: false,
      code: "DOC_ACCESS_REVOKED",
    });

    const crossOriginBadJson = await authed.app.request(`${docs}/uploads/init`, {
      method: "POST",
      headers: {
        origin: "https://evil.example.invalid",
        "content-type": "application/json",
      },
      body: "{not-json",
    });
    expect(crossOriginBadJson.status).toBe(403);
    await expect(crossOriginBadJson.json()).resolves.toMatchObject({
      ok: false,
      code: "DOC_ACCESS_REVOKED",
    });

    const missingOriginHtml = await authed.app.request(`${docs}/uploads/init`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body("page.html")),
    });
    expect(missingOriginHtml.status).toBe(403);
    await expect(missingOriginHtml.json()).resolves.toMatchObject({
      ok: false,
      code: "DOC_ACCESS_REVOKED",
    });
    expect(authed.connect).not.toHaveBeenCalled();
    expect(authed.resolveUpload).not.toHaveBeenCalled();
  } finally {
    authed.stop();
  }
});

it("rejects blocked html and executable filenames for authenticated same-origin requests before storage work", async () => {
  const { app, connect, resolveUpload, stop } = setup(true);
  try {
    const blockedNames = ["page.html", " legacy.HTM ", "  doc.Xhtml  ", "tool.EXE", " hook.Js "];
    for (const [index, fileName] of blockedNames.entries()) {
      const res = await app.request(`${docs}/uploads/init`, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(body(fileName)),
      });
      expect(res.status).toBe(400);
      await expect(res.json()).resolves.toMatchObject({
        ok: false,
        code: "UNSUPPORTED_MEDIA_TYPE",
        error: blockedUploadError,
      });
      expect(connect).toHaveBeenCalledTimes(index + 1);
    }
    expect(resolveUpload).not.toHaveBeenCalled();
  } finally {
    stop();
  }
});

it("allows svg past the filename guard into upload initialization for authenticated same-origin requests", async () => {
  const { app, resolveUpload, stop } = setup(true);
  try {
    const res = await app.request(`${docs}/uploads/init`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body("一次图.svg")),
    });
    expect(resolveUpload).toHaveBeenCalledTimes(1);
    expect(res.status).not.toBe(400);
    const payload = (await res.json()) as { code?: string; error?: string };
    expect(payload.code).toBe("UPLOAD_REACHED_RESOLVE");
    expect(payload.error ?? "").not.toBe(blockedUploadError);
  } finally {
    stop();
  }
});
