import { defaultPosition, findBotTemplate } from "@rakazo/core";
import type { Pool, PrismaClient } from "@rakazo/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  boundTorchSkills: vi.fn(async () => []),
  companyChatModel: vi.fn(async () => null),
  effectiveTaskRoles: vi.fn(async () => []),
  taskRoleStandards: vi.fn(async () => ({ standard: null, charter: null })),
  privatePosition: vi.fn(async () => undefined as unknown),
  loadEffectivePositionSix: vi.fn(),
  transact: vi.fn(async (_pool: unknown, _scope: unknown, fn: (tx: unknown) => Promise<unknown>) =>
    fn({}),
  ),
}));

vi.mock("@rakazo/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@rakazo/db")>();
  return {
    ...actual,
    boundTorchSkills: mocks.boundTorchSkills,
    companyChatModel: mocks.companyChatModel,
    effectiveTaskRoles: mocks.effectiveTaskRoles,
    taskRoleStandards: mocks.taskRoleStandards,
    privatePosition: mocks.privatePosition,
  };
});

vi.mock("@rakazo/db/stage-a", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@rakazo/db/stage-a")>();
  return {
    ...actual,
    loadEffectivePositionSix: mocks.loadEffectivePositionSix,
  };
});

vi.mock("../../torchling/stage-a-composition/status.js", () => ({
  transact: mocks.transact,
}));

import { cognition } from "./runtime.js";

describe("torchling workbench runtime cognition", () => {
  const scope = { org: "org-1", userId: "user-1", spaceId: "space-1", botId: "bot-main" };

  function mockDb(bot: {
    name: string;
    description: string;
    instructions: string;
    modelId: string | null;
    disabledBuiltinTools: string[];
  }) {
    return {
      bot: {
        findFirstOrThrow: vi.fn(async () => bot),
      },
      memoryDocument: {
        findMany: vi.fn(async () => []),
      },
      $queryRaw: vi.fn(async () => []),
    } as unknown as PrismaClient;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.privatePosition.mockResolvedValue(undefined);
  });

  it("returns full read-only D2 fields for private main Bot (ROLE-001) and suppresses legacy template text from persona", async () => {
    const legacyTemplate = findBotTemplate("BOT-001")!.instructions;
    const pos = defaultPosition("ROLE-001");
    mocks.loadEffectivePositionSix.mockResolvedValue({
      post: undefined,
      role: "ROLE-001",
      main: true,
      revision: 1,
      skills: [],
      before: {
        six: [
          pos.positioning,
          pos.responsibilities,
          pos.boundaries,
          pos.acceptanceCriteria,
          [],
          "",
        ],
        contentDigest: "digest-role-001",
      },
    });

    const result = await cognition(
      mockDb({
        name: "Torchling · xwt",
        description: "",
        instructions: legacyTemplate,
        modelId: null,
        disabledBuiltinTools: [],
      }),
      scope,
      true,
      false,
      { pool: {} as Pool, threadId: "thread-1" },
    );

    expect(mocks.loadEffectivePositionSix).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ botId: "bot-main", channel: "native" }),
      expect.objectContaining({ runtime: true }),
    );
    expect(result.persona).toBeNull();
    expect(result.roles).toEqual([
      expect.objectContaining({
        name: "私人主助手 · 标准岗位",
        roleId: "ROLE-001",
        fields: [
          pos.positioning,
          pos.responsibilities.join("\n"),
          pos.boundaries.join("\n"),
          pos.acceptanceCriteria.join("\n"),
          "",
          "",
        ],
      }),
    ]);
  });

  it("prefers verified privatePosition snapshot when a private Bot has an explicit personal appointment", async () => {
    const pos = defaultPosition();
    mocks.loadEffectivePositionSix.mockResolvedValue({
      post: undefined,
      role: undefined,
      main: false,
      revision: 0,
      skills: [],
      before: {
        six: [
          pos.positioning,
          pos.responsibilities,
          pos.boundaries,
          pos.acceptanceCriteria,
          [],
          "",
        ],
        contentDigest: "digest-default",
      },
    });
    mocks.privatePosition.mockResolvedValue({
      key: "personal/p1",
      revision: 3,
      job: { id: "J05", name: "内容与文档专员" },
      content: {
        six: [
          "内容与文档专员 · 负责正式方案与纪要起草",
          ["整理结构", "核对事实与引用"],
          ["不得编造数据"],
          ["内容准确完整"],
          [],
          "",
        ],
        contentDigest: "digest-j05",
      },
    });

    const result = await cognition(
      mockDb({
        name: "文档助手",
        description: "整理会议纪要",
        instructions: "汇报先说结论",
        modelId: null,
        disabledBuiltinTools: [],
      }),
      { ...scope, botId: "bot-doc" },
      true,
      false,
      { pool: {} as Pool, threadId: "thread-2" },
    );

    expect(result.positionRevision).toBe(3);
    expect(result.roles[0]).toMatchObject({
      name: "内容与文档专员 · 个人已任岗位",
      roleId: "J05",
      revision: 3,
      fields: [
        "内容与文档专员 · 负责正式方案与纪要起草",
        "整理结构\n核对事实与引用",
        "不得编造数据",
        "内容准确完整",
        "",
        "",
      ],
    });
  });
});
