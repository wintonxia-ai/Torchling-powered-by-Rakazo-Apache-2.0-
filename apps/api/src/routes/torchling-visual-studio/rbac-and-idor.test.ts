import { visualPreviewPath } from "@rakazo/contracts/visual-studio";
import type { Pool, PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockVisualStudioUpstream } from "./mock-upstream.js";
import { permissionsFor } from "./rbac.js";
import { mountVisualStudio } from "./routes.js";

const sid = "session_001",
  id = "draft_001";
const prefix = "/api/v1/torchling/visual-studio",
  base = `${prefix}/sessions/${sid}`;
const origin = "https://test.invalid";
const post = (body: object) => ({
  method: "POST",
  headers: { origin, "content-type": "application/json" },
  body: JSON.stringify(body),
});
function fixture({
  userId = "reader",
  spaceId = "space",
  group = "group",
  left = false,
  broken = false,
} = {}) {
  const app = new Hono();
  const upstream = new MockVisualStudioUpstream();
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    let rows: object[] = [];
    if (
      sql.includes("FROM torchling_governance.visual_studio_sessions") &&
      params[1] === "space" &&
      params[2] === sid
    )
      rows = [
        {
          sessionId: sid,
          scopeType: "managed_group",
          groupId: "group",
          creatorUserId: "creator",
          boundBotId: "bot",
          cardMessageId: "message",
          currentRoundNo: 1,
          stateVersion: 3,
          status: "draft",
          approverUserIds: ["reviewer"],
          busy: false,
          latestDraftMeta: {
            versions: [
              {
                roundNo: 1,
                draftId: id,
                previewUrl: visualPreviewPath(sid, id),
                updatedAt: "2026-01-01T00:00:00Z",
                updatedBy: "Alice",
              },
            ],
            elementTags: [],
          },
        },
      ];
    if (sql.includes("FROM public.member m")) {
      if (broken) throw new Error("unavailable ACL");
      rows = [{ name: "Reader", manager: false }];
    }
    if (sql.includes("FROM public.threads t")) rows = [{ ok: true }];
    if (sql.includes("group_people("))
      rows = [{ id: userId, member_key: "active", name: "Reader" }];
    if (sql.includes("WITH locked AS") && params[2] === group)
      rows = [{ group_id: group, thread_id: "thread", management_frozen: false }];
    if (
      sql.includes("CASE WHEN role='admin'") &&
      !left &&
      sql.includes("left_at IS NULL AND revoked_at IS NULL") &&
      sql.includes("project_group_period_valid")
    )
      rows = [{ role: "member", kind: "human", subject_id: userId }];
    if (sql.includes("INSERT INTO torchling_governance.a_event"))
      rows = [{ event_id: "event", seq: "1" }];
    return { rows, rowCount: rows.length };
  });
  const connect = vi.fn(async () => ({ query, release: () => {} }));
  const pool = { connect } as unknown as Pool;
  const requestSession = vi.fn(async () =>
    userId ? { actor: { spaceId, userId }, sessionId: "login" } : null,
  );
  mountVisualStudio(app, {
    pool,
    upstream,
    requestSession,
    prisma: {} as PrismaClient,
    origin,
    events: { notify: vi.fn() },
    jobs: { enqueueIn: vi.fn(), cancelIn: vi.fn() },
  });
  return { app, upstream, query, requestSession, connect };
}
beforeEach(() => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("VETO-01/05/06/07", () => {
  it("mounts exactly eight method/path combinations and blocks encoded or traversing IDs", async () => {
    const { app, requestSession } = fixture();
    const registered = new Set(app.routes.map((r) => `${r.method} ${r.path}`));
    expect(registered.size).toBe(8);
    for (const path of [
      "raw",
      "RAW",
      "%72aw",
      "..%2fraw",
      "%252e%252e%252fraw",
      "sketch/raw",
      "sketch/CLEAN",
      "download/final",
      "download/recipe",
    ]) {
      expect((await app.request(`${base}/drafts/${id}/${path}`)).status).toBe(404);
    }
    for (const url of [
      `${prefix}/stt`,
      `${base}/download/final`,
      `${base}/download/recipe`,
      `${base}/drafts/%2e%2e%2fraw/preview`,
      `${base}/references/x/preview`,
      `${base}/references/ref%2Fa/preview`,
      `${base}/drafts/ref_a/preview`,
      `${prefix}/sessions/bad`,
      "/api/v3/test",
      "/api/upload",
      "/api/comfy/free",
      "/api/health",
    ]) {
      expect((await app.request(url)).status).toBe(404);
      expect((await app.request(url, post({}))).status).toBe(404);
    }
    expect(requestSession).not.toHaveBeenCalled();
  });
  it("requires a user, configured enterprise and same-origin requests", async () => {
    expect((await fixture({ userId: "" }).app.request(base)).status).toBe(401);
    const { app } = fixture();
    expect((await app.request(base, { headers: { "x-rakazo-space-id": "other" } })).status).toBe(
      403,
    );
    expect((await app.request(`${base}/iterate`, { method: "POST" })).status).toBe(403);
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "");
    expect((await fixture().app.request(base)).status).toBe(403);
  });
  it("allows active readers to view but refuses approval and iteration before reserving or touching the cache", async () => {
    const { app, query, upstream } = fixture();
    const approve = vi.spyOn(upstream, "approve");
    vi.spyOn(upstream, "references").mockResolvedValue({ session_id: sid, references: [] });
    expect(await (await app.request(base)).json()).toMatchObject({
      permissions: { canView: true, canIterate: false, canApprove: false },
    });
    expect(
      (await app.request(`${base}/approve`, post({ baseRoundNo: 1, targetRoundNo: 1 }))).status,
    ).toBe(403);
    expect((await app.request(`${base}/iterate`, post({ baseRoundNo: 1 }))).status).toBe(403);
    expect(approve).not.toHaveBeenCalled();
    const sql = query.mock.calls.map(([q]) => q).join("\n");
    expect(sql).not.toMatch(
      /UPDATE torchling_governance\.visual_studio_sessions|INSERT INTO public.messages|governance.files\(/i,
    );
    expect(sql).toContain("INSERT INTO public.audit_events");
  });
  it("preserves the ACL denial when the audit connection fails", async () => {
    const { app, connect, query, upstream } = fixture();
    connect
      .mockResolvedValueOnce({ query, release: () => {} })
      .mockRejectedValueOnce(new Error("audit pool unavailable"));
    const iterate = vi.spyOn(upstream, "iterate");
    const response = await app.request(`${base}/iterate`, post({ baseRoundNo: 1 }));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: "FORBIDDEN" });
    expect(connect).toHaveBeenCalledTimes(2);
    expect(query.mock.calls.some(([sql]) => sql.includes("FROM public.member m"))).toBe(true);
    expect(iterate).not.toHaveBeenCalled();
  });
  it.each([{ left: true }, { group: "elsewhere" }, { spaceId: "foreign" }])(
    "hides sessions and draft bytes from %j",
    async (options) => {
      const { app, upstream } = fixture(options);
      const peek = vi.spyOn(upstream, "preview");
      expect((await app.request(base)).status).toBe(404);
      expect((await app.request(visualPreviewPath(sid, id))).status).toBe(404);
      expect(peek).not.toHaveBeenCalled();
    },
  );
  it("rechecks group access and the session allowlist before proxying each short reference", async () => {
    const { app, upstream } = fixture();
    const sample = await upstream.create({});
    const first = await upstream.iterate(sample, { baseRoundNo: 0 }, "fixture");
    const image = await upstream.preview(sample, first.draft_id, "preview");
    const ids = ["ref_a", "ref_b", "ref_c", "ref_d"];
    const refs = ids.map((ref_id) => ({ ref_id, title: ref_id, elements: [] }));
    vi.spyOn(upstream, "references").mockResolvedValue({ session_id: sid, references: refs });
    const peek = vi.spyOn(upstream, "preview").mockResolvedValue(image);
    const search = await app.request(
      `${prefix}/references/search`,
      post({ sessionId: sid, query: "garden" }),
    );
    expect(search.status).toBe(200);
    expect(await search.json()).toEqual({
      references: ids.map((refId) => ({
        refId,
        title: refId,
        elements: [],
        previewUrl: `${base}/references/${refId}/preview`,
      })),
    });
    for (const ref of ids) {
      const result = await app.request(`${base}/references/${ref}/preview`);
      expect(result.status).toBe(200);
      expect(result.headers.get("cache-control")).toBe("private, no-store");
      expect(peek).toHaveBeenCalledWith(sid, ref, "reference", undefined);
    }
    expect((await app.request(`${base}/references/bad/preview`)).status).toBe(404);
    expect((await app.request(`${prefix}/sessions/other_01/references/ref_a/preview`)).status).toBe(
      404,
    );
    expect(peek).toHaveBeenCalledTimes(4);
    const denied = fixture({ left: true });
    const fetchRefs = vi.spyOn(denied.upstream, "references");
    expect((await denied.app.request(`${base}/references/ref_a/preview`)).status).toBe(404);
    expect(fetchRefs).not.toHaveBeenCalled();
  });
  it("binds draft, sketch and reference IDs to the selected session", async () => {
    const { app, upstream } = fixture();
    const peek = vi.spyOn(upstream, "preview");
    vi.spyOn(upstream, "references").mockResolvedValue({ session_id: sid, references: [] });
    for (const path of [
      "drafts/draft_099/preview",
      "drafts/draft_099/sketch/clean",
      "references/reference_099/preview",
    ])
      expect((await app.request(`${base}/${path}`)).status).toBe(404);
    expect(peek).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    "fails closed without a skill or when the ACL query fails (broken=%s)",
    async (broken) => {
      const { app, upstream } = fixture({ broken });
      const create = vi.spyOn(upstream, "create");
      for (const request of [
        { scopeType: "bot_thread", threadId: "thread", botId: "bot" },
        { scopeType: "managed_group", groupId: "group" },
      ]) {
        expect((await app.request(`${prefix}/sessions`, post(request))).status).toBe(403);
      }
      expect(create).not.toHaveBeenCalled();
    },
  );
  it("separates inherited skills, frozen admins, managers and explicit approvers", () => {
    const group = { role: "admin" as const, frozen: true, manager: false, approver: false };
    const permissions = (extra: Partial<typeof group>, skilled = false) =>
      permissionsFor({ group: { ...group, ...extra }, owner: false, skilled });
    expect(permissions({})).toMatchObject({ canIterate: false, canApprove: false });
    expect(permissions({}, true)).toMatchObject({
      canCreate: true,
      canIterate: true,
      canApprove: false,
    });
    expect(permissions({ approver: true })).toMatchObject({ canIterate: false, canApprove: true });
    for (const role of [{ manager: true }, { frozen: false }])
      expect(permissions(role)).toMatchObject({ canApprove: true, canIterate: true });
    expect(permissionsFor({ owner: true, skilled: false })).toMatchObject({
      canView: true,
      canIterate: false,
      canApprove: true,
    });
    expect(() => permissionsFor({ owner: false, skilled: true })).toThrow();
  });
});
