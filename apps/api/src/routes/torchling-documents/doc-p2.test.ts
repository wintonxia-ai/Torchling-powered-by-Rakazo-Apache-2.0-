import { createHash, createHmac, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertOfficeLegacyWrite,
  exportDocx,
  localManaged,
  officeCollabExclusive,
  setOfficeCollabExclusive,
} from "@rakazo/adapters/doc-engine";
import { negotiateChunks, referenceRequest, uploadInit } from "@rakazo/contracts";
import type { Pool } from "@rakazo/db";
import { createPool } from "@rakazo/db";
import type { DocActor } from "@rakazo/db/doc-engine";
import {
  authorize,
  bindReference,
  docPool,
  engineTx,
  expectedChunkSize,
  fenceSource,
  lockDocument,
  openTicket,
  scopedReferences,
} from "@rakazo/db/doc-engine";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fenceGroup } from "../torchling-groups/members.js";
import { createGroup, authorize as groupActor, lockGroup } from "../torchling-groups/store.js";
import { docs, identify, mountAcl } from "./acl-and-tickets.js";
import { mountTorchlingDocuments } from "./index.js";
import { mountOfficeAndWopi, wopiPut } from "./office-and-wopi.js";
import type { P2Docs } from "./resumable-uploads.js";
import {
  dialogueLinks,
  diskCatalog,
  mountResumableUploads,
  pairKey,
  ResumableUploads,
  sourceRead,
} from "./resumable-uploads.js";
import { purgeExpired } from "./revocation-sync.js";

const size = 536870912;
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
it("negotiates the full limit and checks the last chunk", () => {
  expect(negotiateChunks(size)).toEqual({ chunkSizeBytes: 8388608, totalChunks: 64 });
  expect(negotiateChunks(size, 1).totalChunks).toBe(1024);
  expect(negotiateChunks(size, 99999999).totalChunks).toBe(32);
  expect(() => negotiateChunks(size + 1)).toThrow();
  const r = { expected_size_bytes: "524289", chunk_size_bytes: 524288, total_chunks: 2 };
  expect(expectedChunkSize(r, 1)).toBe(1);
  expect(() => expectedChunkSize(r, 2)).toThrow();
});
it("blocks legacy Office writes while an exclusive collab room is open", () => {
  const org = "org";
  const docId = randomUUID();
  expect(officeCollabExclusive(org, docId)).toBe(false);
  setOfficeCollabExclusive(org, docId, true);
  expect(() => assertOfficeLegacyWrite(org, docId)).toThrow("OFFICE_COLLAB_EXCLUSIVE");
  setOfficeCollabExclusive(org, docId, false);
  expect(() => assertOfficeLegacyWrite(org, docId)).not.toThrow();
});
it("rejects forged customer fields and incomplete T32 requests", () => {
  const target = {
    ownerKind: "group_chat",
    ownerObjectId: "g",
    fileName: "a.txt",
    idempotencyKey: randomUUID(),
    expectedSizeBytes: 1,
    expectedSha256: "a".repeat(64),
  };
  expect(uploadInit.safeParse({ ...target, requiresCustomerFence: false }).success).toBe(false);
  expect(
    referenceRequest.safeParse({
      targetKind: "work_delivery_t32",
      targetId: "t",
      targetSpaceId: "s",
      relationKind: "delivery",
      pinnedRevisionId: randomUUID(),
    }).success,
  ).toBe(false);
});
const url = process.env.DOC_P2_TEST_ADMIN_URL;
describe.runIf(!!url)("P2 with disposable PostgreSQL and immutable local objects", () => {
  const a: DocActor = {
    org: randomUUID(),
    memberId: randomUUID(),
    userId: randomUUID(),
    sessionId: randomUUID(),
    actorType: "human",
  };
  let admin: Pool, d: P2Docs, api: ResumableUploads, root: string;
  const customer = randomUUID();
  function init(bytes: Buffer, ownerObjectId: string = randomUUID()) {
    return {
      ownerKind: "group_chat" as const,
      ownerObjectId,
      fileName: "test.txt",
      expectedSizeBytes: bytes.length,
      expectedSha256: digest(bytes),
      idempotencyKey: randomUUID(),
    };
  }
  beforeAll(async () => {
    if (
      !url ||
      new URL(url).hostname !== "127.0.0.1" ||
      !/^\/(p2run|doc[\w-]+)$/.test(new URL(url).pathname) ||
      process.env.DOC_ENGINE_DATABASE_URL !==
        url.replace(new URL(url).username, "rakazo_doc_engine")
    )
      throw Error("local disposable database required");
    admin = createPool(url);
    // All bytes belong to this test instance.
    root = await mkdtemp(join(tmpdir(), "p2-blobs-"));
    d = {
      org: a.org,
      origin: "https://app.example.invalid",
      pool: docPool(),
      store: localManaged(root),
      sessionFor: async () => ({ actor: { userId: a.userId }, sessionId: a.sessionId }),
      resolveUpload: async (_tx, _a, v) => ({
        namespace: "torchling-attachments",
        sourceKind: "group_file",
        source_group_id: v.ownerObjectId,
        grant: { layer: "group_participant", perm: "edit" },
        ...(v.ownerObjectId.startsWith("customer-")
          ? { customer_id: customer, customerExpiresAt: new Date(Date.now() + 3600000) }
          : {}),
      }),
    };
    api = new ResumableUploads(d);
    await admin.query(
      'insert into public.organization(id,name,slug,"createdAt") values($1,$1,$1,now())',
      [a.org],
    );
    await admin.query(
      'insert into public."user"(id,name,email,"updatedAt") values($1,$1,$2,now())',
      [a.userId, `${a.userId}@example.invalid`],
    );
    await admin.query("insert into public.member values($1,$2,$3,'member',now())", [
      a.memberId,
      a.org,
      a.userId,
    ]);
    await admin.query(
      `insert into public.session(id,"userId","activeOrganizationId",token,"updatedAt","expiresAt") values($1,$2,$3,$1,now(),now()+interval '1 hour')`,
      [a.sessionId, a.userId, a.org],
    );
  });
  afterAll(async () => {
    await Promise.all([admin?.end(), d?.pool.end()]);
    if (root) await rm(root, { recursive: true, force: true });
  });
  it("accepts an unselected organization only for the current member's live session and visible disk", async () => {
    const sid = randomUUID();
    const id = randomUUID();
    await admin.query(
      `insert into public.session(id,"userId",token,"updatedAt","expiresAt") values($1,$2,$1,now(),timezone('UTC',now())+interval '1 hour')`,
      [sid, a.userId],
    );
    const actor = await identify(d, a.userId, sid);
    const catalog = { spaces: [{ id, kind: "private", used: 0 }] };
    const denied = { status: 403, code: "DOC_ACCESS_REVOKED" };
    await expect(diskCatalog(d, actor, catalog, id)).resolves.toEqual(catalog);
    await expect(diskCatalog(d, actor, catalog, randomUUID())).rejects.toMatchObject(denied);
    await expect(
      diskCatalog(d, { ...actor, memberId: randomUUID() }, catalog),
    ).rejects.toMatchObject(denied);
    await admin.query('update public.session set "activeOrganizationId"=$2 where id=$1', [
      sid,
      randomUUID(),
    ]);
    await expect(diskCatalog(d, actor, catalog)).rejects.toMatchObject(denied);
    await admin.query(
      `update public.session set "activeOrganizationId"=null, "expiresAt"=timezone('UTC',now())-interval '1 hour' where id=$1`,
      [sid],
    );
    await expect(diskCatalog(d, actor, catalog)).rejects.toMatchObject(denied);
  });
  it("creates and opens a private document without locking the disk again during completion", async () => {
    if (!url) throw Error("missing URL");
    // One source connection proves that finishing never awaits a second checkout.
    const sourcePool = createPool(url.replace(new URL(url).username, "rakazo_app"), { poolMax: 1 });
    const source = { ...d, sourcePool, resolveUpload: undefined };
    const home = randomUUID(),
      shared = randomUUID(),
      bot = randomUUID(),
      sid = randomUUID();
    try {
      await admin.query(
        `insert into public.session(id,"userId",token,"updatedAt","expiresAt") values($1,$2,$1,now(),timezone('UTC',now())+interval '1 hour')`,
        [sid, a.userId],
      );
      for (const space of [home, shared])
        await admin.query('insert into public.spaces(id,"organizationId",name) values($1,$2,$1)', [
          space,
          a.org,
        ]);
      await admin.query(
        'insert into public.space_members(id,"spaceId","organizationId","userId","createdAt") values($1,$2,$3,$4,now())',
        [randomUUID(), home, a.org, a.userId],
      );
      await admin.query(
        `insert into public.bots(id,"spaceId","userId",name,color,"updatedAt") values($1,$2,$3,'Bot','red',now())`,
        [bot, home, a.userId],
      );
      await admin.query(
        "insert into torchling_governance.company_workspaces(org,shared) values($1,$2)",
        [a.org, shared],
      );
      await admin.query(
        "insert into torchling_governance.personal_workspaces(org,uid,space,main_bot) values($1,$2,$3,$4)",
        [a.org, a.userId, home, bot],
      );
      const actor = { ...(await identify(source, a.userId, sid)), sourceSpaceId: home };
      const catalog = await sourceRead(
        source,
        actor,
        home,
        async (tx) =>
          (
            await tx.query(
              "select torchling_governance.files($1,$2,'catalog','{}'::jsonb) as result",
              [a.org, sid],
            )
          ).rows[0].result,
      );
      const disk = (await diskCatalog(source, actor, catalog)).spaces.find(
        (s) => s.kind === "private",
      );
      if (!disk) throw Error("private disk missing");
      const uploads = new ResumableUploads(source);
      const bytes = Buffer.from("private");
      const { uploadId } = await uploads.db.init(actor, {
        ...init(bytes),
        ownerKind: "private_disk",
        ownerObjectId: disk.id,
      });
      await uploads.chunk(actor, uploadId, 0, bytes, digest(bytes));
      const result = await uploads.complete(actor, uploadId);
      expect(await openTicket(d.pool, actor, result.docId ?? "")).toMatchObject({
        derivedPerm: "edit",
      });
    } finally {
      await admin.query(
        "delete from torchling_governance.personal_workspaces where org=$1 and space=$2",
        [a.org, home],
      );
      await admin.query(
        "delete from torchling_governance.company_workspaces where org=$1 and shared=$2",
        [a.org, shared],
      );
      await sourcePool.end();
    }
  });
  it("authorizes knowledge uploads, resumes, pins both drawers and rechecks publication rights", async () => {
    if (!url) throw Error("missing URL");
    const sourcePool = createPool(url.replace(new URL(url).username, "rakazo_app"));
    const spaceId = randomUUID(),
      botId = randomUUID(),
      app = new Hono();
    const stop = mountTorchlingDocuments(app, {
      ...d,
      sourcePool,
      resolveUpload: undefined,
      sessionFor: async () => ({ actor: { userId: a.userId, spaceId }, sessionId: a.sessionId }),
    });
    const headers = { origin: d.origin, "content-type": "application/json" };
    const post = (path: string, body: unknown) =>
      app.request(docs + path, { method: "POST", body: JSON.stringify(body), headers });
    try {
      await admin.query('insert into public.spaces(id,"organizationId",name) values($1,$2,$1)', [
        spaceId,
        a.org,
      ]);
      await admin.query(
        'insert into public.space_members(id,"spaceId","organizationId","userId","createdAt") values($1,$2,$3,$4,now())',
        [randomUUID(), spaceId, a.org, a.userId],
      );
      await admin.query(
        `insert into public.bots(id,"spaceId","userId",name,color,"updatedAt") values($1,$2,$3,'Bot','red',now())`,
        [botId, spaceId, a.userId],
      );
      await admin.query(
        "insert into torchling_governance.company_workspaces(org,shared) values($1,$2)",
        [a.org, spaceId],
      );
      for (const ownerKind of ["enterprise_standard", "bot_knowledge"] as const) {
        const bot = ownerKind === "bot_knowledge";
        const data = Buffer.alloc(bot ? 1048583 : 16777219, "a".repeat(127) + "\n");
        const target = {
          ...init(data, bot ? botId : spaceId),
          ownerKind,
          preferredChunkSize: bot ? 1048576 : 16777216,
        };
        const start = () => post("/uploads/init", target);
        expect((await start()).status).toBe(403);
        await admin.query("update public.member set role='owner' where id=$1", [a.memberId]);
        if (bot)
          expect(
            (await post("/uploads/init", { ...target, ownerObjectId: randomUUID() })).status,
          ).toBe(403);
        const res = await start();
        expect(res.status, await res.clone().text()).toBe(200);
        const { uploadId, chunkSizeBytes } = (await res.json()) as {
          uploadId: string;
          chunkSizeBytes: number;
        };
        expect(chunkSizeBytes).toBe(target.preferredChunkSize);
        const root = "/uploads/" + uploadId;
        const put = (i: number, bytes: Buffer) =>
          app.request(docs + root + "/chunks/" + i, {
            method: "PUT",
            headers: {
              origin: d.origin,
              "content-type": "application/octet-stream",
              "x-chunk-sha256": digest(bytes),
            },
            body: new Uint8Array(bytes),
          });
        if (!bot) expect((await put(0, data)).status).toBe(413);
        expect((await put(0, data.subarray(0, chunkSizeBytes))).status).toBe(200);
        expect(await (await app.request(docs + root + "/status")).json()).toMatchObject({
          receivedChunks: [0],
          missingChunkCount: 1,
        });
        expect((await put(1, data.subarray(chunkSizeBytes))).status).toBe(200);
        await admin.query("update public.member set role='member' where id=$1", [a.memberId]);
        expect((await post(root + "/complete", {})).status).toBe(403);
        await admin.query("update public.member set role='owner' where id=$1", [a.memberId]);
        const finish = await post(root + "/complete", {});
        expect(finish.status, await finish.clone().text()).toBe(200);
        const { docId, revisionId } = (await finish.json()) as {
          docId: string;
          revisionId: string;
        };
        expect(await (await start()).json()).toMatchObject({
          docId,
          revisionId,
          status: "completed",
        });
        const row = (
          await admin.query(
            "select a.bot_id,a.source_kind,a.namespace,a.legacy_ref,g.source_layer,g.effective_perm from torchling_governance.a_doc_assets a join torchling_governance.a_doc_access_grants g on g.org=a.org and g.doc_id=a.id where a.id=$1",
            [docId],
          )
        ).rows[0];
        expect(row.namespace).toBe("torchling-knowledge");
        if (bot) {
          expect(row).toMatchObject({
            bot_id: botId,
            source_kind: "public_bot_file",
            source_layer: "bot_post_explicit",
            legacy_ref: docId,
            effective_perm: "read",
          });
          const entry = await post("/resolve-legacy", {
            url: "/api/v1/torchling/company-bots/" + botId + "/private-chat/files/" + docId,
          });
          expect(await entry.json()).toMatchObject({ ok: true, docId });
          expect(await (await post("/" + docId + "/tickets", {})).json()).toMatchObject({
            ok: true,
            ticket: { derivedPerm: "read", docId },
          });
          expect((await post("/" + docId + "/tickets", { botId: randomUUID() })).status).toBe(403);
        } else {
          const path = "/" + docId + "/references";
          const receipt = await post(path, {
            targetKind: "private_bookmark",
            targetId: a.memberId,
            pinnedRevisionId: revisionId,
            relationKind: "bookmark",
          });
          expect(receipt.status, await receipt.clone().text()).toBe(200);
          expect(await (await app.request(docs + path)).json()).toMatchObject({
            ok: true,
            references: [
              {
                docId,
                targetKind: "private_bookmark",
                referenceId: expect.any(String),
                canRemove: true,
                label: a.memberId,
                kindLabel: "private_bookmark",
                revisionNo: 1,
                pinnedRevisionId: revisionId,
              },
            ],
          });
        }
        await admin.query("update public.member set role='member' where id=$1", [a.memberId]);
      }
    } finally {
      stop();
      await admin.query("update public.member set role='member' where id=$1", [a.memberId]);
      await admin.query("delete from torchling_governance.company_workspaces where org=$1", [
        a.org,
      ]);
      await sourcePool.end();
    }
  }, 60000);
  it("company disk resolves legacy files safely, repairs stale fences and publishes uploads once", async () => {
    if (!url) throw Error("missing URL");
    const sourcePool = createPool(url.replace(new URL(url).username, "rakazo_app"));
    const source = { ...d, sourcePool, resolveUpload: undefined };
    const space = randomUUID();
    const actor = { ...a, sourceSpaceId: space };
    const uploads = new ResumableUploads(source);
    try {
      await admin.query("update public.member set role='owner' where id=$1", [a.memberId]);
      await admin.query('insert into public.spaces(id,"organizationId",name) values($1,$2,$1)', [
        space,
        a.org,
      ]);
      await admin.query(
        'insert into public.space_members(id,"spaceId","organizationId","userId","createdAt") values($1,$2,$3,$4,now())',
        [randomUUID(), space, a.org, a.userId],
      );
      await admin.query(
        "insert into torchling_governance.company_workspaces(org,shared) values($1,$2)",
        [a.org, space],
      );
      const call = (op: string, x: object = {}) =>
        sourceRead(
          source,
          actor,
          undefined,
          async (tx) =>
            (
              await tx.query("select torchling_governance.files($1,$2,$3,$4::jsonb) as result", [
                a.org,
                a.sessionId,
                op,
                JSON.stringify(x),
              ])
            ).rows[0].result,
        );
      const { id } = await call("create", { name: "legacy files" });
      const app = new Hono();
      mountAcl(app, source);
      const resolve = (body: object) =>
        app.request(docs + "/resolve-legacy", {
          method: "POST",
          headers: {
            origin: d.origin,
            "content-type": "application/json",
            "x-rakazo-space-id": randomUUID(),
          },
          body: JSON.stringify(body),
        });
      const read = (entry: string, space = id) =>
        resolve({ url: `/api/v1/torchling/file-spaces/read?space=${space}&id=${entry}` });
      const legacy = async (name: string, data: Buffer, media = "text/markdown") => {
        const entry = randomUUID();
        await admin.query(
          `insert into torchling_governance.space_entries(id,space_id,name,content,media,created_by,folder)
         values($1,$2,$3,$4,$5,$6,false)`,
          [entry, id, name, data, media, a.userId],
        );
        return entry;
      };

      const ref = await legacy("first.md", Buffer.from("# test"));
      const first = await Promise.all([read(ref), read(ref)]);
      expect(first.map((r) => r.status)).toEqual([200, 200]);
      const opened = (await first[0]!.json()) as { docId: string };
      expect(opened.docId).toBeTruthy();
      expect(await first[1]!.json()).toEqual(opened);
      await sourceRead(source, actor, space, (tx) =>
        fenceSource(tx, a.org, [["file_space", id]], a.userId),
      );
      expect(await (await read(ref)).json()).toEqual(opened);
      await admin.query(
        "update torchling_governance.a_doc_access_grants set revoked_at=now(),revoke_reason='source_sync' where doc_id=$1",
        [opened.docId],
      );
      expect(
        await (
          await resolve({ sourceKind: "file_space_entry", legacyRef: ref, fileSpaceId: id })
        ).json(),
      ).toEqual(opened);
      const denied = await read(ref, randomUUID());
      expect(denied.status).toBe(403);
      expect(denied.headers.get("X-Doc-Deny-Reason")).toBe("LEGACY_GRANT_MISSING");
      expect(await denied.json()).toEqual({ ok: false, code: "DOC_ACCESS_REVOKED" });
      for (const [name, data, status] of [
        ["large.md", Buffer.alloc(16_777_217), 413],
        ["empty.md", Buffer.alloc(0), 413],
        ["bad.exe", Buffer.from("test"), 415],
        ["script.md", Buffer.from("<script>bad</script>"), 415],
      ] as const) {
        const bad = await legacy(name, data);
        const rejected = await read(bad);
        expect(rejected.status).toBe(status);
        expect(rejected.headers.get("X-Doc-Deny-Reason")).toBe("LEGACY_VALIDATION_REJECTED");
        expect(
          (
            await admin.query(
              "select id from torchling_governance.a_doc_assets where legacy_ref=$1",
              [bad],
            )
          ).rowCount,
        ).toBe(0);
      }
      const missing = await read(
        await legacy("marker.md", Buffer.alloc(0), "application/x-torchling-document"),
      );
      expect(missing.headers.get("X-Doc-Deny-Reason")).toBe("LEGACY_ASSET_MISSING");
      const quotaFile = await legacy("quota.md", Buffer.from("over quota"));
      await admin.query("update torchling_governance.file_spaces set quota=1 where id=$1", [id]);
      const over = await read(quotaFile);
      expect(over.status).toBe(413);
      expect(over.headers.get("X-Doc-Deny-Reason")).toBe("LEGACY_VALIDATION_REJECTED");
      expect(
        (
          await admin.query("select 1 from torchling_governance.a_doc_assets where legacy_ref=$1", [
            quotaFile,
          ])
        ).rowCount,
      ).toBe(0);
      const { id: quotaDisk } = await call("create", { name: "test company" });
      const b = Buffer.from("single quota");
      const { uploadId } = await uploads.db.init(actor, {
        ...init(b, quotaDisk),
        ownerKind: "company_disk",
      });
      await uploads.chunk(actor, uploadId, 0, b, digest(b));
      const [res, replay] = await Promise.all([
        uploads.complete(actor, uploadId),
        uploads.complete(actor, uploadId),
      ]);
      expect(res).toEqual(replay);
      expect((await call("list", { space: quotaDisk })).rows).toMatchObject([
        { size: 0, name: "test.txt" },
      ]);
      expect(
        (await diskCatalog(source, actor, await call("catalog"))).spaces.find(
          (v) => v.id === quotaDisk,
        )?.used,
      ).toBe(b.length);
      expect(await openTicket(d.pool, a, res.docId ?? "")).toMatchObject({ derivedPerm: "edit" });
    } finally {
      await admin.query("update public.member set role='member' where id=$1", [a.memberId]);
      await sourcePool.end();
    }
  }, 30000);
  it("real source group binds the revision and rolls both fences back with the source transaction", async () => {
    if (!url) throw Error("missing URL");
    const sourcePool = createPool(url.replace(new URL(url).username, "rakazo_app"));
    const source = { ...d, sourcePool, resolveUpload: undefined };
    const uploads = new ResumableUploads(source);
    const spaceId = randomUUID();
    const who = { org: a.org, userId: a.userId, spaceId };
    try {
      await admin.query("update public.member set role='owner' where id=$1", [a.memberId]);
      await admin.query('insert into public.spaces(id,"organizationId",name) values($1,$2,$1)', [
        spaceId,
        a.org,
      ]);
      await admin.query(
        'insert into public.space_members(id,"spaceId","organizationId","userId","createdAt") values($1,$2,$3,$4,now())',
        [randomUUID(), spaceId, a.org, a.userId],
      );
      await admin.query(
        "insert into torchling_governance.company_workspaces(org,shared) values($1,$2) on conflict(org) do update set shared=excluded.shared",
        [a.org, spaceId],
      );
      const { groupId } = await sourceRead(source, a, spaceId, async (tx) =>
        createGroup(await groupActor(tx, who, undefined), {
          requestId: randomUUID(),
          name: "files",
        }),
      );
      const b = Buffer.from("group file");
      const { uploadId } = await uploads.db.init(a, init(b, groupId));
      await uploads.chunk(a, uploadId, 0, b, digest(b));
      const res = await uploads.complete(a, uploadId);
      const linked = await admin.query(
        "select m.message_id,f.bytes from torchling_governance.group_messages m join torchling_governance.a_doc_assets a on m.message_id=a.legacy_ref left join torchling_governance.group_files f using(group_id,message_id) where a.id=$1",
        [res.docId],
      );
      expect(linked.rowCount).toBe(1);
      expect(linked.rows[0].bytes).toBeNull();
      const stale = await uploads.db.init(a, init(Buffer.from("pending"), groupId));
      const change = (rollback: boolean) =>
        sourceRead(source, a, spaceId, async (tx) => {
          const ctx = await groupActor(tx, who, undefined);
          const g = await lockGroup(ctx, groupId, true);
          await fenceGroup(ctx, g, a.userId);
          if (rollback) throw Error("source rollback");
        });
      await expect(change(true)).rejects.toThrow("source rollback");
      expect((await uploads.db.get(a, stale.uploadId)).status.status).toBe("open");
      await change(false);
      await expect(uploads.db.get(a, stale.uploadId)).rejects.toThrow("SOURCE_FENCE_STALE");
    } finally {
      await admin.query("update public.member set role='member' where id=$1", [a.memberId]);
      await sourcePool.end();
    }
  }, 30000);
  it("real source dialogue links one message to a revision without bytea", async () => {
    if (!url) throw Error("missing URL");
    const sourcePool = createPool(url.replace(new URL(url).username, "rakazo_app"));
    const source = { ...d, sourcePool, resolveUpload: undefined };
    const uploads = new ResumableUploads(source);
    const peer = randomUUID(),
      member = randomUUID();
    try {
      await admin.query(
        'insert into public."user"(id,name,email,"updatedAt") values($1,$1,$2,now())',
        [peer, `${peer}@example.invalid`],
      );
      await admin.query("insert into public.member values($1,$2,$3,'member',now())", [
        member,
        a.org,
        peer,
      ]);
      const b = Buffer.from("message");
      const { uploadId } = await uploads.db.init(a, {
        ...init(b, peer),
        ownerKind: "direct_dialogue",
      });
      await uploads.chunk(a, uploadId, 0, b, digest(b));
      const res = await uploads.complete(a, uploadId);
      const messages = await admin.query(
        "select seq::text,bytes from torchling_governance.direct_messages left join torchling_governance.dialogue_files using(seq) where request_id=$1",
        [uploadId],
      );
      expect(messages.rowCount).toBe(1);
      expect(messages.rows[0].bytes).toBeNull();
      const seq = messages.rows[0].seq;
      const links = await dialogueLinks(source, a, pairKey(a.memberId, member), [seq]);
      expect(links.get(seq)).toMatchObject({ docId: res.docId, revisionId: res.revisionId });
    } finally {
      await sourcePool.end();
    }
  }, 30000);
  it("serves the P2 client routes and limits Office capabilities to current tickets", async () => {
    const app = new Hono();
    const stop = mountResumableUploads(app, d);
    mountOfficeAndWopi(app, d);
    mountAcl(app, d);
    const headers = { origin: d.origin, "content-type": "application/json" };
    const post = (path: string, body: unknown) =>
      app.request(docs + path, { method: "POST", headers, body: JSON.stringify(body) });
    try {
      const bytes = exportDocx(["hello"]);
      const target = { ...init(bytes), fileName: "example.docx", parent: null, replyTo: null };
      const res = await post("/uploads/init", target);
      expect(res.status).toBe(200);
      const { uploadId } = (await res.json()) as { uploadId: string };
      const path = `/uploads/${uploadId}`;
      const put = await app.request(`${docs + path}/chunks/0`, {
        method: "PUT",
        headers: { origin: d.origin, "x-chunk-sha256": digest(bytes) },
        body: new Uint8Array(bytes),
      });
      expect(put.status).toBe(200);
      expect(await (await app.request(`${docs + path}/status`)).json()).toMatchObject({
        receivedChunks: [0],
        missingChunkCount: 0,
      });
      const result = (await (await post(`${path}/complete`, {})).json()) as { docId: string };
      const tickets = await post(`/${result.docId}/tickets`, { mode: "edit" });
      expect(await tickets.json()).toMatchObject({
        ticket: { canConvertNative: true, wopiEligible: false, ext: "docx" },
      });
    } finally {
      stop();
    }
  });
  it("rejects incorrect hashes and lengths, persists cancellation with no asset or bytes", async () => {
    const bytes = Buffer.from("cancel");
    const target = init(bytes),
      { uploadId } = await api.db.init(a, target);
    await expect(api.chunk(a, uploadId, 0, bytes, "b".repeat(64))).rejects.toThrow(
      "CHUNK_MISMATCH",
    );
    await expect(api.chunk(a, uploadId, 0, Buffer.of(0), digest(Buffer.of(0)))).rejects.toThrow(
      "CHUNK_MISMATCH",
    );
    await api.chunk(a, uploadId, 0, bytes, digest(bytes));
    const chunk = (await api.db.get(a, uploadId)).chunks[0];
    expect((await api.abort(a, uploadId)).status).toBe("aborted");
    expect(
      (
        await admin.query(
          "select 1 from torchling_governance.a_doc_upload_events where upload_session_snapshot_id=$1 and event_type='upload_aborted' and resulting_doc_id is null",
          [uploadId],
        )
      ).rowCount,
    ).toBe(1);
    expect(
      (
        await admin.query(
          "select 1 from torchling_governance.a_doc_assets where owner_object_id=$1",
          [target.ownerObjectId],
        )
      ).rowCount,
    ).toBe(0);
    await expect(d.store.read(chunk?.temp_storage_key ?? "")).rejects.toThrow();
  });
  it("binds an idempotency key to its digest and refuses a mismatched final digest", async () => {
    const target = init(Buffer.from("abc")),
      { uploadId } = await api.db.init(a, target);
    await expect(api.db.init(a, { ...target, expectedSha256: "e".repeat(64) })).rejects.toThrow(
      "IDEMPOTENCY_MISMATCH",
    );
    const b = Buffer.from("bad");
    await api.chunk(a, uploadId, 0, b, digest(b));
    await expect(api.complete(a, uploadId)).rejects.toThrow("DIGEST_MISMATCH");
    await api.abort(a, uploadId);
  });
  it("deduplicates only inside the same authorized target, name and folder", async () => {
    const b = Buffer.from("same digest"),
      v = init(b);
    const { uploadId } = await api.db.init(a, v);
    await api.chunk(a, uploadId, 0, b, digest(b));
    const first = await api.complete(a, uploadId);
    const again = await api.db.init(a, { ...v, idempotencyKey: randomUUID() });
    expect(again).toMatchObject({
      status: "completed",
      docId: first.docId,
      dedupMatchedDocId: first.docId,
    });
    expect(await api.complete(a, again.uploadId)).toEqual(again);
    for (const other of [init(b), { ...v, idempotencyKey: randomUUID(), replyTo: "other" }]) {
      const retry = await api.db.init(a, other);
      expect(retry).toMatchObject({ status: "open", dedupMatchedDocId: null });
      await api.abort(a, retry.uploadId);
    }
  });
  it("uploads 64 real 8 MiB parts, resumes, replays and commits only one immutable asset", async () => {
    const part = Buffer.alloc(8388608);
    part.writeUInt32BE(24, 0);
    part.write("ftypisom", 4);
    part.write("moov", 32);
    part.write("mdat", 48);
    const hash = createHash("sha256");
    for (let i = 0; i < 64; i++) {
      part.writeUInt32BE(i, 100);
      hash.update(part);
    }
    const target = {
      ...init(part),
      fileName: "video.mp4",
      expectedSizeBytes: size,
      expectedSha256: hash.digest("hex"),
    };
    const { uploadId } = await api.db.init(a, target);
    for (let i = 0; i < 64; i++) {
      part.writeUInt32BE(i, 100);
      const result = await api.chunk(a, uploadId, i, part, digest(part));
      if (i === 4) {
        expect(await new ResumableUploads(d).db.init(a, target)).toEqual(result);
        expect((await api.chunk(a, uploadId, i, part, digest(part))).missingChunkCount).toBe(59);
      }
    }
    const [first, second] = await Promise.all([
      api.complete(a, uploadId),
      api.complete(a, uploadId),
    ]);
    expect(first.docId).toBeTruthy();
    expect(first).toEqual(second);
    expect(
      (
        await admin.query(
          "select size_bytes from torchling_governance.a_doc_assets where org=$1 and owner_object_id=$2",
          [a.org, target.ownerObjectId],
        )
      ).rows,
    ).toEqual([{ size_bytes: String(size) }]);
    expect((await api.db.get(a, uploadId)).chunks).toHaveLength(0);
  }, 180000);
  it("blocks a customer upload on either source fence before projection catches up", async () => {
    for (const scope of ["group", "customer"]) {
      const target = init(Buffer.of(65), `customer-${randomUUID()}`),
        { uploadId } = await api.db.init(a, target);
      await admin.query(
        "update torchling_governance.a_doc_revocation_fences set fence_seq=fence_seq+1 where org=$1 and scope_kind=$2 and scope_key=$3",
        [a.org, scope, scope === "customer" ? customer : target.ownerObjectId],
      );
      await expect(api.db.get(a, uploadId)).rejects.toThrow("SOURCE_FENCE_STALE");
    }
  });
  it("denies expired content immediately and retries failed physical cleanup", async () => {
    const b = Buffer.from("expires");
    const { uploadId } = await api.db.init(a, init(b, `customer-${randomUUID()}`));
    await api.chunk(a, uploadId, 0, b, digest(b));
    const { docId } = await api.complete(a, uploadId);
    if (!docId) throw Error("missing document");
    await admin.query(
      "update torchling_governance.a_doc_assets set customer_expires_at=clock_timestamp()-interval '1 second' where id=$1",
      [docId],
    );
    await expect(
      engineTx(d.pool, a.org, async (tx) => authorize(await lockDocument(tx, a, docId))),
    ).rejects.toThrow();
    await expect(
      purgeExpired({
        ...d,
        store: {
          ...d.store,
          remove: async () => {
            throw Error("storage offline");
          },
        },
      }),
    ).rejects.toThrow("storage offline");
    await purgeExpired(d);
    await api.clean();
    await api.clean();
    expect(
      (
        await admin.query(
          "select bool_and(redacted_expired_event) redacted from torchling_governance.a_doc_upload_events where upload_session_snapshot_id=$1",
          [uploadId],
        )
      ).rows[0]?.redacted,
    ).toBe(true);
  });

  it("prevents cross-target disclosure and removes bookmarks without deleting pinned evidence", async () => {
    const b = Buffer.from("evidence");
    const { uploadId } = await api.db.init(a, init(b));
    await api.chunk(a, uploadId, 0, b, digest(b));
    const { docId, revisionId } = await api.complete(a, uploadId);
    if (!docId || !revisionId) throw Error("missing revision");
    const space = randomUUID();
    await admin.query('insert into public.spaces(id,"organizationId",name) values($1,$2,$1)', [
      space,
      a.org,
    ]);
    await admin.query(
      'insert into public.space_members(id,"spaceId","organizationId","userId","createdAt") values($1,$2,$3,$4,now())',
      [randomUUID(), space, a.org, a.userId],
    );
    const v = {
      targetSpaceId: space,
      targetKind: "work_delivery_t32" as const,
      relationKind: "delivery" as const,
      targetId: randomUUID(),
      batchNo: 2,
      businessVersion: 2,
      pinnedRevisionId: revisionId,
    };
    const authority = async () => "deliver" as const;
    const linked = await bindReference(d.pool, a, docId, v, authority);
    expect(linked).toMatchObject({
      pinnedRevisionNo: 1,
      grantsDocumentReadAccess: false,
      batchNo: 2,
    });
    await expect(
      bindReference(d.pool, a, docId, { ...v, targetId: randomUUID() }, async () => "read"),
    ).rejects.toThrow("REF_TARGET_DENIED");
    await bindReference(
      d.pool,
      a,
      docId,
      {
        targetKind: "private_bookmark",
        targetId: a.memberId,
        pinnedRevisionId: revisionId,
        relationKind: "bookmark",
      },
      authority,
    );
    expect(await scopedReferences(d.pool, a, docId, authority, "all")).toMatchObject({
      removedScopes: ["private_bookmark"],
      preservedReferencesCount: 1,
      globalAssetDeleted: false,
    });
    await admin.query(
      "update torchling_governance.a_doc_revocation_fences set fence_seq=fence_seq+1 where org=$1 and scope_kind='ref_target' and scope_key=$2",
      [a.org, `${v.targetKind}:${v.targetId}`],
    );
    expect(await scopedReferences(d.pool, a, docId, authority)).toEqual({ references: [] });
  });
  it("replays a signed Office callback once and rechecks revocation before returning any replay", async () => {
    const b = exportDocx(["first"]),
      target = { ...init(b), fileName: "office.docx" };
    const { uploadId } = await api.db.init(a, target);
    await api.chunk(a, uploadId, 0, b, digest(b));
    const { docId } = await api.complete(a, uploadId);
    if (!docId) throw Error("missing");
    const t = await openTicket(d.pool, a, docId);
    const origin = "https://office.example.invalid",
      config = { provider: "onlyoffice" as const, secret: randomUUID(), origins: [origin] };
    const raw = Buffer.from(
      JSON.stringify({
        provider: config.provider,
        nonce: randomUUID(),
        timestamp: Date.now(),
        scopeToken: t.scopeToken,
        docId,
        ticketId: t.ticketId,
        baseRevisionId: t.revisionId,
        baseEtag: t.etag,
        action: "PutFile",
        bodyBase64: exportDocx(["second"]).toString("base64"),
      }),
    );
    const sig = createHmac("sha256", config.secret).update(`${origin}\n`).update(raw).digest("hex");
    const send = () => wopiPut(d, raw, origin, sig, config);
    const initial = await send();
    expect(await send()).toMatchObject({ revisionId: initial.revisionId, replayed: true });
    await admin.query(
      "update torchling_governance.a_doc_revocation_fences set fence_seq=fence_seq+1 where org=$1 and scope_kind='group' and scope_key=$2",
      [a.org, target.ownerObjectId],
    );
    await expect(send()).rejects.toMatchObject({
      code: "TICKET_REVOKED",
      status: 403,
      details: { revisionWritten: false, signatureVerified: true, blockEventRecorded: true },
    });
    expect(
      (
        await admin.query("select 1 from torchling_governance.a_doc_revisions where doc_id=$1", [
          docId,
        ])
      ).rowCount,
    ).toBe(2);
  });
});
