import { createHash, randomUUID } from "node:crypto";
import { access, readFile } from "node:fs/promises";
import {
  configuration,
  issueAssertion,
  liveMail,
  mailMessagePath,
} from "@rakazo/core/node/torchlink-assertion";
import { createPool } from "@rakazo/db";
import { Hono } from "hono";
import { afterEach, expect, it, vi } from "vitest";
import { bindSpace } from "../torchling-work/access.js";
import { hostAction, mailAction } from "./host-actions.js";
import { copyAttachment, mailLimit, spoolMail } from "./mail-attachments.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const scope = { userId: "u", spaceId: "s", org: "o", role: "member" as const };
it("spools incrementally and removes the bounded temporary file", async () => {
  const input = Buffer.from("abc");
  const res = new Response(input);
  const spy = vi.spyOn(res, "arrayBuffer");
  const path = await spoolMail(res, async (file, size, digest) => {
    expect(size).toBe(3);
    expect(digest).toBe(createHash("sha256").update(input).digest("hex"));
    expect(await readFile(file)).toEqual(input);
    return file;
  });
  expect(spy).not.toHaveBeenCalled();
  await expect(access(path)).rejects.toMatchObject({ code: "ENOENT" });
});
it("cuts off chunked data over 25 MiB without committing", async () => {
  const consume = vi.fn();
  let n = 0;
  const res = new Response(
    new ReadableStream({
      pull(controller) {
        if (n++ === 26) controller.close();
        else controller.enqueue(new Uint8Array(mailLimit / 25));
      },
    }),
  );
  await expect(spoolMail(res, consume)).rejects.toThrow("ATTACHMENT_TOO_LARGE");
  expect(consume).not.toHaveBeenCalled();
});
it("sends only scoped verified upload chunks and checks the completion receipt", async () => {
  const app = new Hono(),
    folder = randomUUID(),
    uploadId = randomUUID(),
    docId = randomUUID();
  const bytes = new Uint8Array(524300);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const path = "/api/v1/torchling/documents/uploads/";
  const sizes: number[] = [];
  app.post(path + "init", async (c) => {
    expect(c.req.header("x-rakazo-space-id")).toBe("s");
    expect(await c.req.json()).toMatchObject({
      ownerKind: "project_disk",
      ownerObjectId: folder,
      expectedSha256: sha256,
      expectedSizeBytes: bytes.length,
    });
    return c.json({ uploadId, status: "open", chunkSizeBytes: 524288, receivedChunks: [] });
  });
  app.post(path + uploadId + "/chunks/:n", async (c) => {
    const chunk = await c.req.raw.bytes();
    expect(c.req.header("x-chunk-sha256")).toBe(createHash("sha256").update(chunk).digest("hex"));
    sizes.push(chunk.length);
    return c.json({ ok: true });
  });
  app.post(path + uploadId + "/complete", (c) => c.json({ docId }));
  const req = new Request("https://local.invalid/action", {
    headers: { origin: "https://local.invalid", cookie: "user=example", "x-rakazo-space-id": "s" },
  });
  expect(
    await copyAttachment(
      app,
      req,
      new Response(bytes),
      { name: "draft.txt", sha256 },
      { ownerKind: "project_disk", ownerObjectId: folder },
      randomUUID(),
    ),
  ).toEqual({ resourceRef: docId, digest: sha256 });
  expect(sizes).toEqual([524288, 12]);
});
it("rejects mail locator traversal and forged payloads", () => {
  expect(() => mailMessagePath("../t", "m")).toThrow();
  expect(() => mailMessagePath("t", "m", "a%2F")).toThrow();
  const x = {
    v: 1,
    type: "mail.toSchedule",
    requestId: "x",
    threadId: "t",
    messageId: "m",
    confirmed: true,
    startAt: "2027-01-01T08:00:00.000Z",
    endAt: "2027-01-01T09:00:00.000Z",
    timeZone: "UTC",
  };
  expect(mailAction.safeParse(x).success).toBe(true);
  expect(mailAction.safeParse({ ...x, attendees: ["u"], payload: "body" }).success).toBe(false);
});
it("reads only one message without exposing assertion or HTML and rejects a mismatched target", async () => {
  vi.stubEnv("TORCHLINK_BFF_BASE_URL", "https://mail.invalid");
  vi.stubEnv("TORCHLINK_HOST_ASSERTION_SECRET", "a".repeat(48));
  vi.stubEnv("TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM", "");
  const mock = vi.fn(async () =>
    Response.json({
      threadId: "t",
      messageId: "m",
      subject: "Test",
      snippet: "data",
      revision: "v1",
      attachmentsMeta: [],
      html: "hidden",
    }),
  );
  vi.stubGlobal("fetch", mock);
  const config = configuration(process.env);
  if (typeof config === "string") throw Error(config);
  const claims = JSON.parse(
    Buffer.from(issueAssertion(config, scope).split(".")[1]!, "base64url").toString(),
  );
  expect(claims).toMatchObject({ iss: "torchling-local", aud: "torchlink-bff" });
  const output = await liveMail(scope, "t", "m");
  expect(output).toMatchObject({ source: "external_mail", tainted: true });
  expect(output).not.toHaveProperty("html");
  expect(mock).toHaveBeenCalledWith(
    new URL("https://mail.invalid/api/v1/mail/threads/t/messages/m"),
    expect.objectContaining({ method: "GET", redirect: "error" }),
  );
  await expect(liveMail(scope, "t", "wrong")).rejects.toThrow("MAIL_DENIED");
});

const port = process.env.FUSION_PG_TEST_PORT;
if (port)
  it("authorizes a private thread, checks every replay live, and creates one tainted schedule without invitations", async () => {
    expect(Number(port)).toBeGreaterThan(1024);
    vi.stubEnv("TORCHLINK_BFF_BASE_URL", "https://mail.invalid");
    vi.stubEnv("TORCHLINK_HOST_ASSERTION_SECRET", "a".repeat(48));
    vi.stubEnv("TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM", "");
    const message = {
      threadId: "t",
      messageId: "m",
      subject: "Test",
      snippet: "external",
      revision: "v1",
      attachmentsMeta: [],
    };
    const fetcher = vi.fn(async () => Response.json(message));
    vi.stubGlobal("fetch", fetcher);
    const pool = createPool("postgresql://rakazo_app@127.0.0.1:" + Number(port) + "/postgres");
    const tx = await pool.connect();
    try {
      await tx.query("BEGIN");
      const ctx = {
        tx,
        ...scope,
        sessionId: "sid",
        ring: undefined,
        space: { id: "s", name: "Space" },
        me: { id: "u", name: "User" },
      };
      await bindSpace(tx, ctx);
      const request = new Request("https://local.invalid/action", {
        headers: { cookie: "user=example", "x-rakazo-space-id": "s" },
      });
      const call = (body: unknown) => hostAction(ctx, new Hono(), request, body);
      const base = {
        v: 1,
        requestId: randomUUID(),
        confirmed: true,
        threadId: "t",
        messageId: "m",
      };
      const reference = { ...base, type: "mail.referenceSelected", targetThread: "target" };
      const reply = await call(reference);
      expect(reply).toMatchObject({ tainted: true, source: "external_mail", replayed: false });
      expect(reply).not.toHaveProperty("subject");
      expect(await call(reference)).toEqual({ ...reply, replayed: true });
      await expect(
        call({ ...reference, requestId: randomUUID(), targetThread: "another" }),
      ).rejects.toMatchObject({ status: 403 });
      const schedule = {
        ...base,
        requestId: randomUUID(),
        type: "mail.toSchedule",
        startAt: "2027-10-01T09:00:00Z",
        endAt: "2027-10-01T10:00:00Z",
        timeZone: "UTC",
      };
      await call(schedule);
      expect(await call(schedule)).toMatchObject({ tainted: true, replayed: true });
      expect(
        (await tx.query("SELECT external_mail FROM torchling_planner.native_events")).rows,
      ).toEqual([{ external_mail: true }]);
      expect((await tx.query("SELECT * FROM torchling_planner.event_attendees")).rows).toHaveLength(
        0,
      );
      message.revision = "v2";
      await expect(call(reference)).rejects.toMatchObject({ status: 409 });
      fetcher.mockImplementation(async () => new Response(null, { status: 403 }));
      await expect(call(reference)).rejects.toMatchObject({ status: 403 });
      expect(fetcher).toHaveBeenCalledTimes(7);
    } finally {
      await tx.query("ROLLBACK");
      tx.release();
      await pool.end();
    }
  });
