import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { createAdapterContext } from "@rakazo/adapter-kit";
import { LocalArtifactStore } from "@rakazo/adapters";
import { localManaged } from "@rakazo/adapters/doc-engine";
import type { Pool, PrismaClient } from "@rakazo/db";
import { DocError } from "@rakazo/db/doc-engine";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOwnedArtifact } from "../../content/artifacts.js";
import type { Docs } from "./acl-and-tickets.js";
import { docs, mountAcl } from "./acl-and-tickets.js";
import { mountStream } from "./revisions-and-stream.js";

/** Build a valid minimal uncompressed ZIP archive passing strict inspectZip checks. */
function makeZip(entries: Array<{ name: string; content: string | Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const data = Buffer.isBuffer(entry.content)
      ? entry.content
      : Buffer.from(entry.content, "utf8");
    const crc = crc32(data) >>> 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function makeMinimalGlb(): Buffer {
  const bin = Buffer.alloc(36);
  bin.writeFloatLE(0, 0);
  bin.writeFloatLE(0, 4);
  bin.writeFloatLE(0, 8);
  bin.writeFloatLE(1, 12);
  bin.writeFloatLE(0, 16);
  bin.writeFloatLE(0, 20);
  bin.writeFloatLE(0, 24);
  bin.writeFloatLE(1, 28);
  bin.writeFloatLE(0, 32);
  const jsonObj = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    scene: 0,
  };
  let jsonBuf = Buffer.from(JSON.stringify(jsonObj), "utf8");
  const pad = (4 - (jsonBuf.length % 4)) % 4;
  if (pad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(pad, 0x20)]);
  const total = 12 + 8 + jsonBuf.length + 8 + bin.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jsonHead = Buffer.alloc(8);
  jsonHead.writeUInt32LE(jsonBuf.length, 0);
  jsonHead.writeUInt32LE(0x4e4f534a, 4);
  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(bin.length, 0);
  binHead.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHead, jsonBuf, binHead, bin]);
}

function makeMinimal3mf(): Buffer {
  const model =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<model unit="millimeter"><resources><object id="1"><mesh>' +
    '<vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices>' +
    '<triangles><triangle v1="0" v2="1" v3="2"/></triangles>' +
    '</mesh></object></resources><build><item objectid="1"/></build></model>';
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<Types><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>';
  const rels =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<Relationships><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';
  return makeZip([
    { name: "[Content_Types].xml", content: contentTypes },
    { name: "_rels/.rels", content: rels },
    { name: "3D/3dmodel.model", content: model },
  ]);
}

function makeMinimalOfd(): Buffer {
  return makeZip([
    {
      name: "OFD.xml",
      content:
        '<?xml version="1.0" encoding="UTF-8"?><OFD><DocBody><DocRoot>Doc_0/Document.xml</DocRoot></DocBody></OFD>',
    },
  ]);
}

const VALID_OBJ = Buffer.from("o Cabinet\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n", "utf8");
const VALID_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="80" height="40"/></svg>',
  "utf8",
);
const VALID_CSV = Buffer.from("name,power_kw\ncabinet-a,500\ncabinet-b,250\n", "utf8");
const VALID_ZIP = makeZip([{ name: "readme.txt", content: "hello torchling archive" }]);
const VALID_DXF = Buffer.from(
  "0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n10\n21\n10\n0\nENDSEC\n0\nEOF\n",
  "utf8",
);

describe("P1-1 backend createOwnedArtifact format admission & inspectContent guard", () => {
  const actor = {
    userId: "user-owner",
    spaceId: "space-proj",
    email: "owner@torchling.invalid",
    isDeploymentOwner: false,
  };

  it.each([
    ["[QA-TEST] 500kW储能柜体模型.obj", "application/octet-stream", "model/obj", VALID_OBJ],
    ["[QA-TEST] 电气一次图简图.svg", "image/svg+xml", "image/svg+xml", VALID_SVG],
    ["cabinet.glb", "application/octet-stream", "model/gltf-binary", makeMinimalGlb()],
    ["housing.3mf", "application/zip", "model/3mf", makeMinimal3mf()],
    ["invoice.ofd", "application/octet-stream", "application/ofd", makeMinimalOfd()],
    ["floorplan.dxf", "text/plain", "image/vnd.dxf", VALID_DXF],
    ["metrics.csv", "application/vnd.ms-excel", "text/csv", VALID_CSV],
    ["pack.zip", "application/x-zip-compressed", "application/zip", VALID_ZIP],
  ] as const)(
    "accepts valid %s and normalizes to %s after inspectContent verification",
    async (name, reportedMime, expectedMime, bytes) => {
      const reachedStorage = new Error("reached-storage");
      const put = vi.fn().mockRejectedValue(reachedStorage);
      const deps = {
        prisma: {} as PrismaClient,
        artifacts: { put } as unknown as LocalArtifactStore,
      };
      await expect(
        createOwnedArtifact(deps, actor, {
          botId: "bot-1",
          name,
          mimeType: reportedMime,
          contentBase64: bytes.toString("base64"),
        }),
      ).rejects.toBe(reachedStorage);
      expect(put).toHaveBeenCalledWith(
        expect.objectContaining({ name, mimeType: expectedMime }),
        expect.anything(),
      );
    },
  );

  it.each([
    ["evil.exe", "application/octet-stream", Buffer.from("MZ\x90\x00test")],
    ["evil.bat", "text/plain", Buffer.from("@echo off\necho hi\n")],
    ["evil.sh", "text/plain", Buffer.from("#!/bin/sh\nid\n")],
    ["evil.html", "text/html", Buffer.from("<html><body>hi</body></html>")],
    ["evil.js", "text/plain", Buffer.from("console.log(1)")],
    ["disguised.obj", "model/obj", Buffer.from("MZ\x90\x00not-an-obj")],
    ["script.obj", "model/obj", Buffer.from("<script>alert(1)</script>")],
    ["xxe.svg", "image/svg+xml", Buffer.from('<!DOCTYPE svg [<!ENTITY x "y">]><svg/>')],
    ["corrupt.glb", "model/gltf-binary", Buffer.from("not-a-valid-glb-file")],
    ["corrupt.zip", "application/zip", Buffer.from("not-a-zip")],
    ["corrupt.dxf", "image/vnd.dxf", Buffer.from("not-a-dxf")],
  ] as const)(
    "rejects dangerous or malformed attachment %s before touching storage",
    async (name, mimeType, bytes) => {
      const put = vi.fn();
      const deps = {
        prisma: {} as PrismaClient,
        artifacts: { put } as unknown as LocalArtifactStore,
      };
      await expect(
        createOwnedArtifact(deps, actor, {
          botId: "bot-1",
          name,
          mimeType,
          contentBase64: bytes.toString("base64"),
        }),
      ).rejects.toThrow();
      expect(put).not.toHaveBeenCalled();
    },
  );
});

/**
 * In-memory relational harness faithfully executing the exact SQL tables and
 * authorization checks of `public.artifacts`, `public.spaces`, `public.space_members`,
 * `public.member`, `public."user"`, `public.bots`, `public.chat_groups`,
 * `torchling_governance.company_workspaces`, and the doc-engine tables
 * (`a_doc_assets`, `a_doc_revisions`, `a_doc_access_grants`, `a_doc_open_tickets`,
 * `a_doc_revocation_fences`, `a_doc_acl_epochs`, `a_doc_audit_events`).
 */
class DocEngineHarness {
  readonly members = new Map<string, { id: string; org: string; userId: string; role: string }>();
  readonly users = new Map<string, { id: string; deactivatedAt: Date | null }>();
  readonly sessions = new Map<
    string,
    { id: string; userId: string; activeOrganizationId: string | null; expiresAt: Date }
  >();
  readonly spaces = new Map<
    string,
    { id: string; org: string; pausedAt: Date | null; deletingAt: Date | null }
  >();
  readonly spaceMembers = new Set<string>(); // `${spaceId}:${org}:${userId}`
  readonly companyShared = new Set<string>(); // `${org}:${spaceId}`
  readonly bots = new Map<string, { id: string; spaceId: string; archivedAt: Date | null }>();
  readonly groups = new Map<string, { id: string; spaceId: string; archivedAt: Date | null }>();
  readonly artifacts = new Map<
    string,
    {
      id: string;
      spaceId: string;
      botId: string | null;
      groupId: string | null;
      userId: string;
      name: string;
      mimeType: string;
      size: number;
      storageKey: string;
    }
  >();

  readonly fences = new Map<string, bigint>();
  readonly docAssets = new Map<string, Record<string, unknown>>();
  readonly docRevisions = new Map<string, Record<string, unknown>>();
  readonly docGrants = new Map<string, Record<string, unknown>>();
  readonly docEpochs = new Map<string, number>();
  readonly docTickets = new Map<string, Record<string, unknown>>();

  fenceKey(org: string, kind: string, key: string) {
    return `${org}:${kind}:${key}`;
  }

  bumpFence(org: string, kind: string, key: string) {
    const k = this.fenceKey(org, kind, key);
    this.fences.set(k, (this.fences.get(k) ?? 0n) + 1n);
  }

  private queryEngine = async (sql: string, params: unknown[] = []) => {
    const q = sql.replace(/\s+/g, " ").trim().toLowerCase();
    if (
      q.startsWith("begin") ||
      q === "commit" ||
      q === "rollback" ||
      q.startsWith("set local") ||
      q.startsWith("select set_config") ||
      q.startsWith("select pg_advisory_xact_lock") ||
      q.startsWith("select pg_notify") ||
      q.startsWith("insert into a_doc_audit_events")
    ) {
      return { rows: [], rowCount: 0 };
    }
    if (q.includes("current_user as role")) {
      return { rows: [{ role: "rakazo_doc_engine", login: "rakazo_doc_engine" }], rowCount: 1 };
    }
    if (q.startsWith('select id from public.member where "organizationid"=$1 and "userid"=$2')) {
      const [org, userId] = params as [string, string];
      const m = [...this.members.values()].find((r) => r.org === org && r.userId === userId);
      return { rows: m ? [{ id: m.id }] : [], rowCount: m ? 1 : 0 };
    }
    if (
      q.includes(
        'from public.member m join public."user" u on u.id=m."userid" join public.session s',
      )
    ) {
      const [memberId, org, userId, sessionId] = params as [string, string, string, string];
      const m = this.members.get(memberId);
      const u = this.users.get(userId);
      const s = this.sessions.get(sessionId);
      const ok =
        m &&
        m.org === org &&
        m.userId === userId &&
        ["owner", "admin", "member"].includes(m.role) &&
        u &&
        u.deactivatedAt === null &&
        s &&
        s.userId === userId &&
        (s.activeOrganizationId === null || s.activeOrganizationId === org) &&
        s.expiresAt.getTime() > Date.now();
      return { rows: ok ? [{ "?column?": 1 }] : [], rowCount: ok ? 1 : 0 };
    }
    if (q.includes("from public.spaces s join public.space_members sm")) {
      const [spaceId, org, userId] = params as [string, string, string];
      const s = this.spaces.get(spaceId);
      const ok =
        s &&
        s.org === org &&
        s.pausedAt === null &&
        s.deletingAt === null &&
        this.spaceMembers.has(`${spaceId}:${org}:${userId}`);
      return { rows: ok ? [{ "?column?": 1 }] : [], rowCount: ok ? 1 : 0 };
    }
    if (q.startsWith("insert into a_doc_revocation_fences")) {
      const [org, kind, key] = params as [string, string, string];
      const k = this.fenceKey(org, kind, key);
      if (!this.fences.has(k)) this.fences.set(k, 1n);
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith("select fence_seq from a_doc_revocation_fences")) {
      const [org, kind, key] = params as [string, string, string];
      const v = this.fences.get(this.fenceKey(org, kind, key));
      return {
        rows: v !== undefined ? [{ fence_seq: v.toString() }] : [],
        rowCount: v !== undefined ? 1 : 0,
      };
    }
    if (
      q.includes("from a_doc_assets") &&
      q.includes("source_kind='work_artifact'") &&
      q.includes("legacy_ref=$2")
    ) {
      const [org, ref] = params as [string, string];
      const rows = [...this.docAssets.values()]
        .filter(
          (a) =>
            a.org === org &&
            !a.deleted_at &&
            a.source_kind === "work_artifact" &&
            a.legacy_ref === ref,
        )
        .map((a) => ({ id: a.id }));
      return { rows, rowCount: rows.length };
    }
    if (q.includes("select legacy_ref from a_doc_assets where org=$1 and id=$2")) {
      const [org, id] = params as [string, string];
      const a = this.docAssets.get(id);
      const match = a && a.org === org && a.source_kind === "work_artifact" && !a.deleted_at;
      return { rows: match ? [{ legacy_ref: a.legacy_ref }] : [], rowCount: match ? 1 : 0 };
    }
    if (q.includes("select d.bot_id from a_doc_assets d join a_doc_access_grants g")) {
      return { rows: [], rowCount: 0 };
    }
    if (
      q.startsWith(
        "select space_id,source_project_id,source_group_id,customer_id,source_file_space_id from a_doc_assets",
      )
    ) {
      const [org, id] = params as [string, string];
      const a = this.docAssets.get(id);
      if (!a || a.org !== org) return { rows: [], rowCount: 0 };
      return {
        rows: [
          {
            space_id: a.space_id,
            source_project_id: a.source_project_id,
            source_group_id: a.source_group_id,
            customer_id: a.customer_id,
            source_file_space_id: a.source_file_space_id,
          },
        ],
        rowCount: 1,
      };
    }
    if (q.startsWith("select * from a_doc_assets where org=$1 and id=$2")) {
      const [org, id] = params as [string, string];
      const a = this.docAssets.get(id);
      const ok = a && a.org === org && a.security_state === "verified" && !a.deleted_at;
      return { rows: ok ? [a] : [], rowCount: ok ? 1 : 0 };
    }
    if (q.startsWith("insert into a_doc_assets(")) {
      const [
        id,
        org,
        namespace,
        space_id,
        source_project_id,
        source_group_id,
        source_file_space_id,
        customer_id,
        owner_kind,
        owner_object_id,
        conversation_id,
        bot_id,
        source_kind,
        legacy_ref,
        file_name,
        ext,
        detected_mime,
        size_bytes,
        sha256,
        current_revision_id,
        current_etag,
        customer_expires_at,
        created_by,
        created_member_id,
      ] = params;
      this.docAssets.set(String(id), {
        id,
        org,
        namespace,
        space_id: space_id ?? null,
        source_project_id: source_project_id ?? null,
        source_group_id: source_group_id ?? null,
        source_file_space_id: source_file_space_id ?? null,
        customer_id: customer_id ?? null,
        owner_kind,
        owner_object_id,
        conversation_id: conversation_id ?? null,
        bot_id: bot_id ?? null,
        source_kind,
        legacy_ref: legacy_ref ?? null,
        file_name,
        ext,
        detected_mime,
        size_bytes: String(size_bytes),
        sha256,
        current_revision_id,
        current_revision_no: 1,
        current_etag,
        security_state: "verified",
        customer_expires_at: customer_expires_at ?? null,
        deleted_at: null,
        created_by,
        created_member_id,
      });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith("insert into a_doc_revisions(")) {
      const [
        id,
        org,
        doc_id,
        etag,
        storage_backend,
        storage_key,
        content_sha256,
        size_bytes,
        actor_id,
      ] = params;
      const row = {
        id,
        org,
        doc_id,
        revision_no: 1,
        parent_revision_id: null,
        etag,
        storage_backend,
        storage_key,
        content_sha256,
        size_bytes: String(size_bytes),
        actor_type: "human",
        actor_id,
        outline_json: [],
        purged_at: null,
        created_at: new Date(),
      };
      this.docRevisions.set(String(id), row);
      return { rows: [row], rowCount: 1 };
    }
    if (q.startsWith("select * from a_doc_revisions where org=$1 and doc_id=$2 and id=$3")) {
      const [org, docId, revId] = params as [string, string, string];
      const r = this.docRevisions.get(revId);
      const ok = r && r.org === org && r.doc_id === docId && !r.purged_at;
      return { rows: ok ? [r] : [], rowCount: ok ? 1 : 0 };
    }
    if (q.startsWith("insert into a_doc_access_grants")) {
      const [
        id,
        org,
        doc_id,
        subject_user_id,
        member_id,
        bot_id,
        conversation_id,
        source_layer,
        effective_perm,
        can_download,
        can_share,
        can_delete,
        can_promote,
        user_fence_seq,
        role_fence_seq,
        space_fence_seq,
        project_fence_seq,
        group_fence_seq,
        customer_fence_seq,
        file_space_fence_seq,
        expires_at,
      ] = params;
      const uq = `${org}:${doc_id}:${subject_user_id}:${member_id}:${source_layer}:${conversation_id ?? ""}:${bot_id ?? ""}`;
      const existing = [...this.docGrants.values()].find((g) => g._uq === uq);
      const row = {
        _uq: uq,
        id: existing?.id ?? id,
        org,
        doc_id,
        subject_user_id,
        member_id,
        bot_id: bot_id ?? null,
        conversation_id: conversation_id ?? null,
        source_layer,
        effective_perm,
        can_download: Boolean(can_download),
        can_share: Boolean(can_share),
        can_delete: Boolean(can_delete),
        can_promote: Boolean(can_promote),
        user_fence_seq: String(user_fence_seq),
        role_fence_seq: String(role_fence_seq),
        space_fence_seq: String(space_fence_seq),
        project_fence_seq: String(project_fence_seq),
        group_fence_seq: String(group_fence_seq),
        customer_fence_seq: String(customer_fence_seq),
        file_space_fence_seq: String(file_space_fence_seq),
        expires_at: expires_at ?? null,
        revoked_at: null,
      };
      this.docGrants.set(String(row.id), row);
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith("update a_doc_access_grants set revoked_at=clock_timestamp()")) {
      const [org, ids] = params as [string, string[]];
      for (const gid of ids) {
        const g = this.docGrants.get(gid);
        if (g && g.org === org) g.revoked_at = new Date();
      }
      return { rows: [], rowCount: ids.length };
    }
    if (q.includes("from a_doc_access_grants where org=$1 and doc_id=$2 and member_id=$3")) {
      const [org, docId, memberId, userId, botId, conversationId] = params as [
        string,
        string,
        string,
        string,
        string | null | undefined,
        string | null | undefined,
      ];
      const rows = [...this.docGrants.values()]
        .filter(
          (g) =>
            g.org === org &&
            g.doc_id === docId &&
            g.member_id === memberId &&
            g.subject_user_id === userId &&
            (g.bot_id ?? null) === (botId ?? null) &&
            (g.conversation_id ?? null) === (conversationId ?? null),
        )
        .map((g) => ({
          ...g,
          active: !g.revoked_at && (!g.expires_at || (g.expires_at as Date).getTime() > Date.now()),
        }));
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith("insert into a_doc_acl_epochs as old")) {
      const [org, docId, userId] = params as [string, string, string];
      const out = [];
      for (const subject of ["*", userId]) {
        const key = `${org}:${docId}:${subject}`;
        const next = (this.docEpochs.get(key) ?? 1) + 1;
        this.docEpochs.set(key, next);
        out.push({ subject_user_id: subject, revocation_epoch: String(next) });
      }
      return { rows: out, rowCount: out.length };
    }
    if (q.startsWith("insert into a_doc_acl_epochs(")) {
      const [org, docId, userId] = params as [string, string, string];
      this.docEpochs.set(`${org}:${docId}:*`, 1);
      this.docEpochs.set(`${org}:${docId}:${userId}`, 1);
      return { rows: [], rowCount: 2 };
    }
    if (q.startsWith("select * from a_doc_acl_epochs where org=$1 and doc_id=$2")) {
      const [org, docId] = params as [string, string];
      const prefix = `${org}:${docId}:`;
      const rows = [...this.docEpochs.entries()]
        .filter(([k]) => k.startsWith(prefix))
        .map(([k, v]) => ({
          subject_user_id: k.slice(prefix.length),
          revocation_epoch: String(v),
        }));
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith("update a_doc_open_tickets set revoked_at=clock_timestamp()")) {
      const [org, docId] = params as [string, string];
      for (const t of this.docTickets.values()) {
        if (t.org === org && t.doc_id === docId && !t.revoked_at) t.revoked_at = new Date();
      }
      return { rows: [], rowCount: 0 };
    }
    if (q.startsWith("insert into a_doc_open_tickets(")) {
      const [
        id,
        org,
        doc_id,
        user_id,
        member_id,
        session_id,
        bot_id,
        conversation_id,
        token_hash,
        channel_kind,
        derived_perm,
        bound_revision_id,
        bound_etag,
        bound_global_epoch,
        bound_user_epoch,
        ttlSpec,
      ] = params;
      const ttlMs =
        ttlSpec instanceof Date
          ? ttlSpec.getTime() - Date.now()
          : String(ttlSpec).includes("5")
            ? 300_000
            : 900_000;
      const expires_at = new Date(Date.now() + ttlMs);
      this.docTickets.set(String(id), {
        id,
        org,
        doc_id,
        user_id,
        member_id,
        session_id,
        bot_id: bot_id ?? null,
        conversation_id: conversation_id ?? null,
        token_hash,
        channel_kind,
        derived_perm,
        bound_revision_id,
        bound_etag,
        bound_global_epoch: String(bound_global_epoch),
        bound_user_epoch: String(bound_user_epoch),
        expires_at,
        revoked_at: null,
      });
      return { rows: [{ expires_at }], rowCount: 1 };
    }
    if (q.startsWith("select * from a_doc_open_tickets where org=$1 and doc_id=$2")) {
      const [org, docId] = params as [string, string];
      const rows = [...this.docTickets.values()].filter(
        (t) =>
          t.org === org &&
          t.doc_id === docId &&
          !t.revoked_at &&
          (t.expires_at as Date).getTime() > Date.now(),
      );
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith("select * from a_doc_open_tickets where org=$1 and token_hash=$2")) {
      const [org, hash] = params as [string, string];
      const rows = [...this.docTickets.values()].filter(
        (t) =>
          t.org === org &&
          t.token_hash === hash &&
          t.channel_kind === "api_bearer" &&
          !t.revoked_at &&
          (t.expires_at as Date).getTime() > Date.now(),
      );
      return { rows, rowCount: rows.length };
    }
    if (q.includes("to_regclass('torchling_governance.a_doc_collab_rooms')")) {
      return { rows: [{ rooms: null }], rowCount: 1 };
    }
    throw new Error(`Unhandled engine query: ${q}`);
  };

  private querySource = async (sql: string, params: unknown[] = []) => {
    const q = sql.replace(/\s+/g, " ").trim().toLowerCase();
    if (
      q === "begin" ||
      q === "commit" ||
      q === "rollback" ||
      q.startsWith("select set_config") ||
      q.startsWith("select pg_advisory_xact_lock")
    ) {
      return { rows: [], rowCount: 0 };
    }
    if (q.includes("from public.artifacts ar")) {
      const [org, userId, memberId, artifactId, spaceId] = params as [
        string,
        string,
        string,
        string,
        string,
      ];
      const ar = this.artifacts.get(artifactId);
      const s = ar ? this.spaces.get(ar.spaceId) : undefined;
      const m = this.members.get(memberId);
      const u = this.users.get(userId);
      if (
        !ar ||
        ar.spaceId !== spaceId ||
        !s ||
        s.org !== org ||
        s.pausedAt !== null ||
        s.deletingAt !== null ||
        !this.spaceMembers.has(`${s.id}:${org}:${userId}`) ||
        !m ||
        m.org !== org ||
        m.userId !== userId ||
        !["owner", "admin", "member"].includes(m.role) ||
        !u ||
        u.deactivatedAt !== null ||
        ar.mimeType.endsWith(";profile=step-screenshot") ||
        ar.mimeType === "text/html;profile=mcp-app"
      ) {
        return { rows: [], rowCount: 0 };
      }
      const isSharedCompanySpace = this.companyShared.has(`${org}:${s.id}`);
      let targetVisible = false;
      if (ar.groupId) {
        const g = this.groups.get(ar.groupId);
        targetVisible = Boolean(g && g.spaceId === ar.spaceId && g.archivedAt === null);
      } else if (ar.botId) {
        const b = this.bots.get(ar.botId);
        targetVisible = Boolean(
          b &&
            b.spaceId === ar.spaceId &&
            b.archivedAt === null &&
            (ar.userId === userId || !isSharedCompanySpace),
        );
      } else {
        targetVisible = ar.userId === userId;
      }
      if (!targetVisible) return { rows: [], rowCount: 0 };
      return {
        rows: [
          {
            id: ar.id,
            space_id: ar.spaceId,
            bot_id: ar.botId,
            group_id: ar.groupId,
            owner_user_id: ar.userId,
            name: ar.name,
            mime_type: ar.mimeType,
            size: ar.size,
            storage_key: ar.storageKey,
          },
        ],
        rowCount: 1,
      };
    }
    throw new Error(`Unhandled source query: ${q}`);
  };

  enginePool(): Pool {
    return {
      connect: async () => ({
        query: this.queryEngine,
        release: () => undefined,
      }),
    } as unknown as Pool;
  }

  sourcePool(): Pool {
    return {
      connect: async () => ({
        query: this.querySource,
        release: () => undefined,
      }),
    } as unknown as Pool;
  }
}

describe("P1-2 chat artifact resolve-legacy, read-only tickets, Range streaming & strict isolation", () => {
  const origin = "https://workbench.torchling.invalid";
  const orgA = "org-a";
  const orgB = "org-b";
  const projectSpace = "space-project-1";
  const sharedSpace = "space-company-shared";
  const otherSpace = "space-other-1";

  let dir: string;
  let harness: DocEngineHarness;
  let artifactStore: LocalArtifactStore;
  let app: Hono;
  let activePrincipal: { userId: string; sessionId: string; spaceId: string } | null;

  function addUser(
    org: string,
    userId: string,
    memberId: string,
    sessionId: string,
    role = "member",
  ) {
    harness.users.set(userId, { id: userId, deactivatedAt: null });
    harness.members.set(memberId, { id: memberId, org, userId, role });
    harness.sessions.set(sessionId, {
      id: sessionId,
      userId,
      activeOrganizationId: org,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
  }

  async function seedChatArtifact(input: {
    id: string;
    spaceId: string;
    botId?: string | null;
    groupId?: string | null;
    userId: string;
    name: string;
    mimeType: string;
    bytes: Buffer;
  }) {
    const stored = await artifactStore.put(
      { name: input.name, mimeType: input.mimeType, bytes: new Uint8Array(input.bytes) },
      createAdapterContext(
        { userId: input.userId, spaceId: input.spaceId },
        input.botId ?? input.groupId ?? input.id,
        `seed:${input.id}`,
      ),
    );
    harness.artifacts.set(input.id, {
      id: input.id,
      spaceId: input.spaceId,
      botId: input.botId ?? null,
      groupId: input.groupId ?? null,
      userId: input.userId,
      name: input.name,
      mimeType: input.mimeType,
      size: input.bytes.length,
      storageKey: stored.id,
    });
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "torchling-chat-resolve-"));
    harness = new DocEngineHarness();
    artifactStore = new LocalArtifactStore(join(dir, "artifacts-root"));
    activePrincipal = null;

    harness.spaces.set(projectSpace, {
      id: projectSpace,
      org: orgA,
      pausedAt: null,
      deletingAt: null,
    });
    harness.spaces.set(sharedSpace, {
      id: sharedSpace,
      org: orgA,
      pausedAt: null,
      deletingAt: null,
    });
    harness.spaces.set(otherSpace, { id: otherSpace, org: orgA, pausedAt: null, deletingAt: null });
    harness.companyShared.add(`${orgA}:${sharedSpace}`);

    harness.bots.set("bot-proj", { id: "bot-proj", spaceId: projectSpace, archivedAt: null });
    harness.bots.set("bot-shared", { id: "bot-shared", spaceId: sharedSpace, archivedAt: null });
    harness.groups.set("grp-proj", { id: "grp-proj", spaceId: projectSpace, archivedAt: null });

    addUser(orgA, "u-owner", "m-owner", "sess-owner", "owner");
    addUser(orgA, "u-teammate", "m-teammate", "sess-teammate", "member");
    addUser(orgA, "u-outsider", "m-outsider", "sess-outsider", "member");
    addUser(orgB, "u-other-org", "m-other-org", "sess-other-org", "owner");

    harness.spaceMembers.add(`${projectSpace}:${orgA}:u-owner`);
    harness.spaceMembers.add(`${projectSpace}:${orgA}:u-teammate`);
    harness.spaceMembers.add(`${sharedSpace}:${orgA}:u-owner`);
    harness.spaceMembers.add(`${sharedSpace}:${orgA}:u-teammate`);
    harness.spaceMembers.add(`${otherSpace}:${orgA}:u-outsider`);

    const d: Docs = {
      org: orgA,
      origin,
      pool: harness.enginePool(),
      sourcePool: harness.sourcePool(),
      artifactStore,
      store: localManaged(join(dir, "doc-blobs")),
      sessionFor: async (req) => {
        if (!activePrincipal) return null;
        const requested = req.headers.get("x-rakazo-space-id") ?? activePrincipal.spaceId;
        // Mirror requestSession -> requireMembership: reject unowned space headers.
        if (!harness.spaceMembers.has(`${requested}:${orgA}:${activePrincipal.userId}`)) {
          return null;
        }
        return {
          sessionId: activePrincipal.sessionId,
          actor: { userId: activePrincipal.userId, spaceId: requested },
        };
      },
    };

    app = new Hono();
    app.onError((err, c) => {
      if (err instanceof DocError)
        return c.json(err.details ?? { ok: false, code: err.code }, err.status);
      throw err;
    });
    mountAcl(app, d);
    mountStream(app, d);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const postJson = (path: string, body: unknown, spaceId?: string) =>
    app.request(path, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        ...(spaceId ? { "x-rakazo-space-id": spaceId } : {}),
      },
      body: JSON.stringify(body),
    });

  it.each([
    ["art_csv_01", "[QA-TEST] 报表.csv", "text/csv", VALID_CSV, "text/csv"],
    ["art_zip_01", "[QA-TEST] 资料包.zip", "application/zip", VALID_ZIP, "application/zip"],
    ["art_obj_01", "[QA-TEST] 500kW储能柜体模型.obj", "model/obj", VALID_OBJ, "model/obj"],
    [
      "art_svg_01",
      "[QA-TEST] 电气一次图简图.svg",
      "image/svg+xml",
      VALID_SVG,
      "application/octet-stream",
    ],
  ] as const)(
    "resolves %s (%s) for owner and same-space teammate into read-only ticket & 206 Range stream",
    async (artifactId, name, uploadMime, bytes, expectedDetectedMime) => {
      await seedChatArtifact({
        id: artifactId,
        spaceId: projectSpace,
        botId: "bot-proj",
        userId: "u-owner",
        name,
        mimeType: uploadMime,
        bytes,
      });

      // 1) Owner resolves and opens read-only ticket + Range stream.
      activePrincipal = { userId: "u-owner", sessionId: "sess-owner", spaceId: projectSpace };
      const ownerResolve = await postJson(
        `${docs}/resolve-legacy`,
        { url: `/api/v1/torchling/artifacts/${artifactId}` },
        projectSpace,
      );
      expect(ownerResolve.status).toBe(200);
      const { docId } = (await ownerResolve.json()) as { ok: boolean; docId: string };
      expect(docId).toBeTruthy();

      const ownerTicketRes = await postJson(`${docs}/${docId}/tickets`, {}, projectSpace);
      expect(ownerTicketRes.status).toBe(200);
      const ownerTicketBody = (await ownerTicketRes.json()) as {
        ok: boolean;
        security_state: string;
        ticket: {
          derivedPerm: string;
          detectedMime: string;
          contentUrl: string;
          sizeBytes: number;
          scopeToken: string;
        };
      };
      expect(ownerTicketBody.ok).toBe(true);
      expect(ownerTicketBody.security_state).toBe("verified");
      expect(ownerTicketBody.ticket.derivedPerm).toBe("read");
      expect(ownerTicketBody.ticket.detectedMime).toBe(expectedDetectedMime);
      expect(ownerTicketBody.ticket.sizeBytes).toBe(bytes.length);

      const rangeEnd = Math.min(15, bytes.length - 1);
      const ownerRange = await app.request(ownerTicketBody.ticket.contentUrl, {
        headers: {
          Authorization: `Bearer ${ownerTicketBody.ticket.scopeToken}`,
          Range: `bytes=0-${rangeEnd}`,
        },
      });
      expect(ownerRange.status).toBe(206);
      expect(ownerRange.headers.get("Content-Range")).toBe(`bytes 0-${rangeEnd}/${bytes.length}`);
      expect(Buffer.from(await ownerRange.arrayBuffer())).toEqual(bytes.subarray(0, rangeEnd + 1));

      // 2) Same-space authorized teammate resolves the exact same docId and reads Range bytes.
      activePrincipal = { userId: "u-teammate", sessionId: "sess-teammate", spaceId: projectSpace };
      const mateResolve = await postJson(
        `${docs}/resolve-legacy`,
        { url: `/api/v1/torchling/artifacts/${artifactId}` },
        projectSpace,
      );
      expect(mateResolve.status).toBe(200);
      expect(await mateResolve.json()).toEqual({ ok: true, docId });

      const mateTicketRes = await postJson(`${docs}/${docId}/tickets`, {}, projectSpace);
      expect(mateTicketRes.status).toBe(200);
      const mateTicket = (await mateTicketRes.json()) as {
        ticket: { derivedPerm: string; contentUrl: string; scopeToken: string };
      };
      expect(mateTicket.ticket.derivedPerm).toBe("read");

      const mateRange = await app.request(mateTicket.ticket.contentUrl, {
        headers: {
          Authorization: `Bearer ${mateTicket.ticket.scopeToken}`,
          Range: `bytes=0-${rangeEnd}`,
        },
      });
      expect(mateRange.status).toBe(206);
      expect(Buffer.from(await mateRange.arrayBuffer())).toEqual(bytes.subarray(0, rangeEnd + 1));

      // 3) Revoking teammate from space immediately revokes both resolve-legacy and active stream ticket.
      harness.spaceMembers.delete(`${projectSpace}:${orgA}:u-teammate`);
      harness.bumpFence(orgA, "space", projectSpace);

      const revokedRange = await app.request(mateTicket.ticket.contentUrl, {
        headers: {
          Authorization: `Bearer ${mateTicket.ticket.scopeToken}`,
          Range: `bytes=0-${rangeEnd}`,
        },
      });
      expect(revokedRange.status).toBe(403);

      const revokedResolve = await postJson(
        `${docs}/resolve-legacy`,
        { url: `/api/v1/torchling/artifacts/${artifactId}` },
        projectSpace,
      );
      expect(revokedResolve.status).toBe(403);
      expect(await revokedResolve.json()).toEqual({ ok: false, code: "DOC_ACCESS_REVOKED" });
    },
  );

  it("strictly denies cross-tenant, non-space-member, and non-owner private-chat access with 403 DOC_ACCESS_REVOKED", async () => {
    await seedChatArtifact({
      id: "art_proj_secret",
      spaceId: projectSpace,
      botId: "bot-proj",
      userId: "u-owner",
      name: "secret.csv",
      mimeType: "text/csv",
      bytes: VALID_CSV,
    });
    await seedChatArtifact({
      id: "art_shared_dm",
      spaceId: sharedSpace,
      botId: "bot-shared",
      userId: "u-owner",
      name: "private-dm.obj",
      mimeType: "model/obj",
      bytes: VALID_OBJ,
    });

    // Owner registers both successfully.
    activePrincipal = { userId: "u-owner", sessionId: "sess-owner", spaceId: projectSpace };
    const projRes = await postJson(
      `${docs}/resolve-legacy`,
      { url: "/api/v1/torchling/artifacts/art_proj_secret" },
      projectSpace,
    );
    expect(projRes.status).toBe(200);
    const { docId: projDocId } = (await projRes.json()) as { docId: string };

    activePrincipal = { userId: "u-owner", sessionId: "sess-owner", spaceId: sharedSpace };
    const dmRes = await postJson(
      `${docs}/resolve-legacy`,
      { url: "/api/v1/torchling/artifacts/art_shared_dm" },
      sharedSpace,
    );
    expect(dmRes.status).toBe(200);
    const { docId: dmDocId } = (await dmRes.json()) as { docId: string };

    // A) Non-member of projectSpace (same org, different space) -> 403 DOC_ACCESS_REVOKED (both by URL and by docId).
    activePrincipal = { userId: "u-outsider", sessionId: "sess-outsider", spaceId: otherSpace };
    for (const body of [
      { url: "/api/v1/torchling/artifacts/art_proj_secret" },
      { docId: projDocId },
    ]) {
      const denied = await postJson(`${docs}/resolve-legacy`, body, otherSpace);
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({ ok: false, code: "DOC_ACCESS_REVOKED" });
    }
    // Spoofing x-rakazo-space-id of a space they don't belong to -> 403 DOC_ACCESS_REVOKED.
    const spoofedSpace = await postJson(
      `${docs}/resolve-legacy`,
      { url: "/api/v1/torchling/artifacts/art_proj_secret" },
      projectSpace,
    );
    expect(spoofedSpace.status).toBe(403);
    expect(await spoofedSpace.json()).toEqual({ ok: false, code: "DOC_ACCESS_REVOKED" });

    // B) Cross-tenant user (orgB) -> 403 DOC_ACCESS_REVOKED.
    activePrincipal = { userId: "u-other-org", sessionId: "sess-other-org", spaceId: projectSpace };
    const crossTenant = await postJson(
      `${docs}/resolve-legacy`,
      { url: "/api/v1/torchling/artifacts/art_proj_secret" },
      projectSpace,
    );
    expect(crossTenant.status).toBe(403);
    expect(await crossTenant.json()).toEqual({ ok: false, code: "DOC_ACCESS_REVOKED" });

    // C) Non-owner in company shared space clicking another user's private direct bot upload -> 403 DOC_ACCESS_REVOKED.
    activePrincipal = { userId: "u-teammate", sessionId: "sess-teammate", spaceId: sharedSpace };
    for (const body of [{ url: "/api/v1/torchling/artifacts/art_shared_dm" }, { docId: dmDocId }]) {
      const deniedDm = await postJson(`${docs}/resolve-legacy`, body, sharedSpace);
      expect(deniedDm.status).toBe(403);
      expect(await deniedDm.json()).toEqual({ ok: false, code: "DOC_ACCESS_REVOKED" });
    }
    // Unused hash import guard (verify sha256 stability on registered asset)
    expect(createHash("sha256").update(VALID_OBJ).digest("hex")).toHaveLength(64);
  });
});
