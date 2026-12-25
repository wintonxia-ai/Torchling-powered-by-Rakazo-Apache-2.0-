import { readFileSync } from "node:fs";
import type { Actor, TorchSkillPackage } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";

vi.mock("@rakazo/db", async (original) => ({
  ...(await original<typeof import("@rakazo/db")>()),
  companyWorkspaceOrg: () => "org-1",
  companyPolicyOrg: async () => "org-1",
}));

import {
  filterVisibleSkillCenterItems,
  isRestrictedRoleOnlyPackage,
  mountSkillCenter,
} from "./skill-center.js";

const comfyCatalog = JSON.parse(
  readFileSync(
    new URL("../../../../../yansheng/skills/catalog.comfy.v1.json", import.meta.url),
    "utf8",
  ),
) as { packages: TorchSkillPackage[] };

const sk701 = comfyCatalog.packages.find((p) => p.id === "SK-701")!;
const sk702 = comfyCatalog.packages.find((p) => p.id === "SK-702")!;

const origin = "https://torchling.local";

function buildSkillCenterApp(options: {
  canReview: boolean;
  privateSpace?: boolean;
  authorizedSkills?: string[];
}) {
  const authorized = new Set(options.authorizedSkills ?? []);

  const tx = {
    $executeRaw: async () => 1,
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join("?");
      if (
        sql.includes("torchling_governance.company_workspaces") ||
        sql.includes("company_policy")
      ) {
        return [{ org: "org-1" }];
      }
      if (sql.includes('AS "canReview"')) {
        return [
          {
            name: options.canReview ? "Admin" : "Employee",
            canReview: options.canReview,
            privateSpace: options.privateSpace ?? true,
          },
        ];
      }
      if (
        sql.includes("FROM torchling_governance.skill_center_versions v") &&
        sql.includes('AS "restrictedRoleOnly"')
      ) {
        return [
          {
            id: "SK-001",
            version: "1.0.0",
            digest: "a".repeat(64),
            name: "需求理解与澄清",
            description: "通用技能",
            category: "common",
            slug: "requirement-clarification",
            mode: "model_select",
            state: "approved",
            active: true,
            installed: false,
            blocked: false,
            restrictedRoleOnly: false,
          },
          {
            id: sk701.id,
            version: sk701.version,
            digest: sk701.digest,
            name: sk701.name,
            description: sk701.description,
            category: sk701.category,
            slug: sk701.slug,
            mode: "model_select",
            state: "approved",
            active: true,
            installed: false,
            blocked: false,
            restrictedRoleOnly: true,
          },
          {
            id: sk702.id,
            version: sk702.version,
            digest: sk702.digest,
            name: sk702.name,
            description: sk702.description,
            category: sk702.category,
            slug: sk702.slug,
            mode: "model_select",
            state: "approved",
            active: true,
            installed: false,
            blocked: false,
            restrictedRoleOnly: true,
          },
        ];
      }
      if (sql.includes("torchling_governance.bot_skill_rows")) {
        return [...authorized].map((skill) => ({ skill }));
      }
      if (sql.includes("SELECT v.package AS item")) {
        const skillId = values.find((v) => v === "SK-701" || v === "SK-702");
        const pkg = skillId === "SK-702" ? sk702 : skillId === "SK-701" ? sk701 : undefined;
        return pkg ? [{ item: pkg, activeVersion: pkg.version, installed: false }] : [];
      }
      if (sql.includes("FROM torchling_governance.skill_center_events")) {
        return [
          {
            seq: 1,
            actor: "Admin",
            actorId: "admin-1",
            action: "approved",
            caseId: null,
            result: null,
            note: "ok",
            createdAt: new Date().toISOString(),
            snapshot: null,
            runId: null,
            outputHash: null,
            verifiedOutput: false,
          },
        ];
      }
      return [];
    },
  };

  const prisma = {
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx),
  } as unknown as PrismaClient;

  const actor: Actor = {
    userId: options.canReview ? "admin-1" : "user-1",
    spaceId: "space-1",
    email: options.canReview ? "admin@example.com" : "employee@example.com",
    isDeploymentOwner: false,
  };

  const app = new Hono();
  mountSkillCenter(app, prisma, origin, async () => ({ actor }));
  return { app };
}

describe("Layer 1: Skill Center restricted_role_only visibility & self-install ACL", () => {
  it("identifies restricted_role_only packages and filters summary lists", () => {
    expect(isRestrictedRoleOnlyPackage(sk701)).toBe(true);
    expect(isRestrictedRoleOnlyPackage(sk702)).toBe(true);

    const visibleForOrdinary = filterVisibleSkillCenterItems(
      [
        {
          id: "SK-001",
          version: "1.0.0",
          digest: "0".repeat(64),
          name: "通用技能",
          description: "",
          category: "common",
          slug: "common",
          mode: "model_select",
          state: "approved",
          active: true,
          installed: false,
          blocked: false,
          restrictedRoleOnly: false,
        },
        {
          id: "SK-701",
          version: "1.0.0",
          digest: sk701.digest,
          name: sk701.name,
          description: sk701.description,
          category: sk701.category,
          slug: sk701.slug,
          mode: "model_select",
          state: "approved",
          active: true,
          installed: false,
          blocked: false,
          restrictedRoleOnly: true,
        },
      ],
      { canReview: false, authorizedRestrictedSkills: new Set() },
    );
    expect(visibleForOrdinary.map((i) => i.id)).toEqual(["SK-001"]);
  });

  it("hides SK-701/SK-702 from ordinary employee list, returns 404 on detail, and blocks self-install with 403", async () => {
    const built = buildSkillCenterApp({ canReview: false, authorizedSkills: [] });

    const listRes = await built.app.request("/api/v1/torchling/skill-center");
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { items: { id: string }[] };
    expect(listBody.items.map((i) => i.id)).toEqual(["SK-001"]);

    const detailRes = await built.app.request(
      `/api/v1/torchling/skill-center?id=SK-701&version=${sk701.version}`,
    );
    expect(detailRes.status).toBe(404);

    const installRes = await built.app.request("/api/v1/torchling/skill-center", {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        action: "installed",
        id: sk701.id,
        version: sk701.version,
        digest: sk701.digest,
        revision: 1,
      }),
    });
    expect(installRes.status).toBe(403);
  });

  it("shows restricted skills to enterprise admins and authorized role members while still blocking self-install", async () => {
    const adminBuilt = buildSkillCenterApp({ canReview: true });

    const adminListRes = await adminBuilt.app.request("/api/v1/torchling/skill-center");
    expect(adminListRes.status).toBe(200);
    const adminList = (await adminListRes.json()) as { items: { id: string }[] };
    expect(adminList.items.map((i) => i.id)).toEqual(["SK-001", "SK-701", "SK-702"]);

    const adminDetailRes = await adminBuilt.app.request(
      `/api/v1/torchling/skill-center?id=SK-702&version=${sk702.version}`,
    );
    expect(adminDetailRes.status).toBe(200);

    const memberBuilt = buildSkillCenterApp({ canReview: false, authorizedSkills: ["SK-701"] });

    const memberListRes = await memberBuilt.app.request("/api/v1/torchling/skill-center");
    expect(memberListRes.status).toBe(200);
    const memberList = (await memberListRes.json()) as { items: { id: string }[] };
    expect(memberList.items.map((i) => i.id)).toEqual(["SK-001", "SK-701"]);

    // SK-702 not authorized for this member -> 404
    const sk702Detail = await memberBuilt.app.request(
      `/api/v1/torchling/skill-center?id=SK-702&version=${sk702.version}`,
    );
    expect(sk702Detail.status).toBe(404);

    // Even authorized member cannot self-install SK-701 to private workbench -> 403
    const selfInstall = await memberBuilt.app.request("/api/v1/torchling/skill-center", {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        action: "installed",
        id: sk701.id,
        version: sk701.version,
        digest: sk701.digest,
        revision: 1,
      }),
    });
    expect(selfInstall.status).toBe(403);
  });
});
