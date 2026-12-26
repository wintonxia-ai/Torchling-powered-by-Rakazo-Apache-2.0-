import { buildSkillMd, formatSkillsCatalogInstruction, parseSkillMd } from "@rakazo/core";
import { officeCatalogFor } from "@rakazo/db/stage-a";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { builtinAgentTools } from "./builtin.tool-definition.js";

const BUILTIN_AGENT_SKILLS = officeCatalogFor();

import {
  listAgentSkillRecords,
  skillCreateFromTool,
  skillDeleteFromTool,
  skillReadFromTool,
  skillUpdateFromTool,
} from "./skill-tools.js";

type Scope = {
  organization?: unknown;
  organizationId?: string | null;
  allSpaces?: boolean;
  availableIn?: { some: { spaceId: string } };
  spaceId?: string;
  userId?: string;
  name?: { equals: string } | string;
  NOT?: { id: string };
  OR?: Scope[];
};
/** The owner's rows here: added in this space or available in all of the owner's spaces. */
function inScope(row: Record<string, unknown>, where: Scope): boolean {
  if (where.organization) return Boolean(row.organizationId);
  if (where.organizationId === null && row.organizationId) return false;
  if (where.organizationId && row.organizationId !== where.organizationId) return false;
  if (where.availableIn && !Array.isArray(row.availableIn)) return false;
  if (where.allSpaces && !row.allSpaces) return false;
  if (where.userId && row.userId !== where.userId) return false;
  if (where.spaceId && row.spaceId !== where.spaceId) return false;
  if (
    typeof where.name === "object" &&
    String(row.name).toLowerCase() !== where.name.equals.toLowerCase()
  )
    return false;
  if (where.NOT && row.id === where.NOT.id) return false;
  if (where.OR && !where.OR.some((branch) => inScope(row, branch))) return false;
  return true;
}

function makePrisma(
  rows: Array<Record<string, unknown>> = [],
  routines: Array<{ id: string; userId: string; spaceId: string; prompt: string }> = [],
) {
  const store = [...rows];
  const client = {
    space: { findFirst: vi.fn(async () => ({ organizationId: "org-1" })) },
    agentSkill: {
      findMany: vi.fn(async ({ where }: { where?: Scope } = {}) =>
        store.filter((row) => !where || inScope(row, where)).map((row) => ({ ...row })),
      ),
      findFirst: vi.fn(async ({ where }: { where: Scope & { id: string } }) => {
        const row = store.find((item) => item.id === where.id && inScope(item, where));
        return row
          ? {
              ...row,
              files: row.files ?? null,
              spaceId: row.spaceId,
              allSpaces: row.allSpaces === true,
              availableIn: [],
            }
          : null;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `skill-${store.length + 1}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          source: "user",
          ...data,
        };
        store.push(row);
        return row;
      }),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const index = store.findIndex((row) => row.id === where.id);
          if (index < 0) throw new Error("missing");
          store[index] = { ...store[index], ...data, updatedAt: new Date() };
          return store[index];
        },
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: Scope & Record<string, unknown>;
          data: Record<string, unknown>;
        }) => {
          const index = store.findIndex(
            (row) =>
              row.id === where.id &&
              inScope(row, where) &&
              row.source === where.source &&
              (where.name === undefined || row.name === where.name),
          );
          if (index < 0) return { count: 0 };
          store[index] = { ...store[index], ...data, updatedAt: new Date() };
          return { count: 1 };
        },
      ),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        const index = store.findIndex((row) => row.id === where.id);
        if (index < 0) throw new Error("missing");
        const [removed] = store.splice(index, 1);
        return removed;
      }),
      deleteMany: vi.fn(async ({ where }: { where: Scope & Record<string, unknown> }) => {
        const index = store.findIndex(
          (row) => row.id === where.id && inScope(row, where) && row.source === where.source,
        );
        if (index < 0) return { count: 0 };
        store.splice(index, 1);
        return { count: 1 };
      }),
    },
    routine: {
      findMany: vi.fn(
        async ({ where }: { where: { userId: string; spaceId?: { in: string[] } } }) =>
          routines.filter(
            (row) =>
              row.userId === where.userId &&
              (!where.spaceId || where.spaceId.in.includes(row.spaceId)) &&
              row.prompt.includes("@"),
          ),
      ),
      updateMany: vi.fn(
        async ({ where, data }: { where: { id: string; prompt: string }; data: object }) => {
          const row = routines.find((r) => r.id === where.id && r.prompt === where.prompt);
          if (!row) return { count: 0 };
          Object.assign(row, data);
          return { count: 1 };
        },
      ),
    },
    $executeRaw: vi.fn(async () => 0),
    $queryRaw: vi.fn(async () => [{ bypass: null, key: null, login: "test" }]),
    _store: store,
    _routines: routines,
  };
  return Object.assign(client, {
    $transaction: vi.fn(async (run: (tx: typeof client) => unknown) => run(client)),
  });
}

const owner = { spaceId: "ws-1", userId: "user-1" };

describe("skill tools", () => {
  it("describes the skill tools without naming a vendor, runtime or how skills are stored", () => {
    const skillTools = builtinAgentTools.filter((tool) => tool.name.startsWith("skill_"));
    expect(skillTools.map((tool) => tool.name).sort()).toEqual([
      "skill_create",
      "skill_delete",
      "skill_read",
      "skill_update",
    ]);
    for (const tool of skillTools) {
      expect(tool.description).not.toMatch(
        /claude|anthropic|\bpi\b|runtime|SKILL\.md|persist|inject/i,
      );
    }
  });

  let prisma: ReturnType<typeof makePrisma>;

  beforeEach(() => {
    prisma = makePrisma();
  });

  it("creates a personal skill with the same name as an organization skill", async () => {
    const prisma = makePrisma([{ id: "shared", name: "Daily standup", organizationId: "org-1" }]);
    const created = await skillCreateFromTool(prisma as never, owner, {
      name: "Daily standup",
      description: "Prepare notes",
    });
    expect(created).toMatchObject({ ok: true, name: "Daily standup" });
  });

  it("creates, reads, updates, and deletes user skills", async () => {
    const created = await skillCreateFromTool(prisma as never, owner, {
      name: "Daily standup",
      description: "Prepare standup notes",
      body: "1. Summarize yesterday.\n2. List blockers.",
    });
    expect(created).toMatchObject({ ok: true, name: "Daily standup" });
    expect(String(created.hint)).toContain("/Daily standup");

    const read = await skillReadFromTool(prisma as never, owner, { name: "Daily standup" });
    expect(read).toMatchObject({
      name: "Daily standup",
      description: "Prepare standup notes",
      readOnly: false,
    });
    expect(String(read.content)).toContain("Summarize yesterday");

    const updated = await skillUpdateFromTool(prisma as never, owner, {
      name: "Daily standup",
      description: "Updated when-to-use",
    });
    expect(updated).toMatchObject({ ok: true, description: "Updated when-to-use" });

    const deleted = await skillDeleteFromTool(prisma as never, owner, { name: "Daily standup" });
    expect(deleted).toEqual({ ok: true, name: "Daily standup" });
    expect(await skillReadFromTool(prisma as never, owner, { name: "Daily standup" })).toEqual({
      error: "未找到该技能。",
    });
  });

  it("lists a skill's reference files and reads one by exact path only", async () => {
    const prisma = makePrisma([
      {
        id: "plugin-1",
        spaceId: owner.spaceId,
        userId: owner.userId,
        name: "billing",
        description: "Billing guidance",
        content: buildSkillMd({
          name: "billing",
          description: "Billing guidance",
          body: "See references/rates.md.",
        }),
        source: "plugin",
        files: { "references/rates.md": "Rates table", "notes.txt": "Notes" },
      },
    ]);
    expect(await skillReadFromTool(prisma as never, owner, { name: "billing" })).toMatchObject({
      name: "billing",
      files: ["notes.txt", "references/rates.md"],
    });
    expect(prisma.agentSkill.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ select: { id: true, name: true } }),
    );
    expect(prisma.agentSkill.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "plugin-1",
          name: "billing",
          OR: [
            expect.objectContaining({ userId: owner.userId }),
            expect.objectContaining({ organization: expect.any(Object) }),
          ],
        },
      }),
    );
    expect(
      await skillReadFromTool(prisma as never, owner, {
        name: "billing",
        file: "./references/rates.md",
      }),
    ).toEqual({ name: "billing", file: "references/rates.md", content: "Rates table" });
    expect(
      await skillReadFromTool(prisma as never, owner, { name: "billing", file: "../secrets.md" }),
    ).toMatchObject({ error: expect.stringContaining("该技能中没有文件") });

    // Visibility can change between matching a name and fetching the document.
    prisma.agentSkill.findFirst.mockResolvedValueOnce(null);
    expect(await skillReadFromTool(prisma as never, owner, { name: "billing" })).toEqual({
      error: "未找到该技能。",
    });
  });

  it("treats inherited properties as missing skill reference files", async () => {
    const prisma = makePrisma([
      {
        id: "skill-proto",
        spaceId: owner.spaceId,
        userId: owner.userId,
        name: "billing",
        description: "Invoice checklist",
        content: "# Billing",
        source: "user",
        files: { "references/rates.md": "Rates table" },
      },
    ]);
    const file = "toString";
    expect(await skillReadFromTool(prisma as never, owner, { name: "billing", file })).toEqual({
      error: `该技能中没有文件「${file}」。`,
      files: ["references/rates.md"],
    });
  });

  it("preserves extra frontmatter keys on update", async () => {
    const content = buildSkillMd({
      name: "Review PR",
      description: "Review a pull request",
      body: "1. Read the diff.",
      frontmatter: { compatibility: "cursor", "allowed-tools": ["shell"] },
    });
    await skillCreateFromTool(prisma as never, owner, { content });
    await skillUpdateFromTool(prisma as never, owner, {
      name: "Review PR",
      body: "1. Read the diff.\n2. Leave comments.",
    });
    const read = await skillReadFromTool(prisma as never, owner, { name: "Review PR" });
    expect(String(read.content)).toContain("compatibility: cursor");
    expect(String(read.content)).toContain("Leave comments");
  });

  it("renames only via newName, not the name lookup key", async () => {
    const created = await skillCreateFromTool(prisma as never, owner, {
      name: "Original",
      description: "Keep name unless newName",
      body: "body",
    });
    const skillId = String(created.id);
    const mistyped = await skillUpdateFromTool(prisma as never, owner, {
      skillId,
      name: "Should not apply",
      description: "still original name",
    });
    expect(mistyped).toMatchObject({ ok: true, name: "Original" });

    const renamed = await skillUpdateFromTool(prisma as never, owner, {
      skillId,
      newName: "Renamed",
    });
    expect(renamed).toMatchObject({ ok: true, name: "Renamed" });
  });

  it("points routines that mention a renamed skill at its new name", async () => {
    const routine = (id: string, userId: string, spaceId: string, prompt: string) => ({
      id,
      userId,
      spaceId,
      prompt,
    });
    prisma = makePrisma(
      [],
      [
        routine("r1", "user-1", "ws-1", "Run @Original, then @Original tools."),
        routine("r2", "user-1", "ws-2", "Run @Original here."),
        routine("r3", "user-2", "ws-1", "Run @Original here."),
      ],
    );
    const created = await skillCreateFromTool(prisma as never, owner, {
      name: "Original",
      description: "d",
      body: "body",
    });
    await skillCreateFromTool(prisma as never, owner, {
      name: "Original tools",
      description: "d",
      body: "body",
    });
    const publishSpaceChange = vi.fn(async () => undefined);
    await skillUpdateFromTool(
      prisma as never,
      owner,
      { skillId: String(created.id), newName: "Renamed" },
      { publishSpaceChange },
    );
    expect(publishSpaceChange.mock.calls).toEqual([["ws-1", "routines"]]);
    expect(prisma._routines.map((row) => row.prompt)).toEqual([
      "Run @Renamed, then @Original tools.",
      "Run @Original here.",
      "Run @Original here.",
    ]);
  });

  it("edits and deletes the owner's skills that other spaces also use", async () => {
    prisma = makePrisma(
      [
        {
          id: "shared",
          spaceId: "ws-2",
          userId: "user-1",
          allSpaces: true,
          name: "Shared",
          description: "d",
          content: buildSkillMd({ name: "Shared", description: "d", body: "old" }),
          source: "user",
        },
      ],
      [
        { id: "r1", userId: "user-1", spaceId: "ws-1", prompt: "Run @Shared." },
        { id: "r2", userId: "user-1", spaceId: "ws-3", prompt: "Run @Shared." },
      ],
    );
    const publishSpaceChange = vi.fn(async () => undefined);
    const updated = await skillUpdateFromTool(
      prisma as never,
      owner,
      { name: "Shared", newName: "Better", body: "new" },
      { publishSpaceChange },
    );
    expect(updated).toMatchObject({ ok: true, name: "Better" });
    expect(prisma._store[0]?.content).toContain("new");
    expect(prisma._routines.map((row) => row.prompt)).toEqual(["Run @Better.", "Run @Better."]);
    expect(publishSpaceChange.mock.calls).toEqual([
      ["ws-1", "routines"],
      ["ws-3", "routines"],
    ]);

    expect(await skillDeleteFromTool(prisma as never, owner, { name: "Better" })).toMatchObject({
      ok: true,
    });
    expect(prisma._store).toHaveLength(0);
  });

  it("refuses a rename that would clash with a skill in another space it reaches", async () => {
    const skill = (id: string, spaceId: string, name: string, allSpaces: boolean) => ({
      id,
      spaceId,
      userId: "user-1",
      allSpaces,
      name,
      description: "d",
      content: buildSkillMd({ name, description: "d", body: "b" }),
      source: "user",
    });
    prisma = makePrisma([
      skill("shared", "ws-1", "Shared", true),
      skill("local", "ws-2", "Taken", false),
    ]);
    const result = await skillUpdateFromTool(prisma as never, owner, {
      name: "Shared",
      newName: "Taken",
    });
    expect(result).toEqual({
      error: "所选空间中已存在同名技能，请更换名称。",
    });
    expect(prisma._store[0]?.name).toBe("Shared");
  });

  it("keeps a routine prompt edited during the skill rename", async () => {
    const routine = { id: "r1", userId: "user-1", spaceId: "ws-1", prompt: "@Old" };
    prisma = makePrisma([], [routine]);
    const created = await skillCreateFromTool(prisma as never, owner, {
      name: "Old",
      description: "d",
      body: "body",
    });
    const update = prisma.routine.updateMany.getMockImplementation()!;
    prisma.routine.updateMany.mockImplementationOnce((args) => {
      routine.prompt = "Use the instructions in the attachment.";
      return update(args);
    });
    const publishSpaceChange = vi.fn();
    expect(
      await skillUpdateFromTool(
        prisma as never,
        owner,
        { skillId: String(created.id), newName: "New" },
        { publishSpaceChange },
      ),
    ).toMatchObject({ ok: true });
    expect(routine.prompt).toBe("Use the instructions in the attachment.");
    expect(publishSpaceChange).not.toHaveBeenCalled();
  });

  it("leaves routines alone when another rename got there first", async () => {
    prisma = makePrisma([], [{ id: "r1", userId: "user-1", spaceId: "ws-1", prompt: "@Old" }]);
    const created = await skillCreateFromTool(prisma as never, owner, {
      name: "Old",
      description: "d",
      body: "body",
    });
    const publishSpaceChange = vi.fn(async () => undefined);
    // The skill was renamed between this tool's read and its write.
    const [stored] = (await prisma.agentSkill.findMany()) as Array<{ id: string }>;
    await prisma.agentSkill.update({ where: { id: String(stored?.id) }, data: { name: "Other" } });
    prisma.agentSkill.findMany.mockResolvedValueOnce([{ ...stored, name: "Old" }]);
    const result = await skillUpdateFromTool(
      prisma as never,
      owner,
      { skillId: String(created.id), newName: "New" },
      { publishSpaceChange },
    );
    expect(result).toHaveProperty("error");
    expect(prisma._routines[0]?.prompt).toBe("@Old");
    expect(publishSpaceChange).not.toHaveBeenCalled();
  });

  it("leaves routines alone when the skill keeps its name", async () => {
    prisma = makePrisma([], [{ id: "r1", userId: "user-1", spaceId: "ws-1", prompt: "@Keep" }]);
    const created = await skillCreateFromTool(prisma as never, owner, {
      name: "Keep",
      description: "d",
      body: "body",
    });
    await skillUpdateFromTool(prisma as never, owner, {
      skillId: String(created.id),
      description: "new",
    });
    expect(prisma.routine.updateMany).not.toHaveBeenCalled();
  });

  it("scopes list to the owner workspace and injects catalog lines", async () => {
    prisma = makePrisma([
      {
        id: "other-1",
        spaceId: "ws-2",
        userId: "user-2",
        name: "Other workspace skill",
        description: "not visible",
        content: buildSkillMd({
          name: "Other workspace skill",
          description: "not visible",
          body: "x",
        }),
        source: "user",
      },
    ]);
    await skillCreateFromTool(prisma as never, owner, {
      name: "Daily standup",
      description: "Prepare standup notes",
      body: "steps",
    });
    const records = await listAgentSkillRecords(prisma as never, owner);
    expect(records.map((row) => row.name)).toContain("Daily standup");
    expect(records.map((row) => row.name)).not.toContain("Other workspace skill");
    const catalog = formatSkillsCatalogInstruction(records);
    expect(catalog).toContain("- Daily standup: Prepare standup notes");
    expect(catalog).toContain("skill_read");
  });

  it("advertises the personal recipe when a shared name overlaps", async () => {
    prisma = makePrisma([
      { ...owner, id: "personal", name: "Daily review", source: "user" },
      { organizationId: "org-1", id: "shared", name: "daily review", source: "user" },
    ]);

    const records = await listAgentSkillRecords(prisma as never, owner);
    expect(records.filter(({ name }) => name.toLowerCase() === "daily review")).toEqual([
      expect.objectContaining({ id: "personal" }),
    ]);
    expect(await skillReadFromTool(prisma as never, owner, { name: "daily review" })).toMatchObject(
      {
        name: "Daily review",
      },
    );
    expect(await skillReadFromTool(prisma as never, owner, { skillId: "shared" })).toMatchObject({
      name: "daily review",
      readOnly: true,
    });
  });

  it("rejects update/delete for plugin and builtin skills", async () => {
    prisma = makePrisma([
      {
        id: "plugin-1",
        spaceId: owner.spaceId,
        userId: owner.userId,
        name: "Plugin recipe",
        description: "From a plugin",
        content: buildSkillMd({
          name: "Plugin recipe",
          description: "From a plugin",
          body: "do not edit",
        }),
        source: "plugin",
      },
    ]);
    expect(
      await skillUpdateFromTool(prisma as never, owner, {
        name: "Plugin recipe",
        description: "hijack",
      }),
    ).toEqual({ error: "内置技能和插件技能为只读，不能修改或删除。" });
    expect(await skillDeleteFromTool(prisma as never, owner, { name: "Plugin recipe" })).toEqual({
      error: "内置技能和插件技能为只读，不能修改或删除。",
    });
  });

  it("ships builtin skills as valid, readable, read-only SKILL.md records", async () => {
    expect(BUILTIN_AGENT_SKILLS.map((skill) => skill.name)).toContain("方案与变更独立审校");
    for (const skill of BUILTIN_AGENT_SKILLS) {
      const parsed = parseSkillMd(skill.content);
      expect(parsed).toMatchObject({ name: skill.name, description: skill.description });
      // Keep the model index compact.
      if (skill.id === "builtin:office:live-meeting")
        expect(skill.description).toBe(
          "仅在主人手动触发后，根据会议听记和本空间授权资料生成口播摘要与文字卡片",
        );
      else expect(skill.description.length).toBeLessThanOrEqual(30);
    }

    const records = await listAgentSkillRecords(prisma as never, owner);
    const interrogate = records.find((row) => row.name === "方案与变更独立审校");
    expect(interrogate).toMatchObject({
      id: "builtin:office:plan-review",
      source: "builtin",
      readOnly: true,
    });
    expect(formatSkillsCatalogInstruction(records)).not.toContain("- 方案与变更独立审校:");
    expect(formatSkillsCatalogInstruction(records)).toContain("需求澄清与任务拆解");

    const read = await skillReadFromTool(prisma as never, owner, { name: "interrogate" });
    expect(read).toMatchObject({ name: "方案与变更独立审校", source: "builtin", readOnly: true });
    expect(String(read.content)).toContain("禁止修改文件");

    expect(
      await skillCreateFromTool(prisma as never, owner, {
        name: "interrogate",
        description: "shadow the builtin",
        body: "steps",
      }),
    ).toEqual({ error: "已有名为「方案与变更独立审校」的技能。" });
    expect(
      await skillUpdateFromTool(prisma as never, owner, {
        name: "Interrogate",
        description: "hijack",
      }),
    ).toEqual({ error: "内置技能和插件技能为只读，不能修改或删除。" });
    expect(await skillDeleteFromTool(prisma as never, owner, { name: "Interrogate" })).toEqual({
      error: "内置技能和插件技能为只读，不能修改或删除。",
    });
  });

  it.each(["interrogate", " Interrogate "])("preserves a saved skill named %j", async (name) => {
    prisma = makePrisma([
      {
        id: "legacy-1",
        spaceId: owner.spaceId,
        userId: owner.userId,
        name,
        description: "my review recipe",
        content: buildSkillMd({
          name,
          description: "my review recipe",
          body: "my steps",
        }),
        source: "user",
      },
    ]);

    const records = await listAgentSkillRecords(prisma as never, owner);
    expect(records.filter((skill) => skill.name.trim().toLowerCase() === "interrogate")).toEqual([
      expect.objectContaining({ id: "legacy-1", source: "user", readOnly: false }),
    ]);
    expect(await skillReadFromTool(prisma as never, owner, { name: "Interrogate" })).toMatchObject({
      name,
      source: "user",
      readOnly: false,
    });
    expect(await skillReadFromTool(prisma as never, owner, { skillId: "legacy-1" })).toMatchObject({
      name,
      source: "user",
    });
    expect(
      await skillUpdateFromTool(prisma as never, owner, {
        name: "Interrogate",
        description: "still mine",
      }),
    ).toMatchObject({ ok: true });
    expect(await skillDeleteFromTool(prisma as never, owner, { name: "Interrogate" })).toEqual({
      ok: true,
      name: name.trim(),
    });
  });

  it("按名称、稳定编号和旧别名按需读取，归档技能不参与匹配", async () => {
    const archived = ["old-a", "old-b", "old-c"];
    vi.stubEnv("STAGE_A_RUNTIME_INACTIVE_SKILL_IDS", JSON.stringify(archived));
    const client = makePrisma(
      archived.map((id) => ({
        ...owner,
        id,
        name: id,
        source: "user",
        description: "历史技能",
        content: "旧正文",
      })),
    );
    const records = await listAgentSkillRecords(client as never, owner);
    expect(records.map((s) => s.id)).toEqual(BUILTIN_AGENT_SKILLS.map((s) => s.id));
    for (const skill of records) {
      const aliases =
        skill.id === "builtin:office:plan-review"
          ? ["~interrogate", "Interrogate"]
          : skill.id === "builtin:torchling:guide"
            ? ["Torchling", "Rakazo"]
            : [];
      for (const input of [
        { skillId: skill.id },
        ...[skill.name, ...aliases].map((name) => ({ name })),
      ]) {
        expect(await skillReadFromTool(client as never, owner, input)).toMatchObject({
          name: skill.name,
          content: skill.content,
          readOnly: true,
          source: "builtin",
        });
      }
    }
    for (const id of archived)
      expect(await skillReadFromTool(client as never, owner, { skillId: id })).toMatchObject({
        error: "未找到该技能。",
      });
    expect(client.agentSkill.findFirst).not.toHaveBeenCalled();
  });

  it("rejects oversized skill content", async () => {
    const body = "x".repeat(100_001);
    const created = await skillCreateFromTool(prisma as never, owner, {
      name: "Huge",
      description: "too big",
      body,
    });
    expect(created).toMatchObject({ error: expect.stringContaining("不能超过") });
  });

  it("rejects overlong skill names on structured create and rename", async () => {
    const longName = "N".repeat(81);
    expect(
      await skillCreateFromTool(prisma as never, owner, {
        name: longName,
        description: "ok description",
        body: "steps",
      }),
    ).toEqual({ error: "技能名称不能超过 80 个字符。" });

    await skillCreateFromTool(prisma as never, owner, {
      name: "Short",
      description: "ok description",
      body: "steps",
    });
    expect(
      await skillUpdateFromTool(prisma as never, owner, {
        name: "Short",
        newName: longName,
      }),
    ).toEqual({ error: "技能名称不能超过 80 个字符。" });
  });
});

it("拒绝旧编号的写入，同时允许解析到当前只读正文", async () => {
  const client = makePrisma();
  for (const [old, id] of [
    ["builtin:Rakazo", "builtin:torchling:guide"],
    ["builtin:Interrogate", "builtin:office:plan-review"],
  ] as const) {
    const current = await skillReadFromTool(client as never, owner, { skillId: id });
    expect(current).toMatchObject({ readOnly: true, source: "builtin" });
    expect(await skillReadFromTool(client as never, owner, { skillId: old })).toEqual(current);
    expect(
      await skillUpdateFromTool(client as never, owner, { skillId: old, body: "覆盖" }),
    ).toMatchObject({ error: expect.stringContaining("只读") });
    expect(await skillDeleteFromTool(client as never, owner, { skillId: old })).toMatchObject({
      error: expect.stringContaining("只读"),
    });
  }
});

it("同一文本校验覆盖创建、更新和真实运行入口，不伪造配额", async () => {
  const client = makePrisma();
  const run = { id: "run", botId: "bot", taskId: "task" };
  const input = {
    name: "工作复核",
    description: "交付遗漏时",
    body: "检查交付物",
    redSamples: ["漏了证据"],
    practiceInput: "复核交付",
    expectedOutput: "标出证据",
  };
  const saved = await skillCreateFromTool(client as never, owner, {
    name: input.name,
    description: input.description,
    body: input.body,
  });
  expect(saved.ok).toBe(true);
  for (const body of [input.body, "x\n".repeat(130), "node script.mjs"]) {
    const args = { ...input, body };
    for (const result of [
      await skillCreateFromTool(client as never, owner, args, run),
      await skillUpdateFromTool(client as never, owner, args, undefined, run),
    ]) {
      expect(result.error).toBeTruthy();
      expect(result.ok).toBeUndefined();
    }
  }
});

it("resolves uuid:<32hex> and bare 32-hex IDs in skillReadFromTool only within the owner's space", async () => {
  const skillUuid = "6387a6f3-232f-4447-a696-76c14e316601";
  const compactUuid = "uuid:6387a6f3232f4447a69676c14e316601";
  const bareHex = "6387a6f3232f4447a69676c14e316601";
  const content = buildSkillMd({
    name: "W3D个人技能",
    description: "命中特定问题时输出 CHECK-W3D-OK",
    body: "## 操作步骤\n1. 回复 CHECK-W3D-OK",
  });
  const client = makePrisma([
    {
      id: skillUuid,
      spaceId: owner.spaceId,
      userId: owner.userId,
      organizationId: null,
      name: "W3D个人技能",
      description: "命中特定问题时输出 CHECK-W3D-OK",
      content,
      source: "user",
      allSpaces: false,
    },
  ]);

  for (const input of [
    { skillId: compactUuid },
    { skillId: compactUuid.toUpperCase() },
    { skillId: bareHex },
    { name: compactUuid },
    { skillId: skillUuid },
  ]) {
    const res = await skillReadFromTool(client as never, owner, input);
    expect(res).toMatchObject({
      name: "W3D个人技能",
      content: expect.stringContaining("CHECK-W3D-OK"),
    });
  }

  // Cross-tenant / foreign user must never read this personal skill via uuid:<32hex>
  const foreign = await skillReadFromTool(
    client as never,
    { spaceId: "other-space", userId: "other-user" },
    { skillId: compactUuid },
  );
  expect(foreign).toMatchObject({ error: "未找到该技能。" });
});
