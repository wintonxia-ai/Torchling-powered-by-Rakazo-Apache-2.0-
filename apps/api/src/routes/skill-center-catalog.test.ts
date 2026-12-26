import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { TorchSkillPackage } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { mountSkillCenter } from "./skills/skill-center.js";

vi.mock("@rakazo/db", async (original) => ({
  ...(await original<typeof import("@rakazo/db")>()),
  companyWorkspaceOrg: () => "org",
  companyPolicyOrg: async () => "org",
}));

const catalog = JSON.parse(
  readFileSync(new URL("../../../../yansheng/skills/catalog.v1.json", import.meta.url), "utf8"),
) as { guide: string; guideDigest: string; packages: TorchSkillPackage[] };
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const revisions = JSON.parse(
  readFileSync(new URL("../../../../yansheng/skills/catalog.v1.0.1.json", import.meta.url), "utf8"),
) as { packages: TorchSkillPackage[] };

describe("Torchling skill revisions", () => {
  it.each(revisions.packages)("keeps $id traceable to its original cases and draft status", (p) => {
    const original = catalog.packages.find((item) => item.id === p.id)!;
    expect(p.version).toBe("1.0.1");
    expect(p.manifest.metadata.status).toBe("draft");
    expect(p.cases.slice(0, -1)).toEqual(original.cases);
    expect(new Set(p.cases.map((c) => c.id)).size).toBe(original.cases.length + 1);
    expect(
      sha(JSON.stringify(Object.entries(p.files).map(([name, text]) => [name, sha(text)]))),
    ).toBe(p.digest);
    expect(p.manifest).toMatchObject({
      constraints: {
        may_change_role: false,
        may_grant_permission: false,
        may_approve_operation: false,
      },
    });
  });

  it("retains the mandatory policy gate for progress tracking", () => {
    const progress = revisions.packages.find((p) => p.id === "SK-102")!;
    expect(progress.manifest.activation.mode).toBe("mandatory");
    expect(progress.findings).toContainEqual(
      expect.objectContaining({ code: "policy", level: "block" }),
    );
  });
});

describe("first Torchling official skill batch", () => {
  it("keeps the original skills and the OpenHands handoff package in the catalog", () => {
    expect(sha(catalog.guide)).toBe(catalog.guideDigest);
    expect(catalog.packages).toHaveLength(21);
    expect(new Set(catalog.packages.map((p) => p.id)).size).toBe(21);
    expect(catalog.packages.every((p) => p.manifest.metadata.status === "draft")).toBe(true);
    expect(catalog.packages.reduce((n, p) => n + p.cases.length, 0)).toBe(79);
    const engineer = catalog.packages.find((p) => p.id === "SK-305");
    expect(engineer?.cases.map((c) => c.type)).toEqual(["normal", "boundary", "failure"]);
    expect(engineer?.manifest).toMatchObject({ constraints: { may_grant_permission: false } });
  });
  it.each(catalog.packages)("verifies every original file and test ID in $id", (p) => {
    expect(
      sha(JSON.stringify(Object.entries(p.files).map(([path, text]) => [path, sha(text)]))),
    ).toBe(p.digest);
    expect(p.files["SKILL.md"]).toBeTruthy();
    expect(p.files["manifest.yaml"]).toBeTruthy();
    expect(p.files["tests/test-cases.yaml"]).toBeTruthy();
    expect(new Set(p.cases.map((c) => c.id)).size).toBe(p.cases.length);
  });
  it("keeps the six unresolved policy/appointment declarations visible", () => {
    expect(
      catalog.packages.filter((p) => p.findings.some((f) => f.level === "block")).map((p) => p.id),
    ).toEqual(["SK-101", "SK-102", "SK-103", "SK-104", "SK-201", "SK-202"]);
  });
});

describe("archived workflow drafts", () => {
  const origin = "https://example.invalid";
  const path = "/api/v1/torchling/skill-center";
  const restricted = (
    JSON.parse(
      readFileSync(
        new URL("../../../../yansheng/skills/catalog.comfy.v1.json", import.meta.url),
        "utf8",
      ),
    ) as typeof catalog
  ).packages;
  const drafts = [
    "SK-001",
    "SK-002",
    "SK-003",
    "SK-004",
    "SK-005",
    "SK-101",
    "SK-103",
    "SK-104",
    "SK-105",
    "SK-301",
    "SK-302",
    "SK-304",
    "SK-602",
    "SK-604",
  ];
  function center(admin: boolean) {
    const tx = {
      async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
        const sql = strings.join("?");
        if (sql.includes('AS "canReview"'))
          return [{ name: "reviewer", canReview: admin, privateSpace: true }];
        if (sql.includes('AS "restrictedRoleOnly"')) {
          expect(sql).toContain("v.skill <> ALL(?::text[])");
          const omitted = values.find(Array.isArray);
          expect(new Set(omitted)).toEqual(new Set(catalog.packages.map((p) => p.id)));
          return [...catalog.packages, ...restricted]
            .filter((p) => !omitted?.includes(p.id))
            .map((p) => ({ ...p, restrictedRoleOnly: restricted.includes(p) }));
        }
        if (sql.includes("AS item"))
          return [
            {
              item: catalog.packages.find((p) => p.id === values.at(-2)),
              installed: false,
              activeVersion: null,
            },
          ];
        if (sql.includes("bot_skill_rows")) return [{ skill: "SK-701" }];
        return [];
      },
    };
    const app = new Hono();
    mountSkillCenter(
      app,
      {
        $transaction: async (fn: (client: typeof tx) => unknown) => fn(tx),
      } as unknown as PrismaClient,
      origin,
      async () => ({ actor: { userId: "user", spaceId: "home" } as never }),
    );
    return app;
  }
  it("hides all legacy drafts and keeps the restricted catalog scoped to the authorized roles", async () => {
    for (const admin of [false, true]) {
      const res = await center(admin).request(path);
      expect(res.status).toBe(200);
      const { items } = (await res.json()) as {
        items: { id: string; mountPolicy: string; consumesSlot: boolean }[];
      };
      expect(items.map((i) => i.id)).toEqual(admin ? ["SK-701", "SK-702"] : ["SK-701"]);
      expect(items.every((i) => i.mountPolicy === "role_restricted" && i.consumesSlot)).toBe(true);
    }
  });
  it("keeps each old version readable and denies writes even for a reviewer", async () => {
    const app = center(true);
    for (const id of drafts) {
      const p = catalog.packages.find((p) => p.id === id)!;
      const res = await app.request(`${path}?id=${id}&version=${p.version}`);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        item: { id, digest: p.digest },
        readOnly: true,
        canReview: false,
      });
      const write = await app.request(path, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({
          id,
          action: "installed",
          version: p.version,
          digest: p.digest,
          revision: 0,
        }),
      });
      expect(write.status).toBe(403);
    }
  });
});
