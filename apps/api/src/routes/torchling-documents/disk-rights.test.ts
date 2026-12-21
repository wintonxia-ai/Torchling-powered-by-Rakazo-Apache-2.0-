import { randomUUID } from "node:crypto";
import type { DocActor } from "@rakazo/db/doc-engine";
import { Context } from "hono";
import { expect, it } from "vitest";
import type { Docs } from "./acl-and-tickets.js";
import { diskEntry, diskRights } from "./resumable-uploads.js";

const docs = {} as Docs;
const actor: DocActor = {
  actorType: "human",
  userId: "owner",
  org: "org",
  sessionId: "session",
  memberId: "member",
};
const disk = (kind: string, permission = "manage", native: string | null = null) => ({
  id: randomUUID(),
  kind,
  native,
  permission,
  used: 3,
  quota: 100,
});
const post = disk("public-bot", "access");
const personal = disk("private");
const team = disk("ai-org", "manage", "team");
const company = disk("company", "access");
const project = disk("project", "manage", "project");
const spaces = [post, personal, team, company, project];
async function call(op: string) {
  if (op === "catalog_existing") return { spaces };
  if (op === "list") return { rows: [] };
  throw Error(`Unexpected disk operation ${op}`);
}

it.each([
  { space: personal, kind: "private_disk" },
  { space: team, kind: "ai_org_disk" },
  { space: company, kind: "company_disk" },
  { space: project, kind: "project_disk" },
] as const)(
  "lists $kind with a linked public bot and preserves its own grant",
  async ({ space, kind }) => {
    const input = { space: space.id, parent: randomUUID() };
    const response = await diskEntry(
      new Context(new Request("http://localhost/list")),
      docs,
      actor,
      input,
      "list",
      call,
      false,
    );
    if (!(response instanceof Response)) throw Error("Expected a listing");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ rows: [] });

    const manage = space.permission === "manage";
    await expect(
      diskRights(docs, actor, space.native ?? space.id, manage, call),
    ).resolves.toMatchObject({
      ownerKind: kind,
      ownerId: kind === "project_disk" ? space.native : space.id,
      source_file_space_id: space.id,
      grant: { perm: manage ? "edit" : "read", delete: manage },
    });
  },
);

const denied = { code: "DOC_ACCESS_REVOKED", status: 403 };
it("never grants document upload or delete rights to a public mount, even if marked manage", async () => {
  const context = new Context(new Request("http://localhost/upload", { method: "POST" }));
  await expect(
    diskEntry(context, docs, actor, { space: post.id }, "upload", call, true),
  ).rejects.toMatchObject(denied);
  for (const write of [true, false]) {
    await expect(diskRights(docs, actor, post.id, write, call)).rejects.toMatchObject(denied);
    await expect(
      diskRights(docs, actor, post.id, write, async () => ({
        spaces: [{ ...post, permission: "manage" }, personal],
      })),
    ).rejects.toMatchObject(denied);
  }
});

it("does not promote ordinary read access when other disks are managed", async () => {
  await expect(diskRights(docs, actor, company.id, true, call)).rejects.toMatchObject(denied);
});
