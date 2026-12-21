import { randomUUID } from "node:crypto";
import { applyDocumentPatch, documentFence, scopeToken } from "@rakazo/contracts/doc-engine";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DocActor, Fence, Publication, Scope } from "./index.js";
import {
  audit,
  authorize,
  commitRevision,
  docPool,
  engineTx,
  fenceSource,
  humanOnly,
  lockDocument,
  openTicket,
  registerAsset,
  withTicket,
} from "./index.js";

it("uses canonical scope tokens and separate reference limits", () => {
  expect(scopeToken.safeParse(`${"A".repeat(42)}5`).success).toBe(false);
  for (const scopeKind of [
    "user_all",
    "space",
    "role_subject",
    "file_space",
    "group",
    "project",
    "customer",
    "ref_target",
  ]) {
    const max = scopeKind === "ref_target" ? 200 : 160;
    for (const n of [max, max + 1])
      expect(
        documentFence.safeParse({ scopeKind, scopeKey: "x".repeat(n), fenceSeq: 1 }).success,
      ).toBe(n === max);
  }
});
it("never takes replacement ops from a human acceptance request or a run", () => {
  const data = {
    mode: "human_accept",
    patchId: randomUUID(),
    baseRevisionId: randomUUID(),
    baseEtag: "revision-1",
  };
  expect(applyDocumentPatch.safeParse(data).success).toBe(true);
  expect(applyDocumentPatch.safeParse({ ...data, ops: [] }).success).toBe(false);
  expect(() => humanOnly({ actorType: "bot" } as DocActor)).toThrow("HUMAN_ONLY_ACTION");
});
const url = process.env.DOC_TEST_ADMIN_URL;
describe.runIf(!!url)("disposable PostgreSQL document engine", () => {
  const admin = new Pool({ connectionString: url });
  const engine = new Pool({ connectionString: process.env.DOC_ENGINE_DATABASE_URL });
  const app = new Pool({ connectionString: url?.replace(new URL(url).username, "rakazo_app") });
  const org = randomUUID(),
    uid = randomUUID(),
    member = randomUUID(),
    sid = randomUUID(),
    space = randomUUID();
  const a: DocActor = { org, userId: uid, memberId: member, sessionId: sid, actorType: "human" };
  function pub(): Publication {
    return {
      backend: "local_managed",
      key: randomUUID(),
      id: randomUUID(),
      size: 2,
      sha256: "a".repeat(64),
      mime: "text/plain",
    };
  }
  async function create(scope: Scope = {}, actor = a) {
    const id = randomUUID();
    const rev = await registerAsset(
      engine,
      actor,
      {
        ...scope,
        id,
        ownerKind: "private_disk",
        ownerId: uid,
        namespace: "torchling-attachments",
        name: "doc.txt",
        sourceKind: "native_upload",
        customerExpiresAt: scope.customer_id ? new Date(Date.now() + 60000) : undefined,
      },
      pub(),
      async () => ({ layer: "private_owner", perm: "edit" }),
    );
    return { id, base: { baseRevisionId: rev.revisionId, baseEtag: rev.etag } };
  }
  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1" || !new URL(url).pathname.startsWith("/doc"))
      throw Error("Disposable local fixture required");
    expect(() => docPool(url)).toThrow("DOC_ENGINE_UNAVAILABLE");
    await admin.query(
      'insert into public.organization(id,name,slug,"createdAt") values($1,$1,$1,now())',
      [org],
    );
    await admin.query(
      'insert into public."user"(id,name,email,"updatedAt") values($1,$1,$2,now())',
      [uid, `${uid}@example.invalid`],
    );
    await admin.query("insert into public.member values($1,$2,$3,'member',now())", [
      member,
      org,
      uid,
    ]);
    await admin.query(
      `insert into public.session(id,"userId","activeOrganizationId",token,"updatedAt","expiresAt") values($1,$2,$3,$1,now(),now()+interval '1 hour')`,
      [sid, uid, org],
    );
    await admin.query('insert into public.spaces(id,"organizationId",name) values($1,$2,$1)', [
      space,
      org,
    ]);
    await admin.query(
      'insert into public.space_members(id,"spaceId","organizationId","userId","createdAt") values($1,$2,$3,$4,now())',
      [randomUUID(), space, org, uid],
    );
  });
  afterAll(async () => {
    await Promise.all([admin.end(), engine.end(), app.end()]);
  });
  it("rolls back the head and revision with an audit constraint error on the same engine connection", async () => {
    const { id, base } = await create();
    const save = async (fail: boolean) =>
      engineTx(engine, org, async (tx) => {
        const d = await lockDocument(tx, a, id);
        const result = await commitRevision(d, base, pub(), "saved");
        if (fail) await audit(tx, a, id, "bad_action");
        return result;
      });
    await expect(save(true)).rejects.toMatchObject({ code: "23514" });
    expect((await openTicket(engine, a, id)).revisionNo).toBe(1);
    expect((await save(false)).revisionNo).toBe(2);
    await expect(save(false)).rejects.toMatchObject({
      status: 409,
      details: { baseRevision: { revisionNo: 1 }, currentRevision: { revisionNo: 2 } },
    });
    await expect(engineTx(app, org, async () => 1)).rejects.toThrow("ENGINE_ROLE_REQUIRED");
  });
  it.each([
    "group",
    "project",
    "file_space",
    "customer",
    "role_subject",
    "space",
    "user_all",
  ] as const)("blocks stale %s before projection catch-up", async (kind) => {
    const key =
      kind === "space"
        ? space
        : kind === "role_subject" || kind === "user_all"
          ? uid
          : randomUUID();
    const { id, base } = await create({
      space_id: space,
      source_group_id: kind === "group" ? key : null,
      source_file_space_id: kind === "file_space" ? key : null,
      customer_id: kind === "customer" ? key : null,
      source_project_id: kind === "project" ? key : null,
    });
    const ticket = await openTicket(engine, a, id);
    const tx = await app.connect();
    try {
      await tx.query("begin");
      await fenceSource(tx, org, [[kind, key]], uid);
      await tx.query("commit");
    } finally {
      tx.release();
    }
    await expect(
      withTicket(engine, { org, token: ticket.scopeToken }, id, "read", async () => true),
    ).rejects.toMatchObject({ code: "SOURCE_FENCE_STALE", status: 403 });
    await expect(
      engineTx(engine, org, async (tx) =>
        commitRevision(await lockDocument(tx, a, id), base, pub(), "saved"),
      ),
    ).rejects.toMatchObject({ status: 403, code: "SOURCE_FENCE_STALE" });
  });
  it("serializes a concurrent writer behind a pending source commit", async () => {
    const { id } = await create();
    const tx = await app.connect();
    let committed = false;
    try {
      await tx.query("begin");
      const fence: Fence = ["user_all", uid];
      await fenceSource(tx, org, [fence], uid);
      const pending = engineTx(engine, org, async (client) =>
        authorize(await lockDocument(client, a, id)),
      );
      const result = expect(pending).rejects.toMatchObject({ code: "SOURCE_FENCE_STALE" });
      let waiting = false;
      for (let i = 0; i < 100 && !waiting; i++)
        waiting =
          (
            await admin.query(
              "select 1 from pg_locks where locktype='advisory' and not granted and database=(select oid from pg_database where datname=current_database())",
            )
          ).rows.length > 0;
      await tx.query("commit");
      committed = true;
      await result;
      expect(waiting).toBe(true);
    } finally {
      if (!committed) await tx.query("rollback");
      tx.release();
    }
  });
  it("rejects another conversation, missing sessions and a new membership instance", async () => {
    const actor = { ...a, conversationId: randomUUID() };
    const { id } = await create({}, actor);
    const ticket = await openTicket(engine, actor, id);
    await expect(
      openTicket(engine, { ...actor, sessionId: randomUUID() }, id),
    ).rejects.toMatchObject({ status: 403 });
    await expect(openTicket(engine, a, id)).rejects.toMatchObject({ status: 403 });
    await admin.query("delete from public.member where id=$1", [member]);
    const next = randomUUID();
    await admin.query("insert into public.member values($1,$2,$3,'member',now())", [
      next,
      org,
      uid,
    ]);
    await expect(openTicket(engine, { ...actor, memberId: next }, id)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      withTicket(engine, { org, token: ticket.scopeToken }, id, "read", async () => true),
    ).rejects.toMatchObject({ status: 403 });
  });
});
