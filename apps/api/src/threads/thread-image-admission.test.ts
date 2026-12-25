import { aiRecipient, NO_VISION_BRIDGE_MESSAGE } from "@rakazo/adapters";
import type { Actor, MessageBlock } from "@rakazo/contracts";
import { MODEL_IMAGE_INPUT_ERROR, MODEL_IMAGE_INPUT_UNKNOWN } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertThreadImageInput } from "./thread-image-admission.js";
import type { ThreadTarget } from "./thread-target.js";
import { sendThreadMessage } from "./thread-target.js";

// Exercise the shared production send entrypoint with an owned stored image.
// No model transport or credential material is needed to reject known text-only input.
function fixture(group = false) {
  const model = { modelProvider: "openrouter", modelId: "deepseek/deepseek-v4-pro" };
  const tx = {
    space: { findUnique: vi.fn(async () => null) },
    spaceMember: { findUnique: vi.fn(async () => null) },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    secret: { findFirst: vi.fn().mockResolvedValue({ id: "secret-1", ciphertext: "synthetic" }) },
    $executeRaw: vi.fn(async () => 0),
    $queryRaw: vi.fn().mockResolvedValue([{ id: "group-1" }]),
    chatGroup: {
      findFirst: vi.fn().mockResolvedValue({
        members: [
          { bot: { id: "bot-1", name: "First", color: "blue" } },
          { bot: { id: "bot-2", name: "Second", color: "blue" } },
        ],
      }),
    },
    thread: {
      update: vi.fn(async ({ data }: { data: { nextMessageSeq?: unknown } }) =>
        data.nextMessageSeq ? { nextMessageSeq: 1 } : { nextEventSeq: 1 },
      ),
    },
    artifact: {
      findMany: vi
        .fn()
        .mockResolvedValue([
          { id: "image-1", name: "picture.png", mimeType: "image/png", size: 4 },
        ]),
    },
    bot: { findFirst: vi.fn().mockResolvedValue({ id: "bot-1", ...model }) },
    userModelPreference: { findFirst: vi.fn().mockResolvedValue(null) },
    userModelRoleChoice: { findMany: vi.fn().mockResolvedValue([]) },
    spaceSettingOverride: { findUnique: vi.fn().mockResolvedValue(null) },
    userModelCredential: {
      findFirst: vi.fn().mockResolvedValue({
        id: "credential-1",
        provider: "openrouter",
        secretId: "secret-1",
        supportsImages: false,
      }),
    },
    deploymentSettings: {
      findUnique: vi.fn().mockResolvedValue({
        defaultModelProvider: model.modelProvider,
        defaultModelId: model.modelId,
      }),
    },
    message: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: "message-1", seq: 1 }),
      update: vi.fn(),
    },
    run: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue({ status: "queued", startedAt: null }),
      create: vi.fn().mockResolvedValue({ id: "run-1", taskId: "task-1", status: "queued" }),
    },
    task: { create: vi.fn().mockResolvedValue({ id: "task-1" }) },
    steeringMessage: { create: vi.fn(), findFirst: vi.fn().mockResolvedValue(null) },
    event: {
      create: vi.fn().mockResolvedValue({ seq: 1 }),
      findFirst: vi.fn().mockResolvedValue({ seq: 1, payload: {} }),
    },
  };
  const prisma = {
    ...tx,
    $transaction: vi.fn(async (work: (client: typeof tx) => unknown) => work(tx)),
  } as unknown as PrismaClient;
  const notify = vi.fn().mockResolvedValue(undefined);
  const enqueue = vi.fn().mockResolvedValue(undefined);
  const releaseTakeover = vi.fn().mockResolvedValue(undefined);
  const send = (
    imageAdmission?: Parameters<typeof sendThreadMessage>[0]["imageAdmission"],
    imageHandling: "confirm" | "file" | null = "confirm",
    replyToMessageId?: string,
  ) =>
    sendThreadMessage(
      {
        prisma,
        sandbox: {} as never,
        events: { notify } as never,
        jobs: { enqueue } as never,
        imageAdmission,
      },
      { userId: "user-1", spaceId: "space-1" } as Actor,
      (group
        ? { kind: "group", groupId: "group-1", threadId: "thread-1" }
        : {
            kind: "bot",
            botId: "bot-1",
            threadId: "thread-1",
            bot: { id: "bot-1", ...model, computer: null },
          }) as ThreadTarget,
      {
        text: "Read this picture",
        artifactIds: ["image-1"],
        clientNonce: "image-send-1",
        imageHandling: imageHandling ?? undefined,
        mentions: group ? ["bot-1", "bot-2"] : undefined,
        replyToMessageId,
      } as Parameters<typeof sendThreadMessage>[3],
      releaseTakeover,
    );
  return { tx, send, notify, enqueue, releaseTakeover };
}

describe("current image send admission", () => {
  it("preserves legacy clients that omit image handling", async () => {
    const { tx, send } = fixture();
    await expect(send(undefined, null)).resolves.toMatchObject({ runId: "run-1" });
    expect(tx.message.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          blocks: expect.arrayContaining([
            { kind: "image", artifactId: "image-1", name: "picture.png", mimeType: "image/png" },
          ]),
        }),
      }),
    );
  });
  it("accepts explicit file intent without losing the image artifact", async () => {
    const { tx, send } = fixture();
    await expect(send(undefined, "file")).resolves.toMatchObject({ runId: "run-1" });
    expect(tx.message.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          blocks: expect.arrayContaining([
            {
              kind: "file",
              artifactId: "image-1",
              name: "picture.png",
              mimeType: "image/png",
              size: 4,
            },
          ]),
        }),
      }),
    );
  });

  it.each([false, true])("honors scoped custom image configuration (%s)", async (images) => {
    const { tx, send } = fixture();
    tx.bot.findFirst.mockResolvedValue({
      id: "bot-1",
      modelProvider: "openai-compatible",
      modelId: "custom-model",
    });
    tx.userModelCredential.findFirst.mockResolvedValue({
      id: "credential-1",
      provider: "openai-compatible",
      secretId: "secret-1",
      supportsImages: false,
    });
    const configuration = {
      deployment: null,
      secrets: {
        load: vi.fn(async () =>
          JSON.stringify({
            kind: "openai_compatible",
            baseUrl: "https://model.example.test/v1",
            enabledModelIds: ["custom-model"],
            models: { "custom-model": { images } },
          }),
        ),
      },
    };
    if (images) await expect(send(configuration)).resolves.toMatchObject({ runId: "run-1" });
    else
      await expect(send(configuration)).rejects.toMatchObject({
        code: "CONFLICT",
        message: "This model cannot read images. Choose a model that supports images.",
      });
  });

  it.each([true, false])(
    "uses the Codex account catalog for a live-only model's image input (%s)",
    async (supportsImages) => {
      const { tx, send } = fixture();
      tx.bot.findFirst.mockResolvedValue({
        id: "bot-1",
        modelProvider: "openai-codex",
        modelId: "gpt-6.1-terra",
      });
      tx.userModelCredential.findFirst.mockResolvedValue({
        id: "credential-1",
        provider: "openai-codex",
        secretId: "secret-1",
        defaultModel: "gpt-6.1-terra",
      });
      const configuration = {
        deployment: null,
        secrets: {
          load: vi.fn(async () =>
            JSON.stringify({
              type: "oauth",
              access: "access-token",
              refresh: "refresh-token",
              expires: Date.now() + 3_600_000,
              accountId: "acct-live",
            }),
          ),
        },
        codexCatalog: {
          read: vi.fn(async () => [
            {
              slug: "gpt-6.1-terra",
              reasoningEfforts: [],
              supportsImages,
              supportsFastTier: false,
            },
          ]),
        },
      };
      if (supportsImages) {
        await expect(send(configuration)).resolves.toMatchObject({ runId: "run-1" });
      } else {
        await expect(send(configuration)).rejects.toMatchObject({
          code: "CONFLICT",
          message: "This model cannot read images. Choose a model that supports images.",
        });
      }
      expect(configuration.codexCatalog.read).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({ accountId: "acct-live" }),
        { waitMs: 0 },
      );
    },
  );

  it("never probes a connection the allowlist refuses", async () => {
    vi.stubEnv("RAKAZO_MODEL_PROVIDER_ALLOWLIST", "openrouter");
    try {
      const { tx, send } = fixture();
      tx.bot.findFirst.mockResolvedValue({
        id: "bot-1",
        modelProvider: "openai-codex",
        modelId: "gpt-6.1-terra",
      });
      tx.userModelCredential.findFirst.mockResolvedValue({
        id: "credential-1",
        provider: "openai-codex",
        secretId: "secret-1",
        defaultModel: "gpt-6.1-terra",
      });
      const configuration = {
        deployment: null,
        secrets: { load: vi.fn() },
        codexCatalog: { read: vi.fn() },
      };
      await expect(send(configuration)).resolves.toMatchObject({ runId: "run-1" });
      expect(configuration.codexCatalog.read).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps a bundled Codex model's images when the account omits input modalities", async () => {
    const { tx, send } = fixture();
    tx.bot.findFirst.mockResolvedValue({
      id: "bot-1",
      modelProvider: "openai-codex",
      modelId: "gpt-6.1-sol",
    });
    tx.userModelCredential.findFirst.mockResolvedValue({
      id: "credential-1",
      provider: "openai-codex",
      secretId: "secret-1",
      defaultModel: "gpt-6.1-sol",
    });
    const read = vi.fn(async () => [
      {
        slug: "gpt-6.1-sol",
        reasoningEfforts: [],
        supportsFastTier: false,
      },
    ]);
    await expect(
      send({
        deployment: null,
        secrets: {
          load: vi.fn(async () =>
            JSON.stringify({
              type: "oauth",
              access: "access-token",
              refresh: "refresh-token",
              expires: Date.now() + 3_600_000,
              accountId: "acct-live",
            }),
          ),
        },
        codexCatalog: { read },
      }),
    ).resolves.toMatchObject({ runId: "run-1" });
    expect(read).toHaveBeenCalledWith(
      "user-1",
      expect.objectContaining({ accountId: "acct-live" }),
      { waitMs: 0 },
    );
  });

  it("lets a custom model that never set image input read images", async () => {
    const { tx, send } = fixture();
    tx.bot.findFirst.mockResolvedValue({
      id: "bot-1",
      modelProvider: "openai-compatible",
      modelId: "custom-model",
    });
    tx.userModelCredential.findFirst.mockResolvedValue({
      id: "credential-1",
      provider: "openai-compatible",
      secretId: "secret-1",
      supportsImages: false,
    });
    const configuration = {
      deployment: null,
      secrets: {
        load: vi.fn(async () =>
          JSON.stringify({
            kind: "openai_compatible",
            baseUrl: "https://model.example.test/v1",
            enabledModelIds: ["custom-model"],
          }),
        ),
      },
    };
    await expect(send(configuration)).resolves.toMatchObject({ runId: "run-1" });
  });

  it("follows a listed-only model's own image setting, but never over the catalog", async () => {
    const { tx, send } = fixture();
    const settingsFor = (modelId: string, images: boolean) => ({
      deployment: null,
      secrets: {
        load: vi.fn(async () =>
          JSON.stringify({
            kind: "api_key",
            key: "sk-synthetic",
            models: { [modelId]: { images } },
          }),
        ),
      },
    });
    tx.bot.findFirst.mockResolvedValue({
      id: "bot-1",
      modelProvider: "openrouter",
      modelId: "fixture/future-model",
    });
    await expect(send(settingsFor("fixture/future-model", true))).resolves.toMatchObject({
      runId: "run-1",
    });
    await expect(send(settingsFor("fixture/future-model", false))).rejects.toMatchObject({
      code: "CONFLICT",
      message: "This model cannot read images. Choose a model that supports images.",
    });
    tx.bot.findFirst.mockResolvedValue({
      id: "bot-1",
      modelProvider: "openrouter",
      modelId: "deepseek/deepseek-v4-pro",
    });
    await expect(send(settingsFor("deepseek/deepseek-v4-pro", true))).rejects.toMatchObject({
      code: "CONFLICT",
      message: "This model cannot read images. Choose a model that supports images.",
    });
  });

  it("does not require image support for document attachments", async () => {
    const { tx, send } = fixture();
    tx.artifact.findMany.mockResolvedValue([
      { id: "image-1", name: "notes.txt", mimeType: "text/plain", size: 4 },
    ]);
    await expect(send()).resolves.toMatchObject({ runId: "run-1" });
    expect(tx.bot.findFirst).not.toHaveBeenCalled();
  });

  it("rejects a mixed-capability group atomically", async () => {
    const { tx, send, enqueue } = fixture(true);
    tx.bot.findFirst.mockImplementation(async ({ where }: { where: { id: string } }) => ({
      id: where.id,
      modelProvider: "openrouter",
      modelId: where.id === "bot-1" ? "openai/gpt-4o" : "deepseek/deepseek-v4-pro",
    }));
    await expect(send()).rejects.toMatchObject({ code: "CONFLICT" });
    expect(tx.bot.findFirst).toHaveBeenCalledTimes(2);
    expect(tx.message.create).not.toHaveBeenCalled();
    expect(tx.task.create).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("replays an accepted nonce before validating attachments or current capabilities", async () => {
    const { tx, send } = fixture();
    tx.message.findUnique.mockResolvedValue({
      id: "accepted",
      seq: 7,
      sourceRuns: [{ id: "accepted-run", taskId: "accepted-task", status: "done" }],
    } as never);
    await expect(send()).resolves.toMatchObject({ seq: 7, runId: "accepted-run" });
    expect(tx.artifact.findMany).not.toHaveBeenCalled();
    expect(tx.bot.findFirst).not.toHaveBeenCalled();
    expect(tx.message.create).not.toHaveBeenCalled();
  });

  it("uses a running text-only model even after the bot changes to vision", async () => {
    const { tx, send } = fixture();
    tx.bot.findFirst.mockResolvedValue({
      id: "bot-1",
      modelProvider: "openrouter",
      modelId: "openai/gpt-4o",
    });
    tx.run.findMany.mockResolvedValue([
      {
        id: "active",
        taskId: "task-active",
        status: "running",
        trigger: "user",
        userId: "user-1",
        modelProvider: "openrouter",
        modelId: "deepseek/deepseek-v4-pro",
        modelPinned: false,
      },
    ] as never);
    await expect(send()).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    expect(tx.message.create).not.toHaveBeenCalled();
  });

  it("matches a legacy image default with surrounding whitespace like the executor", async () => {
    const { tx, send } = fixture();
    const stored = " custom-model ";
    tx.bot.findFirst.mockResolvedValue({
      id: "bot-1",
      modelProvider: "openai-compatible",
      modelId: stored,
    });
    tx.userModelPreference.findFirst.mockResolvedValue({
      id: "preference-1",
      modelId: stored,
      isDefault: true,
      thinkingLevel: null,
      updatedAt: new Date(0),
      credential: {
        id: "credential-1",
        userId: "user-1",
        provider: "openai-compatible",
        label: "Custom",
        secretId: "secret-1",
        createdAt: new Date(0),
        updatedAt: new Date(0),
      },
    } as never);
    tx.userModelCredential.findFirst.mockResolvedValue({
      id: "credential-1",
      provider: "openai-compatible",
      secretId: "secret-1",
      supportsImages: true,
    });
    // A running turn compares its stored model id directly with the saved default.
    tx.run.findMany.mockResolvedValue([
      {
        id: "active",
        taskId: "task-active",
        status: "running",
        trigger: "user",
        modelProvider: "openai-compatible",
        modelId: stored,
        modelPinned: false,
      },
    ] as never);
    const configuration = {
      deployment: null,
      secrets: {
        load: vi.fn(async () =>
          JSON.stringify({
            kind: "openai_compatible",
            baseUrl: "https://model.example.test/v1",
            enabledModelIds: ["custom-model"],
          }),
        ),
      },
    };
    await send(configuration);
    expect(tx.message.create).toHaveBeenCalled();
  });

  it("uses a pinned waiting run rather than a vision bot setting", async () => {
    const { tx, send } = fixture();
    tx.message.findMany = vi
      .fn()
      .mockResolvedValue([
        { id: "ask-1", blocks: [{ kind: "ask", text: "Question", status: "pending" }] },
      ]);
    tx.message.findFirst.mockResolvedValue({ id: "ask-1", role: "bot", blocks: [] } as never);
    tx.bot.findFirst.mockResolvedValue({
      id: "bot-1",
      modelProvider: "openrouter",
      modelId: "openai/gpt-4o",
    });
    tx.run.findMany.mockResolvedValue([
      {
        id: "waiting",
        taskId: "task-waiting",
        status: "waiting_input",
        trigger: "routine",
        userId: "user-1",
        modelProvider: "openrouter",
        modelId: "deepseek/deepseek-v4-pro",
        modelPinned: true,
      },
    ] as never);
    await expect(send()).rejects.toMatchObject({ code: "CONFLICT" });
    expect(tx.message.create).not.toHaveBeenCalled();
  });

  it("uses a quoted waiting question's pinned run although newer messages follow it", async () => {
    const { tx, send } = fixture();
    const question = { kind: "ask", text: "Question", status: "pending" };
    tx.message.findMany = vi.fn().mockResolvedValue([{ id: "ask-1", blocks: [question] }]);
    tx.message.findFirst.mockImplementation((async ({ where }: { where: { id?: string } }) =>
      where.id === "ask-1"
        ? { id: "ask-1", role: "bot", botId: "bot-1", runId: "waiting", blocks: [question] }
        : {
            id: "newer",
            seq: 9,
            role: "user",
            runId: null,
            blocks: [{ kind: "text", text: "Something else" }],
          }) as never);
    tx.bot.findFirst.mockResolvedValue({
      id: "bot-1",
      modelProvider: "openrouter",
      modelId: "openai/gpt-4o",
    });
    tx.run.findMany.mockResolvedValue([
      {
        id: "waiting",
        taskId: "task-waiting",
        status: "waiting_input",
        trigger: "routine",
        userId: "user-1",
        modelProvider: "openrouter",
        modelId: "deepseek/deepseek-v4-pro",
        modelPinned: true,
      },
    ] as never);
    // The quote makes the text answer the question, so its text-only run decides admission.
    await expect(send(undefined, "confirm", "ask-1")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(tx.message.create).not.toHaveBeenCalled();
  });

  it("does not use an obsolete waiting pin when the actual send starts a new turn", async () => {
    const { tx, send } = fixture();
    tx.bot.findFirst.mockResolvedValue({
      id: "bot-1",
      modelProvider: "openrouter",
      modelId: "openai/gpt-4o",
    });
    tx.run.findMany
      .mockResolvedValueOnce([
        {
          id: "obsolete",
          taskId: "obsolete-task",
          status: "waiting_input",
          userId: "user-1",
          trigger: "routine",
          modelProvider: "openrouter",
          modelId: "deepseek/deepseek-v4-pro",
          modelPinned: true,
        },
      ] as never)
      .mockResolvedValue([]);
    tx.run.findFirst = vi.fn().mockResolvedValue(null);
    await expect(send()).resolves.toMatchObject({ runId: "run-1" });
  });
  it("offers honest configuration confirmation for an unknown effective text-only transport", async () => {
    const { tx, send } = fixture();
    tx.bot.findFirst.mockResolvedValue({
      id: "bot-1",
      modelProvider: "openrouter",
      modelId: "fixture/future-model",
    });
    await expect(send()).rejects.toMatchObject({
      code: "CONFLICT",
      message: "Image input is not configured for this model.",
    });
  });
  it("follows the member's main model when the bot has none", async () => {
    const { tx, send } = fixture();
    tx.bot.findFirst.mockResolvedValue({ id: "bot-1", modelProvider: null, modelId: null });
    // The deployment default can see images; the main model chosen by the member cannot.
    tx.deploymentSettings.findUnique.mockResolvedValue({
      defaultModelProvider: "openrouter",
      defaultModelId: "openai/gpt-4o",
    });
    tx.userModelRoleChoice.findMany.mockResolvedValue([
      {
        position: 0,
        provider: "openrouter",
        modelId: "deepseek/deepseek-v4-pro",
        thinkingLevel: null,
      },
    ]);
    await expect(send()).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    expect(tx.message.create).not.toHaveBeenCalled();
  });

  it("rejects a known text-only effective model before persisting or waking work", async () => {
    const { tx, send, notify, enqueue, releaseTakeover } = fixture();
    await expect(send()).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    expect(tx.message.create).not.toHaveBeenCalled();
    expect(tx.thread.update).not.toHaveBeenCalled();
    expect(tx.task.create).not.toHaveBeenCalled();
    expect(tx.run.create).not.toHaveBeenCalled();
    expect(tx.steeringMessage.create).not.toHaveBeenCalled();
    expect(tx.event.create).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
    expect(releaseTakeover).not.toHaveBeenCalled();
  });
});

const actor = { userId: "member", spaceId: "space" } as Actor;
const image = [{ kind: "image" }] as MessageBlock[];

function organizationModel(supportsImages: boolean | null) {
  return {
    bot: {
      findFirst: async () => ({ modelProvider: null, modelId: null, thinkingLevel: null }),
    },
    spaceMember: {
      findUnique: async () => ({
        organizationModelConnectionId: "shared",
        organizationModelProvider: "openai-compatible",
        organizationModelId: "fixture-vision-model",
      }),
    },
    organizationModelConnection: {
      findFirst: vi.fn(async () => ({ secretId: "fixture", ciphertext: "sealed", supportsImages })),
    },
    deploymentSettings: { findUnique: async () => null },
  };
}

it("uses the organization image setting without runtime configuration", async () => {
  const prisma = organizationModel(true);
  await expect(
    assertThreadImageInput(prisma as unknown as PrismaClient, actor, "bot", image),
  ).resolves.toBeUndefined();
  expect(prisma.organizationModelConnection.findFirst).toHaveBeenCalledOnce();
});

it("uses the selected connection's per-model image setting when secrets are available", async () => {
  const prisma = organizationModel(true);
  await expect(
    assertThreadImageInput(prisma as unknown as PrismaClient, actor, "bot", image, undefined, {
      deployment: null,
      secrets: {
        load: async () =>
          JSON.stringify({
            kind: "openai_compatible",
            baseUrl: "https://models.example.test",
            apiKey: "fixture-key",
            models: { "fixture-vision-model": { images: false } },
          }),
      },
    }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
});

it("reports unknown image capability when the selected organization key cannot be read", async () => {
  const prisma = organizationModel(null);
  await expect(
    assertThreadImageInput(prisma as unknown as PrismaClient, actor, "bot", image, undefined, {
      deployment: null,
      secrets: { load: vi.fn().mockRejectedValue(new Error("fixture key unavailable")) },
    }),
  ).rejects.toMatchObject({
    code: "CONFLICT",
    message: MODEL_IMAGE_INPUT_UNKNOWN,
  });
});

describe("enterprise image admission with vision bridge", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function enterprisePrisma(options: {
    manual: boolean;
    mainModel?: { id: string; provider: string; modelId: string; supportsImages?: boolean };
    visionModels: Array<{
      id: string;
      label: string;
      provider: string;
      modelId: string;
      role?: string;
      position?: number;
      supportsImages: boolean;
    }>;
    consented?: boolean;
    onBypassToggle?: (bypass: string) => void;
  }) {
    const main = options.mainModel ?? {
      id: "conn-text-only",
      provider: "openai-compatible",
      modelId: "deepseek-v3",
      supportsImages: false,
    };
    const allowedRecipient = aiRecipient({
      provider: "openai-compatible",
      baseUrl: "https://vision.example.test/v1",
      use: "model",
    });
    const tx = {
      bot: {
        findFirst: vi.fn(async () => ({
          modelProvider: null,
          modelId: null,
          modelCredentialId: null,
          thinkingLevel: null,
        })),
      },
      deploymentSettings: { findUnique: vi.fn(async () => null) },
      organization: { findFirst: vi.fn(async () => ({ id: "org-enterprise" })) },
      aiDataConsent: {
        findFirst: vi.fn(async ({ where }: { where: { recipientKey: string } }) =>
          options.consented !== false && where.recipientKey === allowedRecipient?.key
            ? { recipientKey: where.recipientKey }
            : null,
        ),
      },
      $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join("?");
        if (sql.includes("set_config('app.rls_bypass'")) {
          if (sql.includes("'on'")) options.onBypassToggle?.("on");
          else options.onBypassToggle?.(String(values[0] ?? "off"));
          return [];
        }
        if (sql.includes("current_setting('app.rls_bypass'")) {
          return [{ bypass: "off", key: "", login: "rakazo_app" }];
        }
        if (sql.includes("platform_reply_models")) {
          return [
            {
              id: main.id,
              provider: main.provider,
              modelId: main.modelId,
              manual: options.manual,
            },
          ];
        }
        if (
          sql.includes('SELECT r.id, r."organizationId"') ||
          sql.includes("available_router_models")
        ) {
          return options.visionModels;
        }
        if (sql.includes("bot_access_workspace")) {
          return [{ space: "space" }];
        }
        if (sql.includes("enterprise_role_models_with_access")) {
          const visionMatch = options.visionModels.find((m) => values.includes(m.modelId));
          if (visionMatch) {
            return [
              {
                ciphertext: "cipher-vision",
                secretId: "sec-vision",
                supportsImages: visionMatch.supportsImages,
              },
            ];
          }
          return [
            {
              ciphertext: "cipher-text",
              secretId: "sec-text",
              supportsImages: main.supportsImages ?? false,
            },
          ];
        }
        return [];
      }),
    };
    return tx as unknown as PrismaClient;
  }

  const enterpriseConfig = {
    deployment: null,
    secrets: {
      load: vi.fn(async (_cipher: string, secretId: string) =>
        JSON.stringify({
          kind: "openai_compatible",
          baseUrl: "https://vision.example.test/v1",
          apiKey: "sk-enterprise-key-1234567890",
          models:
            secretId === "sec-vision"
              ? { "qwen3.5-plus": { images: true } }
              : { "deepseek-v3": { images: false } },
        }),
      ),
    },
  };

  it.each([true, false])(
    "admits image send for text-only main model (manual=%s) when enterprise vision bridge is authorized",
    async (manual) => {
      vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
      vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org-enterprise");
      const prisma = enterprisePrisma({
        manual,
        visionModels: [
          {
            id: "conn-vision",
            label: "Qwen Vision",
            provider: "openai-compatible",
            modelId: "qwen3.5-plus",
            supportsImages: true,
          },
        ],
      });
      await expect(
        runAsTenant(actor, () =>
          assertThreadImageInput(prisma, actor, "bot", image, undefined, enterpriseConfig),
        ),
      ).resolves.toBeUndefined();
    },
  );

  it("returns gentle Chinese 409 conflict (not English MODEL_IMAGE_INPUT_ERROR, not 500) when pool has no vision model", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org-enterprise");
    const prisma = enterprisePrisma({ manual: true, visionModels: [] });
    let caught: unknown;
    try {
      await runAsTenant(actor, () =>
        assertThreadImageInput(prisma, actor, "bot", image, undefined, enterpriseConfig),
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      code: "CONFLICT",
      status: 409,
      message: NO_VISION_BRIDGE_MESSAGE,
    });
    expect((caught as Error).message).not.toBe(MODEL_IMAGE_INPUT_ERROR);
  });

  it("returns gentle Chinese 409 conflict when enterprise vision model lacks member consent", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org-enterprise");
    const prisma = enterprisePrisma({
      manual: false,
      consented: false,
      visionModels: [
        {
          id: "conn-vision",
          label: "Qwen Vision",
          provider: "openai-compatible",
          modelId: "qwen3.5-plus",
          supportsImages: true,
        },
      ],
    });
    await expect(
      runAsTenant(actor, () =>
        assertThreadImageInput(prisma, actor, "bot", image, undefined, enterpriseConfig),
      ),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      status: 409,
      message: NO_VISION_BRIDGE_MESSAGE,
    });
  });

  it("toggles RLS bypass inside interactive tx and admits mimo-v2.6-flash (supportsImages=false) via computer-role vision bridge", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org-enterprise");
    const toggles: string[] = [];
    const prisma = enterprisePrisma({
      manual: false,
      mainModel: {
        id: "reply_mimo",
        provider: "xiaomi",
        modelId: "mimo-v2.6-flash",
        supportsImages: false,
      },
      visionModels: [
        {
          id: "cmy05vmng0000v522d0kjht86",
          label: "qwen4-35b-a3b",
          provider: "openai-compatible",
          modelId: "qwen4-35b-a3b",
          role: "computer",
          position: 0,
          supportsImages: true,
        },
      ],
      onBypassToggle: (state) => toggles.push(state),
    });
    const daqingConfig = {
      deployment: null,
      secrets: {
        load: vi.fn(async (_cipher: string, secretId: string) =>
          secretId === "sec-vision"
            ? JSON.stringify({
                kind: "openai_compatible",
                baseUrl: "https://vision.example.test/v1",
                apiKey: "sk-dashscope-test",
                enterprise: { supportsImages: true },
              })
            : JSON.stringify({
                kind: "api_key",
                key: "sk-xiaomi-test",
                enterprise: { supportsImages: false },
              }),
        ),
      },
    };
    await expect(
      runAsTenant(actor, () =>
        assertThreadImageInput(prisma, actor, "bot", image, undefined, daqingConfig),
      ),
    ).resolves.toBeUndefined();
    expect(toggles).toContain("on");
    expect(toggles.at(-1)).toBe("off");
  });

  it("admits Daqing org_yansheng_prod image send inside a real Prisma 7 interactive tx (where tx.$transaction is a function) and still blocks unauthorized/non-vision pools", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org_yansheng_prod");

    const PRISMA_TRANSACTION_SCOPE = Symbol.for("prisma.client.transaction.scope_context");
    const daqingActor = {
      userId: "b3baa00e-4c26-44f5-a785-154069d33727",
      spaceId: "c0d4e62c-8f63-4b38-ab98-aea1949fae3c",
      email: "yi@yansheng.test",
      isDeploymentOwner: false,
    };
    const dashscopeBaseUrl = "https://dashscope.aliyuncs.com/compatible-mode/v1";
    const dashscopeRecipient = aiRecipient({
      provider: "openai-compatible",
      baseUrl: dashscopeBaseUrl,
      use: "model",
    });

    const makeDaqingPrisma7Tx = (opts: {
      consented: boolean;
      computerSupportsImages: boolean;
      computerEnabled?: boolean;
      crossTenantBotAccess?: boolean;
    }) => {
      let rlsBypass = "off";
      const toggles: string[] = [];
      const tx: Record<string | symbol, unknown> = {
        // Real Prisma 7 interactive tx client keeps $transaction for nested savepoints
        // and carries the nested scope symbol while omitting $connect/$disconnect.
        $transaction: vi.fn(),
        $executeRaw: vi.fn(async () => 0),
        [PRISMA_TRANSACTION_SCOPE]: {
          kind: "nested",
          txId: "tx-daqing-w3i",
          scopeId: "scope-w3i",
          scopeState: { stack: [] },
        },
        bot: {
          findFirst: vi.fn(async () => ({
            modelProvider: null,
            modelId: null,
            modelCredentialId: null,
            thinkingLevel: null,
          })),
        },
        deploymentSettings: { findUnique: vi.fn(async () => null) },
        organization: { findFirst: vi.fn(async () => ({ id: "org_yansheng_prod" })) },
        aiDataConsent: {
          findFirst: vi.fn(async ({ where }: { where: { recipientKey: string } }) =>
            opts.consented && where.recipientKey === dashscopeRecipient?.key
              ? { recipientKey: where.recipientKey }
              : null,
          ),
        },
        $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
          const sql = strings.join("?");
          if (sql.includes("current_setting('app.rls_bypass'")) {
            return [{ bypass: rlsBypass, key: "", login: "rakazo_app" }];
          }
          if (sql.includes("set_config('app.rls_bypass'")) {
            rlsBypass = sql.includes("'on'") ? "on" : String(values[0] ?? "off");
            toggles.push(rlsBypass);
            return [];
          }
          if (sql.includes("platform_reply_models")) {
            return [
              {
                id: "reply_mimo_prod",
                provider: "xiaomi",
                modelId: "mimo-v2.6-flash",
                manual: false,
              },
            ];
          }
          if (sql.includes('SELECT r.id, r."organizationId"')) {
            return [
              ...(opts.computerEnabled === false
                ? []
                : [
                    {
                      id: "cmy05vmng0000v522d0kjht86",
                      organizationId: "org_yansheng_prod",
                      label: "qwen4-35b-a3b",
                      provider: "openai-compatible",
                      modelId: "qwen4-35b-a3b",
                      role: "computer",
                      position: 0,
                      supportsImages: opts.computerSupportsImages,
                    },
                  ]),
              {
                id: "pool_32cd86e5-8845-4ebd-bf29-152afac1bdda",
                organizationId: "org_yansheng_prod",
                label: "mimo-v2.6-flash",
                provider: "xiaomi",
                modelId: "mimo-v2.6-flash",
                role: "main",
                position: 0,
                supportsImages: false,
              },
            ];
          }
          if (sql.includes("bot_access_workspace")) {
            return opts.crossTenantBotAccess ? [{ space: null }] : [{ space: daqingActor.spaceId }];
          }
          if (sql.includes("public.organization_model_connections")) {
            // Mirror Daqing PostgreSQL RLS policy `organization_model_connections_system`:
            // without app.rls_bypass='on', the join yields 0 rows!
            if (rlsBypass !== "on") return [];
            if (
              values.includes("openai-compatible") &&
              values.includes("qwen4-35b-a3b") &&
              values.includes("computer:cmy05vmng0000v522d0kjht86")
            ) {
              return [
                {
                  ciphertext: "cipher-qwen",
                  secretId: "sec-qwen",
                  supportsImages: opts.computerSupportsImages,
                },
              ];
            }
            if (values.includes("xiaomi") && values.includes("mimo-v2.6-flash")) {
              return [
                {
                  ciphertext: "cipher-mimo",
                  secretId: "sec-mimo",
                  supportsImages: false,
                },
              ];
            }
            return [];
          }
          return [];
        }),
      };
      return { tx: tx as unknown as PrismaClient, toggles };
    };

    const daqingConfig = {
      deployment: null,
      secrets: {
        load: vi.fn(async (_cipher: string, secretId: string) =>
          secretId === "sec-qwen"
            ? JSON.stringify({
                kind: "openai_compatible",
                baseUrl: dashscopeBaseUrl,
                apiKey: "sk-dashscope-test-key",
                visionModelIds: ["qwen4-35b-a3b"],
                enabledModelIds: ["qwen4-35b-a3b"],
                enterprise: {
                  supportsImages: true,
                  sku: "qwen4-35b-a3b",
                  priceCny: { inputPerMillion: 0.4, outputPerMillion: 2.4 },
                  priceVersion: "5",
                },
              })
            : "sk-xiaomi-raw-key",
        ),
      },
    };

    // 1. Authorized Daqing pool: must toggle RLS bypass inside Prisma 7 tx and admit image (0 409)
    const happy = makeDaqingPrisma7Tx({ consented: true, computerSupportsImages: true });
    await expect(
      runAsTenant(daqingActor, () =>
        assertThreadImageInput(
          happy.tx,
          daqingActor,
          "c187a5f1-0220-41f2-a564-3f547d33e23c",
          image,
          undefined,
          daqingConfig,
        ),
      ),
    ).resolves.toBeUndefined();
    expect(happy.toggles).toEqual(["on", "off", "on", "off"]);

    // 2. Unconsented member: still rejected with 409
    const noConsent = makeDaqingPrisma7Tx({ consented: false, computerSupportsImages: true });
    await expect(
      runAsTenant(daqingActor, () =>
        assertThreadImageInput(
          noConsent.tx,
          daqingActor,
          "c187a5f1-0220-41f2-a564-3f547d33e23c",
          image,
          undefined,
          daqingConfig,
        ),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", status: 409, message: NO_VISION_BRIDGE_MESSAGE });

    // 3. Disabled computer vision model: still rejected with 409
    const disabled = makeDaqingPrisma7Tx({
      consented: true,
      computerSupportsImages: true,
      computerEnabled: false,
    });
    await expect(
      runAsTenant(daqingActor, () =>
        assertThreadImageInput(
          disabled.tx,
          daqingActor,
          "c187a5f1-0220-41f2-a564-3f547d33e23c",
          image,
          undefined,
          daqingConfig,
        ),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", status: 409, message: NO_VISION_BRIDGE_MESSAGE });

    // 4. Non-vision computer connection: still rejected with 409
    const nonVision = makeDaqingPrisma7Tx({ consented: true, computerSupportsImages: false });
    await expect(
      runAsTenant(daqingActor, () =>
        assertThreadImageInput(
          nonVision.tx,
          daqingActor,
          "c187a5f1-0220-41f2-a564-3f547d33e23c",
          image,
          undefined,
          daqingConfig,
        ),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", status: 409, message: NO_VISION_BRIDGE_MESSAGE });

    // 5. Cross-tenant / unauthorized bot workspace: still rejected with 409
    const crossTenant = makeDaqingPrisma7Tx({
      consented: true,
      computerSupportsImages: true,
      crossTenantBotAccess: true,
    });
    await expect(
      runAsTenant(daqingActor, () =>
        assertThreadImageInput(
          crossTenant.tx,
          daqingActor,
          "c187a5f1-0220-41f2-a564-3f547d33e23c",
          image,
          undefined,
          daqingConfig,
        ),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", status: 409, message: NO_VISION_BRIDGE_MESSAGE });
  });
});
