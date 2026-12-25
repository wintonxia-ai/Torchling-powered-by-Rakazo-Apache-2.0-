import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { measurePosition, SpaceLimitError } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { requestDigest } from "../../../bots/agent-import.js";
import { createBotFromTemplate } from "../../../bots/bot-templates.js";
import type { Session } from "../../torchling-customer/http.js";
import { platformCatalog } from "../catalog.js";
import { command, studio, studioRoutes } from "../studio.js";
import { validPlatform } from "../template-source.js";
import { compatible, guardLegacy, libraryCommand } from "./apply.js";
import {
  digest,
  exactRef,
  fields,
  item,
  publicCatalog,
  publicPresetCatalog,
  source,
  technicalTemplate,
} from "./data.js";
import { presets } from "./modes.js";
import { registerPolicies } from "./positions.js";
import { library, v2 } from "./schema.js";
import { teamInput, workflowInput } from "./workflow.js";

describe("TL-PUBLIC-2", () => {
  it("returns an actionable conflict when applyV2 reaches the active Space limit", async () => {
    const origin = "https://example.invalid";
    const session = { sessionId: "sid", actor: { userId: "owner", spaceId: "home" } } as Session;
    const db = { $transaction: vi.fn().mockRejectedValue(new SpaceLimitError()) };
    const app = studioRoutes(origin, async () => session, db as unknown as PrismaClient, "org");
    const response = await app.request("/api/v1/torchling/org/studio", {
      method: "POST",
      headers: { origin, cookie: "session=sid", "content-type": "application/json" },
      body: JSON.stringify({
        action: "applyV2",
        ref: exactRef(publicCatalog.find((x) => x.family === "ai-org-templates")!),
        requestId: randomUUID(),
        confirm: true,
        previewDigest: "a".repeat(64),
        target: {
          type: "team",
          name: "新组织",
          members: ["A", "B", "C", "D"].map((key) => ({
            key,
            name: `成员${key}`,
            mode: "日常均衡",
          })),
        },
      }),
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      code: "SPACE_LIMIT",
      error: "当前活跃空间数量已达上限（32 个），请先归档或关闭不用的空间后再创建。",
    });
  });
  it.each([undefined, "0", "1"])(
    "preserves receipts and gates new platform appointments with READ=%s",
    async (readFlag) => {
      vi.stubEnv("TORCHLING_PUBLIC_LIBRARY_READ", readFlag);
      vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
      vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
      vi.stubEnv("COMPUTER_DEFAULT_MODE", "team");
      try {
        const legacy = readFlag === "0";
        const actor = { userId: "owner", spaceId: "home" };
        const session = { sessionId: "sid", actor } as Session;
        const created = vi.fn(async () => ({ id: "new" }));
        const createdImport = vi.fn(async () => ({}));
        const appointed = vi.fn();
        let replay = true;
        const tx = {
          $queryRaw: async (sql: TemplateStringsArray, ...params: unknown[]) => {
            const q = sql.join("");
            if (q.includes("org_studio")) {
              const op = JSON.parse(String(params[2]));
              if (op.action === "catalog") return [{ value: { editable: true, items: [] } }];
              if (op.action === "reserve")
                return [
                  { value: replay ? { team: null, bot: "old", replayed: true } : { team: null } },
                ];
              if (op.action === "record") return [{ value: { bot: "new", team: null } }];
              throw Error("unexpected studio command");
            }
            if (q.includes("gov_save_roles")) {
              appointed(params[2]);
              return [{ revision: 1 }];
            }
            if (q.includes("gov_private_roles")) return [{ revision: 1, roles: ["ROLE-002"] }];
            if (q.includes("AS main")) return [{ main: false }];
            return [{ id: "new" }];
          },
          bot: { create: created, update: async () => ({}) },
          agentImport: { create: createdImport },
          deploymentSettings: { findUnique: async () => null },
          computer: {
            findUnique: async () => null,
            upsert: async ({ create }: { create: object }) => ({ ...create, id: "computer" }),
          },
        } as unknown as Prisma.TransactionClient;
        const op = command.parse({
          action: "create",
          requestId: randomUUID(),
          template: "BOT-002",
          name: "协调员",
          instructions: "核实",
          templateRef: { kind: "platform", id: "BOT-002", revision: 1 },
          appointTemplateRole: true,
        });
        const create = () => studio(tx, "org", session, op);
        expect(await studio(tx, "org", session, { action: "catalogV2" })).toMatchObject({
          edition: legacy ? "legacy" : "TL-PUBLIC-2",
        });
        await expect(create()).resolves.toMatchObject({ bot: "old", replayed: true });
        expect(appointed).not.toHaveBeenCalled();
        expect(created).not.toHaveBeenCalled();
        replay = false;
        if (legacy) {
          await expect(create()).resolves.toMatchObject({ bot: "new" });
          expect(appointed).toHaveBeenCalledExactlyOnceWith(["ROLE-002"]);
        } else {
          await expect(create()).rejects.toMatchObject({ code: "CONFLICT" });
          expect(appointed).not.toHaveBeenCalled();
          expect(created).not.toHaveBeenCalled();
          expect(createdImport).not.toHaveBeenCalled();
        }
        const findFirst = vi
          .fn()
          .mockResolvedValueOnce({
            botId: "existing",
            requestDigest: requestDigest({ templateId: "BOT-002" }),
          })
          .mockResolvedValue(null);
        const services = {
          prisma: { agentImport: { findFirst } },
          findBot: async () => ({ id: "existing" }),
        } as unknown as Parameters<typeof createBotFromTemplate>[0];
        // A stale version exercises the creation guard without opening any import transaction.
        const imported = (templateId: string) =>
          createBotFromTemplate(
            services,
            async () => [],
            actor as Parameters<typeof createBotFromTemplate>[2],
            { templateId, version: 0 },
          );
        await expect(imported("BOT-002")).resolves.toMatchObject({
          created: false,
          bot: { id: "existing" },
        });
        await expect(imported("BOT-002")).rejects.toMatchObject({
          code: legacy ? "PRECONDITION_FAILED" : "CONFLICT",
        });
        await expect(imported("BOT-001")).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it("retains all 24 immutable snapshots but lists only active presets", async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ value: { editable: false, items: [] } }]),
    } as unknown as Prisma.TransactionClient;
    const read = () =>
      studio(tx, "org", { sessionId: "session" } as Session, { action: "catalogV2" });
    const a = await read();
    expect(a).toEqual(await read());
    expect(a).toMatchObject({
      platform: publicPresetCatalog(false).platform,
      edition: "TL-PUBLIC-2",
    });
    expect(publicCatalog.map((x) => x.id)).toEqual(
      Object.values(source.families)
        .flat()
        .map((x) => x.id),
    );
    expect(new Set(publicCatalog.map((x) => x.id)).size).toBe(24);
    for (const row of platformCatalog) {
      expect(
        validPlatform(
          { kind: "platform", id: row.id, revision: row.revision },
          row.family,
          row.design.base,
        ),
      ).toBe(true);
      expect(publicCatalog.map((p) => p.id)).not.toContain(row.id);
    }
    expect(digest({ a: "x\r\ny", b: [1, 2] })).toBe(digest({ b: [1, 2], a: "x\ny" }));
  });
  it("keeps a versioned enterprise snapshot read-only for legacy saves", async () => {
    const original = publicCatalog[17]!;
    const id = randomUUID();
    const stored = {
      ...original.design,
      design: original.design,
      payload: original.payload,
      schemaVersion: 2,
    };
    const c = {
      tx: {} as Prisma.TransactionClient,
      org: "tenant",
      session: {} as Session,
      invoke: async () => ({
        editable: true,
        items: [{ id, revision: 3, family: original.family, archived: false, design: stored }],
      }),
    };
    expect((await compatible(c, true)).items[0]).toMatchObject({
      kind: "enterprise",
      id,
      revision: 3,
      payload: original.payload,
    });
    expect((await compatible(c, false)).items[0]?.design).toEqual(original.design);
    await expect(guardLegacy(c, id)).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("rejects unknown or missing data and spoofed authority", () => {
    for (const mutate of [
      (s: typeof source) => {
        s.families["bot-templates"][0]!.modes.日常均衡[0] = 51 as 50;
      },
      (s: typeof source) => {
        s.families["role-templates"][0]!.recommendedSkillIds = ["SK-999"];
      },
      (s: typeof source) => {
        s.families["ai-org-templates"][0]!.seats[2]!.key = "A";
      },
      (s: typeof source) => {
        const n = s.families["ai-org-templates"][0]!.nodes;
        n[0]!.nodeId = n[1]!.nodeId;
      },
      (s: typeof source) => {
        Reflect.deleteProperty(s.families["bot-templates"][0]!.modes, "极速出稿");
      },
    ]) {
      const bad = structuredClone(source);
      mutate(bad);
      expect(library.safeParse(bad).success).toBe(false);
    }
    const request = {
      action: "applyV2",
      ref: exactRef(publicCatalog[2]!),
      requestId: randomUUID(),
      confirm: true,
      previewDigest: "a".repeat(64),
      target: { type: "bot", mode: "日常均衡", name: "新成员 1" },
    };
    expect(command.safeParse(request).success).toBe(true);
    for (const patch of [
      { appointTemplateRole: true },
      { owner: "other" },
      { template: "BOT-003" },
      { space: "elsewhere" },
    ])
      expect(v2.safeParse({ ...request, ...patch }).success).toBe(false);
  });
  it("converts all 168 values to real named dimensions with versioned references", () => {
    const modes = source.families["bot-templates"].flatMap((p) => presets(p, 1));
    expect(modes).toHaveLength(28);
    expect(new Set(modes.map((m) => m.source.digest)).size).toBe(28);
    expect(modes.flatMap((m) => Object.values(m.dims))).toHaveLength(168);
    expect(modes[8]?.dims).toEqual({
      exploration: 0,
      focus: 100,
      action: 100,
      verification: 25,
      caution: 0,
      collaboration: 0,
    });
    expect(modes[14]?.dims).toMatchObject({ verification: 100, caution: 100 });
  });
  it("projects six fields without treating recommendations as installed skills", () => {
    for (const j of source.families["role-templates"]) {
      const r = fields(j);
      expect(Object.keys(r)).toHaveLength(5);
      expect(
        measurePosition(
          [r.positioning, r.responsibilities, r.boundaries, r.acceptanceCriteria, [], r.supplement],
          8192,
        ).six[4],
      ).toEqual([]);
      expect(item(j).design.base).toBe(j.base);
    }
    expect(
      new Set(
        source.families["role-templates"]
          .filter((j) => technicalTemplate(j) === "BOT-003")
          .map((j) => digest(fields(j))),
      ).size,
    ).toBe(3);
  });
  it("counts all rendered headings and Unicode code points up to the 8192 boundary", () => {
    const j = source.families["role-templates"][0]!;
    const lines = Array.from({ length: 18 }, () => "核".repeat(400));
    const render = (extra: string) =>
      measurePosition([j.positioning, lines, j.boundaries, j.acceptanceCriteria, [], extra], 8192);
    const fill = "📌".repeat(8192 - render("").length);
    expect(render(fill).length).toBe(8192);
    expect(() => render(fill + "字")).toThrow("8193/8192");
    expect(() => render("【必备技能索引】")).toThrow("重复岗位栏位");
  });
  it("locks nested member revisions and refuses structural changes from copy editors", () => {
    const original = publicCatalog.find((x) => x.id === "O01")!;
    const p = structuredClone(original.payload);
    if (!("seats" in p)) throw Error("missing blueprint");
    p.members[0]!.position.name = "替换岗位";
    expect(() => item(p)).toThrow("席位引用摘要不匹配");
    const request = {
      action: "previewV2",
      ref: exactRef(original),
      target: { type: "copy", edits: { purpose: p.purpose, charter: p.charter } },
    };
    expect(v2.safeParse(request).success).toBe(true);
    expect(
      v2.safeParse({
        ...request,
        target: { type: "copy", edits: { ...request.target.edits, members: p.members } },
      }).success,
    ).toBe(false);
  });
  it("binds four verified people and five ordered handoffs to each default workflow update", () => {
    const teams = publicCatalog.filter((x) => x.family === "ai-org-templates");
    expect(teams).toHaveLength(5);
    for (const { payload: p } of teams) {
      if (!("seats" in p)) throw Error("missing seats");
      const members = p.seats.map(({ key }) => ({
        key,
        name: "成员" + key,
        mode: "日常均衡" as const,
        bot: "bot-" + key,
        link: 0,
        membership: randomUUID(),
      }));
      const group = teamInput(p, { type: "team", name: p.name, members }, randomUUID());
      expect(group.charter).toBe(p.charter);
      expect(group.members.map((x) => x.template)).toEqual(
        p.members.map((x) => technicalTemplate(x.position)),
      );
      const id = randomUUID();
      const plan = workflowInput(p, members, id, p.name, 7, true);
      expect(plan).toMatchObject({
        workflowId: id,
        mode: "update",
        baseVersion: 7,
        routeSource: "default",
        enabled: true,
      });
      expect(plan.nodes).toEqual(
        p.nodes.map(({ seat, ...n }) => ({ ...n, assigneeBotId: "bot-" + seat })),
      );
      members[3]!.bot = members[2]!.bot;
      expect(() => workflowInput(p, members, id, p.name, 7, true)).toThrow();
    }
  });
});

it.each(publicCatalog.filter((t) => t.family === "norms"))(
  "$id 只按本企业载入策略和预览正文匹配规则，不改变模板摘要",
  async (template) => {
    const org = "test-" + template.id;
    const c = {
      org,
      session: { actor: { userId: "owner", spaceId: "home" } } as Session,
      tx: {
        $queryRaw: vi.fn().mockResolvedValue([{ ok: org }]),
      } as unknown as Prisma.TransactionClient,
      invoke: async () => ({ editable: true, items: [] }),
    };
    const catalog = async () =>
      (await compatible(c, true)).platform.find((t) => t.id === template.id);
    expect(await catalog()).toMatchObject({ reviewRuleMatched: false, digest: template.digest });
    const standards = [
      {
        digest: digest(template.design.body),
        rules: ["动机", "目标", "价值", "边界", "路径", "一致性"].map((dimension, i) => ({
          dimension,
          constraint: {
            id: "test-" + i,
            requirement: "核对",
            passWhen: "已复核",
            evidenceKind: "复核单",
          },
          requiredFacts: [],
          forbiddenFacts: ["missing"],
          reason: "需复核",
        })),
      },
    ];
    registerPolicies(org, { org: "other", standards });
    expect(await catalog()).toMatchObject({ reviewRuleMatched: false });
    registerPolicies(org, { org, standards: [{ ...standards[0], rules: [] }] });
    expect(await catalog()).toMatchObject({ reviewRuleMatched: false });
    registerPolicies(org, { org, standards });
    expect(await catalog()).toMatchObject({ reviewRuleMatched: true, digest: template.digest });
    const preview = (content: string) =>
      libraryCommand(c, {
        action: "previewV2",
        ref: exactRef(template),
        target: { type: "copy", edits: { scope: "新范围", content } },
      });
    expect(await preview(template.design.body)).toMatchObject({
      preview: { reviewRuleMatched: true },
    });
    expect(await preview(template.design.body + "改动")).toMatchObject({
      preview: { reviewRuleMatched: false },
    });
    expect(template).not.toHaveProperty("reviewRuleMatched");
  },
);

it("binds a personal position ref into the preview and rejects stale, mismatched and dual destinations", async () => {
  const persona = exactRef(publicCatalog.find((x) => x.family === "bot-templates")!);
  const jobs = publicCatalog.filter((x) => x.family === "role-templates");
  const position = exactRef(jobs[0]!);
  const target = { type: "bot", name: "新助手", mode: "日常均衡", position };
  const preview = { action: "previewV2", ref: persona, target };
  const c = {
    org: "org",
    session: { actor: { userId: "owner", spaceId: "home" } } as Session,
    tx: {
      $queryRaw: vi.fn().mockResolvedValue([{ ok: "org" }]),
    } as unknown as Prisma.TransactionClient,
    invoke: async () => ({ editable: false, items: [] }),
  };
  expect(v2.safeParse({ ...preview, target: { ...target, position: persona } }).success).toBe(
    false,
  );
  expect(
    v2.safeParse({
      ...preview,
      target: {
        ...target,
        team: { id: randomUUID(), revision: 1, memberRevision: 1, position: "J01" },
      },
    }).success,
  ).toBe(false);
  const first = await libraryCommand(c, v2.parse(preview));
  expect(first).toMatchObject({
    preview: { stage: "assigned", position, job: { id: jobs[0]!.payload.id } },
  });
  const next = await libraryCommand(
    c,
    v2.parse({ ...preview, target: { ...target, position: exactRef(jobs[1]!) } }),
  );
  expect(first).not.toMatchObject({ previewDigest: Reflect.get(next, "previewDigest") });
  await expect(
    libraryCommand(
      c,
      v2.parse({
        ...preview,
        target: { ...target, position: { ...position, revision: position.revision + 1 } },
      }),
    ),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  const blank = await libraryCommand(
    c,
    v2.parse({ ...preview, target: { ...target, position: undefined } }),
  );
  expect(blank).toMatchObject({ preview: { stage: "unassigned" } });
});

it("creates, appoints and binds exact persona and job versions under one receipt, then replays once", async () => {
  vi.stubEnv("TORCHLING_PUBLIC_LIBRARY_WRITE", "1");
  const ref = exactRef(
    publicPresetCatalog(false).platform.find((x) => x.family === "bot-templates")!,
  );
  const position = exactRef(
    publicPresetCatalog(false).platform.find((x) => x.family === "role-templates")!,
  );
  const target = { type: "bot", name: "新助手", mode: "日常均衡", position };
  let saved: object | undefined;
  let fail = true;
  const writes: unknown[] = [];
  const created = vi.fn(async () => ({ id: "created" }));
  const tx = {
    $queryRaw: async (parts: TemplateStringsArray) => {
      const q = parts.join(" ");
      if (q.includes("set_config")) return [{ ok: "org" }];
      if (q.includes("public_library_receipts")) return saved ? [saved] : [];
      if (q.includes("workspace_private_bot"))
        return [{ main: false, name: target.name, instructions: "", skill_disabled: true }];
      if (q.includes("computerSwitching")) return [{ id: "created" }];
      if (q.includes("current_setting")) return [{ bot: "", thread: "" }];
      if (q.includes("personal_command")) return [{ value: { id: "job", revision: 1 } }];
      if (q.includes("gov_save_roles")) return [{ revision: fail ? 0 : 1 }];
      if (q.includes("ai_organizations") || q.includes("gov_private_roles")) return [];
      throw Error("unexpected fixture call");
    },
    $queryRawUnsafe: async (q: string) => {
      if (q.includes("set_config")) return [{}];
      if (q.includes("RETURNING personality_revision")) return [{ rev: "1" }];
      if (q.includes("current_setting")) return [{ bot: "", thread: "" }];
      if (q.includes("six_levels") || q.includes("to_regclass")) return [];
      throw Error("unexpected schedule call");
    },
    $executeRaw: async (parts: TemplateStringsArray, ...args: string[]) => {
      const q = parts.join(" ");
      if (q.includes("public_library_bindings")) writes.push([args[5], JSON.parse(args[8]!)]);
      if (q.includes("public_library_receipts"))
        saved = { request_hash: args[10], result_ref: JSON.parse(args[13]!) };
      return 1;
    },
    deploymentSettings: { findUnique: async () => null },
    computer: {
      findUnique: async () => null,
      upsert: async ({ create }: { create: object }) => ({ id: "computer", ...create }),
    },
    bot: { create: created, update: async () => ({}) },
  } as unknown as Prisma.TransactionClient;
  const c = {
    org: "org",
    session: { sessionId: "sid", actor: { userId: "owner", spaceId: "home" } } as Session,
    tx,
    invoke: async (op: object) =>
      Reflect.get(op, "action") === "catalog" ? { editable: false, items: [] } : { team: null },
  };
  try {
    const preview = await libraryCommand(c, v2.parse({ action: "previewV2", ref, target }));
    const op = v2.parse({
      action: "applyV2",
      ref,
      target,
      requestId: randomUUID(),
      previewDigest: Reflect.get(preview, "previewDigest"),
      confirm: true,
    });
    await expect(libraryCommand(c, op)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(saved).toBeUndefined();
    fail = false;
    writes.length = 0;
    const result = await libraryCommand(c, op);
    expect(result).toMatchObject({ stage: "assigned", bot: "created", revision: 1 });
    expect(writes).toEqual([
      ["persona", ref],
      ["position", position],
    ]);
    expect(created).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ instructions: "" }) }),
    );
    expect(await libraryCommand(c, op)).toEqual(result);
    expect(created).toHaveBeenCalledTimes(2);
    expect(writes).toHaveLength(2);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("separates defaults, optional packs and owner-only governance from precise historical reads", () => {
  const employee = publicPresetCatalog(false).platform;
  const admin = publicPresetCatalog(true).platform;
  expect(
    employee.filter((t) => t.family === "role-templates" && !t.pack).map((t) => t.design.name),
  ).toEqual([
    "行政与工作协调员",
    "项目交付经理",
    "内容与文档专员",
    "经营与市场研究员",
    "客户交付与服务专员",
    "财务与合规复核员",
    "首席决策参谋官",
    "红队挑刺与反向审查官",
    "售前方案与报价风控官",
    "品牌主笔与用户文档官",
  ]);
  expect(employee.filter((t) => t.family === "norms").map((t) => t.id)).toEqual([
    "N00",
    "N01",
    "N02",
  ]);
  expect(employee[0]?.design.body.split("\n")).toHaveLength(6);
  expect(employee.filter((t) => t.family === "bot-templates").map((t) => t.design.name)).toEqual([
    "务实执行",
    "严谨审校",
    "深度分析",
    "创意沟通",
  ]);
  expect(
    employee.filter((t) => t.family === "ai-org-templates" && !t.pack).map((t) => t.design.name),
  ).toEqual([
    "企业日常办公与运营组",
    "客户交付与项目服务组",
    "个人高管参谋团",
    "售前方案与商机风控组",
    "企业治理与知识文档组",
  ]);
  expect([...new Set(admin.flatMap((t) => (t.pack ? [t.pack] : [])))]).toEqual([
    "研发与工程",
    "增长与财法",
    "管理员治理",
  ]);
  expect(employee.some((t) => t.pack === "管理员治理")).toBe(false);
  expect(employee.find((t) => t.design.base === "ROLE-015")).toMatchObject({
    pack: "研发与工程",
    design: { name: "自动化执行工程师" },
  });
  expect(JSON.stringify(admin)).not.toMatch(/P01|P05|P07|OpenHands|SK-303/);
  for (const row of [...admin, ...publicCatalog, ...platformCatalog]) {
    const ref = { kind: "platform", id: row.id, revision: row.revision } as const;
    expect(validPlatform(ref, row.family, row.design.base)).toBe(true);
    expect(validPlatform({ ...ref, revision: 99 }, row.family)).toBe(false);
  }
});

it("validates J17-J20 and O05/O07/O08 through catalogV2, previewV2 and workflow inputs without altering data.json", async () => {
  const employee = publicPresetCatalog(false).platform;
  const newRoles = ["J17", "J18", "J19", "J20"].map((id) => {
    const found = employee.find((t) => t.family === "role-templates" && t.id === id);
    expect(found).toBeDefined();
    return found!;
  });
  expect(newRoles.map((r) => [r.id, r.design.name, r.design.base])).toEqual([
    ["J17", "首席决策参谋官", "ROLE-003"],
    ["J18", "红队挑刺与反向审查官", "ROLE-007"],
    ["J19", "售前方案与报价风控官", "ROLE-002"],
    ["J20", "品牌主笔与用户文档官", "ROLE-008"],
  ]);

  const newOrgs = ["O05", "O07", "O08"].map((id) => {
    const found = employee.find((t) => t.family === "ai-org-templates" && t.id === id);
    expect(found).toBeDefined();
    return found!;
  });
  expect(newOrgs.map((o) => [o.id, o.design.name])).toEqual([
    ["O05", "个人高管参谋团"],
    ["O07", "售前方案与商机风控组"],
    ["O08", "企业治理与知识文档组"],
  ]);

  // Sanitization check & workflow/seat invariants for O07/O08/O05 and J17-J20
  const serialized = JSON.stringify([...newRoles, ...newOrgs]);
  expect(serialized).not.toMatch(
    /大庆|D6\s*302|shanghai-web|192\.168\.|100\.\d+\.\d+\.\d+|夏总|\bxwt\b|滑台|yansheng|rakazo/i,
  );

  const c = {
    org: "org",
    session: { sessionId: "sid", actor: { userId: "owner", spaceId: "home" } } as Session,
    tx: {
      $queryRaw: vi.fn().mockResolvedValue([{ ok: "org" }]),
    } as unknown as Prisma.TransactionClient,
    invoke: async () => ({ editable: false, items: [] }),
  };

  // catalogV2 exposes all 4 new jobs and 3 orgs
  const listed = (await libraryCommand(c, { action: "catalogV2" })) as {
    platform: { id: string; family: string }[];
  };
  for (const id of ["J17", "J18", "J19", "J20"]) {
    expect(listed.platform.some((x) => x.family === "role-templates" && x.id === id)).toBe(true);
  }
  for (const id of ["O05", "O07", "O08"]) {
    expect(listed.platform.some((x) => x.family === "ai-org-templates" && x.id === id)).toBe(true);
  }

  // previewV2 succeeds for J17-J20 (attached to a persona) and for O05/O07/O08 teams
  const personaRef = exactRef(employee.find((t) => t.family === "bot-templates")!);
  for (const roleItem of newRoles) {
    const preview = await libraryCommand(
      c,
      v2.parse({
        action: "previewV2",
        ref: personaRef,
        target: {
          type: "bot",
          name: roleItem.design.name,
          mode: "日常均衡",
          position: exactRef(roleItem),
        },
      }),
    );
    expect(preview).toMatchObject({
      preview: { stage: "assigned", job: { id: roleItem.id } },
    });
  }
  for (const orgItem of newOrgs) {
    const p = orgItem.payload;
    if (!("seats" in p)) throw Error("missing seats");
    expect(new Set(p.seats.map((s) => s.positionId)).size).toBe(4);
    expect(p.nodes.map((n) => n.seat).join("")).toBe("ABCDA");
    const preview = await libraryCommand(
      c,
      v2.parse({
        action: "previewV2",
        ref: exactRef(orgItem),
        target: {
          type: "team",
          name: p.name,
          members: ["A", "B", "C", "D"].map((key) => ({
            key,
            name: `成员${key}`,
            mode: "日常均衡",
          })),
        },
      }),
    );
    expect(preview).toHaveProperty("previewDigest");
    const members = p.seats.map(({ key }) => ({
      key,
      name: `成员${key}`,
      mode: "日常均衡" as const,
      bot: `bot-${key}`,
      link: 0,
      membership: randomUUID(),
    }));
    const group = teamInput(p, { type: "team", name: p.name, members }, randomUUID());
    expect(group.members).toHaveLength(4);
    const plan = workflowInput(p, members, randomUUID(), p.name, 1, true);
    expect(plan.nodes).toHaveLength(5);
  }

  // Verify applyV2 works end-to-end for J17 (首席决策参谋官)
  vi.stubEnv("TORCHLING_PUBLIC_LIBRARY_WRITE", "1");
  try {
    const j17Ref = exactRef(newRoles[0]!);
    const applyTarget = {
      type: "bot" as const,
      name: "参谋长",
      mode: "日常均衡" as const,
      position: j17Ref,
    };
    const applyTx = {
      $queryRaw: async (parts: TemplateStringsArray) => {
        const q = parts.join(" ");
        if (q.includes("set_config")) return [{ ok: "org" }];
        if (q.includes("public_library_receipts")) return [];
        if (q.includes("workspace_private_bot"))
          return [{ main: false, name: applyTarget.name, instructions: "", skill_disabled: true }];
        if (q.includes("computerSwitching")) return [{ id: "bot-j17" }];
        if (q.includes("current_setting")) return [{ bot: "", thread: "" }];
        if (q.includes("personal_command")) return [{ value: { id: "pos-j17", revision: 1 } }];
        if (q.includes("gov_save_roles")) return [{ revision: 1 }];
        if (q.includes("ai_organizations") || q.includes("gov_private_roles")) return [];
        throw Error(`unexpected fixture call: ${q}`);
      },
      $queryRawUnsafe: async (q: string) => {
        if (q.includes("set_config")) return [{}];
        if (q.includes("RETURNING personality_revision")) return [{ rev: "1" }];
        if (q.includes("current_setting")) return [{ bot: "", thread: "" }];
        if (q.includes("six_levels") || q.includes("to_regclass")) return [];
        throw Error(`unexpected schedule call: ${q}`);
      },
      $executeRaw: async () => 1,
      deploymentSettings: { findUnique: async () => null },
      computer: {
        findUnique: async () => null,
        upsert: async ({ create }: { create: object }) => ({ id: "computer", ...create }),
      },
      bot: { create: async () => ({ id: "bot-j17" }), update: async () => ({}) },
    } as unknown as Prisma.TransactionClient;
    const applyCtx = {
      org: "org",
      session: { sessionId: "sid", actor: { userId: "owner", spaceId: "home" } } as Session,
      tx: applyTx,
      invoke: async (op: object) =>
        Reflect.get(op, "action") === "catalog" ? { editable: false, items: [] } : { team: null },
    };
    const preview17 = await libraryCommand(
      applyCtx,
      v2.parse({ action: "previewV2", ref: personaRef, target: applyTarget }),
    );
    const applied17 = await libraryCommand(
      applyCtx,
      v2.parse({
        action: "applyV2",
        ref: personaRef,
        target: applyTarget,
        requestId: randomUUID(),
        previewDigest: Reflect.get(preview17, "previewDigest"),
        confirm: true,
      }),
    );
    expect(applied17).toMatchObject({ stage: "assigned", bot: "bot-j17", revision: 1 });
  } finally {
    vi.unstubAllEnvs();
  }

  // Verify the original 24 snapshots in data.json remain completely intact
  expect(publicCatalog).toHaveLength(24);
  expect(source.families["role-templates"]).toHaveLength(10);
  expect(source.families["ai-org-templates"]).toHaveLength(5);
});
