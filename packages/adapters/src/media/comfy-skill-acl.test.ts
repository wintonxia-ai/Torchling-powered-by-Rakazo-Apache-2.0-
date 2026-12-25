import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { AdapterContext, ArtifactStore, JobPublisher } from "@rakazo/adapter-kit";
import type { TorchSkillPackage } from "@rakazo/contracts";
import type { Scope } from "@rakazo/contracts/stage-a";
import type { PrismaClient } from "@rakazo/db";
import type { EvolutionDB } from "@rakazo/db/stage-a";
import {
  botSkillCommand,
  hasLocalSkillCode,
  mountableBuiltinSkills,
  projectSkills,
} from "@rakazo/db/stage-a";
import { describe, expect, it, vi } from "vitest";
import { selectBuiltinToolsForRun } from "../runs/tools/run-tool-selection.js";
import { evaluatePolicy } from "../stage-a/composition/effective-policy.js";
import { classifyEffect, fundedTool } from "../stage-a/intent/effects.js";
import { ComfyGatewayClient } from "./comfy-gateway-client.js";
import { RESTRICTED_ROLE_ONLY_TAG } from "./comfy-schemas.js";
import { COMFY_UNAVAILABLE, submitComfySkillFromTool } from "./comfy-skill-tools.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const comfyCatalog = JSON.parse(
  readFileSync(
    new URL("../../../../yansheng/skills/catalog.comfy.v1.json", import.meta.url),
    "utf8",
  ),
) as { packages: TorchSkillPackage[] };

const scope: Scope = {
  channel: "native",
  orgId: "org-1",
  spaceId: "space-home",
  userId: "user-ordinary",
  threadId: "thread-1",
  botId: "bot-main",
};

function createFakeBotSkillsDb(options: { isAdmin: boolean; roleAuthorized?: string[] }) {
  const roleAuthorized = new Set(options.roleAuthorized ?? []);
  const query = async (sql: string) => {
    if (sql.includes("torchling_governance.bot_skill_command")) {
      return {
        rows: [
          {
            value: {
              revision: 1,
              items: [...roleAuthorized].map((skill) => ({
                revision: "1",
                skill,
                version: "1.0.0",
                name: skill === "SK-701" ? "本地高清生图" : "图片转 3D 模型",
                sourceKind: "official",
                kind: "role_optional",
                role: "视觉创作岗",
                state: "enabled",
                active: true,
                canToggle: true,
              })),
              catalog: [
                {
                  skill: "SK-001",
                  version: "1.0.0",
                  sourceKind: "official",
                  name: "需求理解与澄清",
                },
                { skill: "SK-701", version: "1.0.0", sourceKind: "official", name: "本地高清生图" },
                {
                  skill: "SK-702",
                  version: "1.0.0",
                  sourceKind: "official",
                  name: "图片转 3D 模型",
                },
              ],
              affectedTasks: 0,
            },
          },
        ],
      };
    }
    if (sql.includes("restricted_role_only")) {
      return { rows: [{ skill: "SK-701" }, { skill: "SK-702" }] };
    }
    if (sql.includes("FROM public.member")) {
      return { rows: [{ admin: options.isAdmin }] };
    }
    if (sql.includes("position_revision")) {
      return { rows: [{ bot: scope.botId, roles: ["ROLE-001"], disabledBuiltinTools: [] }] };
    }
    return { rows: [] };
  };
  return { query } as unknown as EvolutionDB;
}

describe("Item #947 4-layer Comfy skill ACL, 5-slot isolation, and 0-GPL verification", () => {
  it("validates SK-701 and SK-702 catalog metadata, digests, sanitization, and zero local code", () => {
    expect(comfyCatalog.packages.map((p) => p.id)).toEqual(["SK-701", "SK-702"]);
    const rawCatalogText = JSON.stringify(comfyCatalog);
    // Zero internal IPs, Tailscale ranges, hardware/GPU models, or host names leaked
    expect(rawCatalogText).not.toMatch(/\b100\.\d+\.\d+\.\d+\b/);
    expect(rawCatalogText).not.toMatch(/\b(?:192\.168|10\.\d+|172\.(?:1[6-9]|2\d|3[01]))\./);
    expect(rawCatalogText).not.toMatch(/\b(?:RTX|4090|5090|A100|H100|CUDA|D6\s*302|Tailscale)\b/i);

    for (const pkg of comfyCatalog.packages) {
      expect(
        sha(JSON.stringify(Object.entries(pkg.files).map(([name, text]) => [name, sha(text)]))),
      ).toBe(pkg.digest);
      expect(pkg.manifest.metadata.tags).toContain(RESTRICTED_ROLE_ONLY_TAG);
      expect(pkg.manifest.metadata.tags).toContain("visual_creation");
      expect(pkg.manifest.tool_requirements.required).toEqual([]);
      expect(pkg.manifest.dependencies.policies).toEqual([]);
      expect(pkg.manifest.dependencies.skills).toEqual([]);
      expect((pkg.manifest as { constraints?: unknown }).constraints).toEqual({
        may_change_role: false,
        may_grant_permission: false,
        may_approve_operation: false,
      });
      expect(pkg.cases).toHaveLength(4);
      expect(
        hasLocalSkillCode(
          [pkg.slug, ...Object.keys(pkg.files), ...Object.values(pkg.files)].join("\n"),
        ),
      ).toBe(false);
    }

    const sk701 = comfyCatalog.packages.find((p) => p.id === "SK-701")!;
    const sk702 = comfyCatalog.packages.find((p) => p.id === "SK-702")!;
    expect(sk701.name).toBe("本地高清生图");
    expect(sk701.manifest.tool_requirements.suggested).toEqual(["comfy_generate_2d"]);
    expect(sk701.files["SKILL.md"]).toContain("z_image_turbo_v1");
    expect(sk702.name).toBe("图片转 3D 模型");
    expect(sk702.manifest.tool_requirements.suggested).toEqual(["comfy_image_to_3d"]);
    expect(sk702.files["SKILL.md"]).toContain("step1x_3d_v1");
  });

  it("Layer 2: hides restricted SK-701/SK-702 from ordinary Bot candidate catalog and blocks unauthorized mount/swap", async () => {
    const ordinaryDb = createFakeBotSkillsDb({ isAdmin: false });
    const listing = (await botSkillCommand(ordinaryDb, scope, "sid-1", null)) as {
      catalog: { skill: string }[];
    };
    const catalogIds = listing.catalog.map((c) => c.skill);
    expect(catalogIds).toContain("SK-001");
    expect(catalogIds).not.toContain("SK-701");
    expect(catalogIds).not.toContain("SK-702");

    const mountAttempt = await botSkillCommand(ordinaryDb, scope, "sid-1", {
      action: "mount",
      skill: "SK-701",
      version: "1.0.0",
      sourceKind: "official",
      expectedRevision: 1,
    });
    expect(mountAttempt).toMatchObject({ code: "SKILL_UNAVAILABLE" });

    const swapAttempt = await botSkillCommand(ordinaryDb, scope, "sid-1", {
      action: "swap",
      expectedRevision: 1,
      evict: { skill: "builtin:office:task-breakdown", version: "1", sourceKind: "official" },
      target: {
        skill: "SK-702",
        version: "1.0.0",
        sourceKind: "official",
        mode: "mount",
      },
    });
    expect(swapAttempt).toMatchObject({ code: "SKILL_UNAVAILABLE" });

    // Enterprise admin still sees restricted skills in candidate catalog
    const adminDb = createFakeBotSkillsDb({ isAdmin: true });
    const adminListing = (await botSkillCommand(adminDb, scope, "sid-admin", null)) as {
      catalog: { skill: string }[];
    };
    expect(adminListing.catalog.map((c) => c.skill)).toContain("SK-701");
    expect(adminListing.catalog.map((c) => c.skill)).toContain("SK-702");
  });

  it("Layer 3: keeps ordinary employee 5-slot occupancy strictly at 0 for Comfy skills", () => {
    const mountableIds = mountableBuiltinSkills().map((s) => s.id);
    expect(mountableIds).not.toContain("SK-701");
    expect(mountableIds).not.toContain("SK-702");
    expect(mountableIds.some((id) => /comfy/i.test(id))).toBe(false);

    for (const roleId of ["ROLE-001", "ROLE-002", "ROLE-004", "ROLE-008", "ROLE-009"]) {
      const projected = projectSkills(
        {
          channel: "native",
          orgId: "org-1",
          spaceId: "space-home",
          userId: "user-1",
          botId: "bot-1",
          roleId,
          mainBot: roleId === "ROLE-001",
        },
        [],
      );
      expect(projected.active.length).toBeLessThanOrEqual(5);
      expect(projected.active.some((s) => s.skill === "SK-701" || s.skill === "SK-702")).toBe(
        false,
      );
    }
  });

  it("Layer 4: exposes comfy tools ONLY to authorized Bots in clean owner direct chat and denies tainted/group/channel/supervision contexts", () => {
    const base = {
      graphicalToolsAllowed: false,
      groupId: null as string | null,
      trigger: "user",
      semanticMemoryEnabled: false,
      messagingChannelRun: false,
    };

    // Unauthorized Bot: 0 exposure
    const ordinaryNames = selectBuiltinToolsForRun(base).map((t) => t.name);
    expect(ordinaryNames).not.toContain("comfy_generate_2d");
    expect(ordinaryNames).not.toContain("comfy_image_to_3d");

    // Authorized Bot in clean direct user chat: exposed
    const authorizedNames = selectBuiltinToolsForRun({
      ...base,
      comfyGenerate2dEnabled: true,
      comfyImageTo3dEnabled: true,
    }).map((t) => t.name);
    expect(authorizedNames).toContain("comfy_generate_2d");
    expect(authorizedNames).toContain("comfy_image_to_3d");

    // Group chat: 0 exposure
    const groupNames = selectBuiltinToolsForRun({
      ...base,
      groupId: "group-1",
      comfyGenerate2dEnabled: true,
      comfyImageTo3dEnabled: true,
    }).map((t) => t.name);
    expect(groupNames).not.toContain("comfy_generate_2d");
    expect(groupNames).not.toContain("comfy_image_to_3d");

    // External messaging/mail channel: 0 exposure
    const channelNames = selectBuiltinToolsForRun({
      ...base,
      messagingChannelRun: true,
      comfyGenerate2dEnabled: true,
      comfyImageTo3dEnabled: true,
    }).map((t) => t.name);
    expect(channelNames).not.toContain("comfy_generate_2d");
    expect(channelNames).not.toContain("comfy_image_to_3d");

    // Background / subagent / routine / ownPromptOnly: 0 exposure
    for (const trigger of ["routine", "tickets", "created", "background_helper"]) {
      const names = selectBuiltinToolsForRun({
        ...base,
        trigger,
        comfyGenerate2dEnabled: true,
        comfyImageTo3dEnabled: true,
      }).map((t) => t.name);
      expect(names).not.toContain("comfy_generate_2d");
      expect(names).not.toContain("comfy_image_to_3d");
    }

    // Tainted external mail session is denied by Stage-A policy evaluation
    const taintedVerdict = evaluatePolicy({
      action: "comfy_generate_2d",
      tainted: true,
      write: true,
      connector: false,
      now: Date.now(),
    });
    expect(taintedVerdict.decision).toBe("deny");

    // Supervision channel cannot treat comfy tools as funded/exempt
    const ref = { id: "u1", rev: "1", digest: "0".repeat(64) };
    const supervisionEffect = classifyEffect(
      {
        scope: { ...scope, channel: "supervision" },
        actor: "u1",
        decider: "u1",
        operationId: "op-1",
        action: "comfy_generate_2d",
        objects: [ref],
        recipients: [],
        count: 1,
        bytes: 100,
        contentDigest: "1".repeat(64),
        impact: "tool",
        reversible: false,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
      {
        ref,
        batch: 5,
        largeBytes: 65536,
        mandatory: [],
        [fundedTool]: "comfy_generate_2d",
      },
    );
    expect(supervisionEffect.risks).toContain("强制控制");
  });

  it("Layer 4 execution guard: rejects forged calls from unauthorized Bots and cross-space source_artifact_id", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const client = new ComfyGatewayClient({
      baseUrl: "http://127.0.0.1:8189",
      keyId: "k1",
      secret: "s1",
      fetch: fetchSpy,
    });

    const run = {
      id: "run-acl",
      threadId: "thread-acl",
      botId: "bot-acl",
      userId: "user-acl",
      spaceId: "space-A",
    };
    const context: AdapterContext = {
      operationId: "op-acl",
      traceId: "trace-acl",
      spaceId: run.spaceId,
      userId: run.userId,
      botId: run.botId,
      signal: new AbortController().signal,
    };
    const jobs = { enqueue: async () => undefined } as unknown as JobPublisher;
    const artifacts: ArtifactStore = {
      describe: () => ({
        id: "mem",
        contractVersion: "1",
        adapterVersion: "0.1.0",
        capabilities: { stream: false },
      }),
      put: async () => ({ id: "b1", hash: "1" }),
      get: async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      remove: async () => undefined,
    };

    // Space-B artifact must never match Space-A query
    const fakePrisma = {
      externalEffect: {
        findFirst: async () => null,
      },
      artifact: {
        findFirst: async ({ where }: { where: { id: string; spaceId: string } }) => {
          if (where.id === "art-in-space-B" && where.spaceId === "space-B") {
            return { id: "art-in-space-B", storageKey: "k-b", mimeType: "image/png", size: 8 };
          }
          return null;
        },
      },
    } as unknown as PrismaClient;

    // 1. Unauthorized Bot forged call -> rejected before any network call
    const unauthorizedRes = await submitComfySkillFromTool({
      name: "comfy_generate_2d",
      args: { prompt: "secret test", aspect_ratio: "1:1" },
      executionId: "exec-unauth",
      prisma: fakePrisma,
      artifacts,
      jobs,
      context,
      run,
      client,
      resolveSkill: async () => null,
      schedulePoll: async () => undefined,
    });
    expect(unauthorizedRes).toEqual({ error: COMFY_UNAVAILABLE });
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. Authorized Bot passing cross-space source_artifact_id -> rejected before any network call
    const crossSpaceRes = await submitComfySkillFromTool({
      name: "comfy_image_to_3d",
      args: { source_artifact_id: "art-in-space-B", output_format: "glb" },
      executionId: "exec-cross-space",
      prisma: fakePrisma,
      artifacts,
      jobs,
      context,
      run,
      client,
      resolveSkill: async () => ({ skillId: "SK-702", version: "1.0.0", params: {} }),
      schedulePoll: async () => undefined,
    });
    expect(crossSpaceRes && "error" in crossSpaceRes).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("verifies zero GPL-3.0 dependencies or embedded ComfyUI node graph JSON in package manifests", () => {
    const rootPkg = readFileSync(new URL("../../../../package.json", import.meta.url), "utf8");
    const adaptersPkg = readFileSync(new URL("../../package.json", import.meta.url), "utf8");
    const apiPkg = readFileSync(
      new URL("../../../../apps/api/package.json", import.meta.url),
      "utf8",
    );
    for (const manifest of [rootPkg, adaptersPkg, apiPkg]) {
      expect(manifest).not.toMatch(/comfyui/i);
      expect(manifest).not.toMatch(/gpl-3/i);
    }
  });
});
