import type { ReferenceRequest } from "@rakazo/contracts";
import { referenceKind, referenceRequest } from "@rakazo/contracts";
import type { DocActor } from "@rakazo/db/doc-engine";
import { expect, it, vi } from "vitest";
import { targetAuthority } from "./references-and-promotion.js";
import type { P2Docs } from "./resumable-uploads.js";

const actor: DocActor = {
  actorType: "human",
  org: "org",
  sessionId: "session",
  memberId: "member",
  userId: "user",
};
const id = "cdb0ef8a-741e-42a4-86ec-ccc8d2d67413";
function target(targetKind: ReferenceRequest["targetKind"]): ReferenceRequest {
  return {
    targetKind,
    targetId:
      targetKind === "private_bookmark"
        ? actor.memberId
        : targetKind === "enterprise_standard_version"
          ? "3"
          : id,
    targetSpaceId: targetKind === "private_bookmark" ? null : "space",
    pinnedRevisionId: id,
    relationKind:
      (
        {
          private_bookmark: "bookmark",
          file_space_folder: "folder_entry",
          work_order_input: "input",
          work_delivery_t32: "delivery",
          goal_evidence: "evidence",
          milestone: "evidence",
        } as Partial<Record<ReferenceRequest["targetKind"], ReferenceRequest["relationKind"]>>
      )[targetKind] ?? "citation",
    businessVersion: 3,
    batchNo: 1,
  };
}

function fixture(options: { admin?: boolean; allowed?: boolean; missing?: boolean } = {}) {
  const release = vi.fn();
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (!params || sql.includes("set_config")) return { rows: [] };
    if (sql.includes("join public.space_members")) {
      expect(sql).toContain('u."deactivatedAt" is null');
      expect(sql).toContain('s."pausedAt" is null');
      expect(sql).toContain('s."deletingAt" is null');
      expect(sql).toContain("m.id=$3");
      return {
        rows:
          params.join("/") === "org/space/member/user"
            ? [{ admin: options.admin ?? true, owner: true }]
            : [],
      };
    }
    if (sql.includes("catalog_existing")) {
      expect(params).toEqual(["org", "session"]);
      return {
        rows: [
          {
            data: {
              spaces: [
                { id, native: "space", kind: "project", permission: "manage", used: 0, quota: 10 },
              ],
            },
          },
        ],
      };
    }
    if (sql.includes("work_orders")) {
      expect(params.slice(0, 4)).toEqual(["org", "space", "user", id]);
      expect(sql).toContain("gr.revoked_at IS NULL");
    } else {
      expect(params.slice(0, 4)).toEqual([
        "org",
        "space",
        sql.includes("enterprise_standard_versions") ? "3" : id,
        "user",
      ]);
    }
    expect(sql).toMatch(/\$1/);
    expect(sql).toMatch(/\$2/);
    expect(sql).toMatch(/\$3/);
    expect(sql).toMatch(/\$4/);
    return { rows: options.missing ? [] : [{ allowed: options.allowed ?? true }] };
  });
  const connect = vi.fn(async () => ({ query, release }));
  const access = targetAuthority({ org: "org", sourcePool: { connect } } as unknown as P2Docs);
  return { access, query, release, connect };
}

const permissions = {
  private_bookmark: ["manage", ""],
  file_space_folder: ["manage", "catalog_existing"],
  work_order_input: ["collaborate", "creator_id=$3"],
  work_delivery_t32: ["deliver", "t.criteria_version=$5 and t.batch_no=$6"],
  goal_evidence: ["edit", "owner_id=$4"],
  milestone: ["edit", "g.id=ms.goal_id"],
  workflow: ["write", "$2=any(w.involved_space_ids)"],
  skill: ["write", "a_skill_lifecycle"],
  enterprise_standard_version: ["approved", "d.decision='confirmed'"],
  ai_org_charter: ["approved", "d.decision='confirmed'"],
  knowledge_source: ["write", "w.applicant=$4"],
  local_engineering: ["write", "device_current_binding"],
} satisfies Record<ReferenceRequest["targetKind"], [string, string]>;

it.each(referenceKind.options)(
  "checks %s in the actor's tenant and rejects another space",
  async (kind) => {
    const { access, query, release, connect } = fixture();
    const v = referenceRequest.parse(target(kind));
    const [permission, clause] = permissions[kind];
    expect(await access({ ...actor, org: "elsewhere" }, v)).toBeNull();
    expect(connect).not.toHaveBeenCalled();
    expect(await access(actor, v)).toBe(permission);
    if (clause) {
      expect(query.mock.calls.some(([sql]) => sql.includes(clause))).toBe(true);
      expect(release).toHaveBeenCalledOnce();
    }
    expect(await access(actor, { ...v, targetSpaceId: "other" })).toBeNull();
    expect(await access({ ...actor, memberId: "rejoined" }, v)).toBeNull();
    expect(await access({ ...actor, botId: "bot" }, v)).toBeNull();
  },
);

it.each(
  referenceKind.options.filter(
    (kind) => kind !== "private_bookmark" && kind !== "file_space_folder",
  ),
)("never grants %s on membership alone", async (kind) => {
  expect(await fixture({ missing: true }).access(actor, target(kind))).toBeNull();
});

it("does not equate read access or an unrecognized target with permission to bind", async () => {
  const { access } = fixture({ allowed: false, admin: false });
  for (const kind of ["workflow", "milestone", "local_engineering", "skill"] as const)
    expect(await access(actor, target(kind))).toBe("read");
  expect(await access(actor, target("enterprise_standard_version"))).toBeNull();
  expect(await access(actor, target("unexpected" as ReferenceRequest["targetKind"]))).toBeNull();
});
