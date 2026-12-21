import type { Space, SpaceNavigation } from "@rakazo/contracts";
import { setSpaceSettingOverride } from "@rakazo/db";
import { expect, it } from "vitest";
import { asSystem } from "../system-db.js";
import type { AuthorizationContext } from "./authorization.test.js";
import type {
  Actor,
  Bot,
  ModelCredential,
  ModelRoleSettings,
} from "./authorization.test-support.js";
import {
  botInput,
  expectDenied,
  raw,
  routineInput,
  rpc,
  signup,
} from "./authorization.test-support.js";
export function spacesCases(get: () => AuthorizationContext) {
  it("keeps space data and computers behind the selected space boundary", async () => {
    const { app, handles, stamp } = get();
    const cookie = await signup(app, `spaces-${stamp}@rakazo.test`, "Space Owner");
    const original = await rpc<Actor>(app, cookie, "me");
    const originalBot = await rpc<Bot>(app, cookie, "bots/create", botInput("Open source"));
    const support = await rpc<Space>(app, cookie, "spaces/create", {
      name: "Customer support",
    });
    const storedSpaces = await handles.prisma.space.findMany({
      where: { id: { in: [original.spaceId, support.id] } },
      select: { id: true, organizationId: true },
    });
    expect(new Set(storedSpaces.map((space) => space.organizationId))).toEqual(
      new Set([original.spaceId]),
    );
    const otherOrganizationId = `spaces-other-org-${stamp}`;
    const otherWorkspaceId = `spaces-other-workspace-${stamp}`;
    await handles.prisma.$transaction([
      handles.prisma.organization.create({
        data: {
          id: otherOrganizationId,
          name: "Other company",
          slug: otherOrganizationId,
          createdAt: new Date(),
        },
      }),
      handles.prisma.member.create({
        data: {
          id: `spaces-other-member-${stamp}`,
          organizationId: otherOrganizationId,
          userId: original.userId,
          role: "owner",
          createdAt: new Date(),
        },
      }),
      handles.prisma.space.create({
        data: {
          id: otherWorkspaceId,
          organizationId: otherOrganizationId,
          name: "Other company space",
        },
      }),
      handles.prisma.spaceMember.create({
        data: {
          id: `spaces-other-space-member-${stamp}`,
          spaceId: otherWorkspaceId,
          organizationId: otherOrganizationId,
          userId: original.userId,
          role: "owner",
          createdAt: new Date(),
        },
      }),
    ]);

    // Owning a target in a different organization does not authorize a rename
    // from the active organization.
    await expect(
      raw(app, cookie, "spaces/rename", { spaceId: otherWorkspaceId, name: "Wrong organization" }),
    ).resolves.toMatchObject({ status: 404 });
    await expect(
      handles.prisma.space.findUniqueOrThrow({
        where: { id: otherWorkspaceId },
        select: { name: true },
      }),
    ).resolves.toEqual({ name: "Other company space" });

    const supportMe = await rpc<Actor>(app, cookie, "me", {}, support.id);
    expect(supportMe.spaceId).toBe(support.id);
    const supportBot = await rpc<Bot>(app, cookie, "bots/create", botInput("Support"), support.id);

    expect(await rpc<Array<{ id: string }>>(app, cookie, "bots/list")).toEqual([
      expect.objectContaining({ id: originalBot.id }),
    ]);
    expect(await rpc<Array<{ id: string }>>(app, cookie, "bots/list", {}, support.id)).toEqual([
      expect.objectContaining({ id: supportBot.id }),
    ]);
    await expectDenied(app, cookie, "bots/get", { botId: supportBot.id });
    await expectDenied(app, cookie, "bots/get", { botId: originalBot.id }, support.id);

    const navigation = await rpc<SpaceNavigation>(app, cookie, "spaces/list");
    expect(navigation.current).toEqual(
      expect.objectContaining({
        id: original.spaceId,
        bots: [expect.objectContaining({ id: originalBot.id })],
      }),
    );
    expect(navigation.spaces).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: original.spaceId,
          bots: [expect.objectContaining({ id: originalBot.id, notifyOnFinish: false })],
        }),
        expect.objectContaining({
          id: support.id,
          name: "Customer support",
          bots: [expect.objectContaining({ id: supportBot.id, notifyOnFinish: false })],
        }),
      ]),
    );
    expect(navigation.spaces).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: otherWorkspaceId })]),
    );
    const supportNavigation = await rpc<SpaceNavigation>(
      app,
      cookie,
      "spaces/list",
      {},
      support.id,
    );
    expect(supportNavigation.current).toEqual(
      expect.objectContaining({
        id: support.id,
        bots: [expect.objectContaining({ id: supportBot.id })],
      }),
    );
    const otherOrganizationNavigation = await rpc<SpaceNavigation>(
      app,
      cookie,
      "spaces/list",
      {},
      otherWorkspaceId,
    );
    expect(otherOrganizationNavigation.spaces.map((space) => space.id)).toEqual([otherWorkspaceId]);

    const storedBots = await asSystem(handles.prisma).bot.findMany({
      where: { id: { in: [originalBot.id, supportBot.id] } },
      select: { id: true, spaceId: true, computerId: true },
    });
    const storedOriginal = storedBots.find((bot) => bot.id === originalBot.id);
    const storedSupport = storedBots.find((bot) => bot.id === supportBot.id);
    expect(storedOriginal?.spaceId).toBe(original.spaceId);
    expect(storedSupport?.spaceId).toBe(support.id);
    expect(storedOriginal?.computerId).not.toBe(storedSupport?.computerId);

    const intruder = await signup(app, `spaces-intruder-${stamp}@rakazo.test`, "Intruder");
    await expectDenied(app, intruder, "bots/list", {}, support.id);
  });

  it("enforces the space limit across concurrent creation requests", async () => {
    const { app, handles, stamp } = get();
    const cookie = await signup(app, `space-limit-${stamp}@rakazo.test`, "Space Limit");
    const actor = await rpc<Actor>(app, cookie, "me");
    const currentSpace = await handles.prisma.space.findUniqueOrThrow({
      where: { id: actor.spaceId },
      select: { organizationId: true },
    });
    const extraSpaces = Array.from({ length: 30 }, (_, index) => ({
      id: `limit-space-${stamp}-${index}`,
      organizationId: currentSpace.organizationId,
      name: `Limit space ${index}`,
      createdAt: new Date(),
    }));
    await handles.prisma.space.createMany({ data: extraSpaces });
    await handles.prisma.spaceMember.createMany({
      data: extraSpaces.map((space, index) => ({
        id: `limit-member-${stamp}-${index}`,
        spaceId: space.id,
        organizationId: space.organizationId,
        userId: actor.userId,
        createdAt: space.createdAt,
      })),
    });

    const results = await Promise.allSettled([
      rpc<Space>(app, cookie, "spaces/create", { name: "Concurrent A" }),
      rpc<Space>(app, cookie, "spaces/create", { name: "Concurrent B" }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    await expect(
      handles.prisma.spaceMember.count({
        where: { userId: actor.userId, organizationId: currentSpace.organizationId },
      }),
    ).resolves.toBe(32);
  });

  it("reuses provider credentials and selections in a new Space", async () => {
    const { app, db, stamp } = get();
    const cookie = await signup(app, `space-provider-copy-${stamp}@rakazo.test`, "Provider Copy");
    const actor = await rpc<Actor>(app, cookie, "me");
    const model = await rpc<ModelCredential>(app, cookie, "models/connect", {
      provider: "copy-provider",
      apiKey: "fake-copy-model-key",
      label: "Copy provider",
      modelId: "copy/model",
    });
    const voice = await rpc<{ id: string; voiceId: string }>(app, cookie, "voice/connect", {
      provider: "scripted",
      apiKey: "fake-copy-voice-key",
    });

    const created = await rpc<Space>(app, cookie, "spaces/create", { name: "Copied defaults" });
    const [modelPreference, voicePreference] = await Promise.all([
      db.userModelPreference.findUnique({
        where: { userId_credentialId: { userId: actor.userId, credentialId: model.id } },
      }),
      db.spaceVoicePreference.findUnique({
        where: {
          spaceId_userId_credentialId: {
            spaceId: created.id,
            userId: actor.userId,
            credentialId: voice.id,
          },
        },
      }),
    ]);

    expect(modelPreference).toMatchObject({ modelId: "copy/model" });
    // The new Space follows the member's main model without a copy of its own.
    await expect(
      rpc<ModelRoleSettings>(app, cookie, "models/role", { role: "main" }, created.id),
    ).resolves.toMatchObject({
      primary: { provider: "copy-provider", modelId: "copy/model", credentialId: model.id },
    });
    await expect(
      db.spaceModelRoleChoice.count({ where: { spaceId: created.id, userId: actor.userId } }),
    ).resolves.toBe(0);
    // The new Space follows the account's voice instead of copying it.
    expect(voicePreference).toBeNull();
    await expect(rpc(app, cookie, "voice/status", undefined, created.id)).resolves.toMatchObject({
      voiceId: voice.voiceId,
    });
    await setSpaceSettingOverride(db, { spaceId: created.id, userId: actor.userId }, "voice", true);
    await rpc(
      app,
      cookie,
      "voice/setVoice",
      { provider: "scripted", voiceId: "space-specific-voice" },
      created.id,
    );
    await expect(
      db.userVoicePreference.findUniqueOrThrow({
        where: { userId_credentialId: { userId: actor.userId, credentialId: voice.id } },
      }),
    ).resolves.toMatchObject({ voiceId: voice.voiceId, isDefault: true });
    await expect(rpc(app, cookie, "voice/status")).resolves.toMatchObject({
      voiceId: voice.voiceId,
    });
    await expect(
      db.spaceVoicePreference.findUniqueOrThrow({
        where: {
          spaceId_userId_credentialId: {
            spaceId: created.id,
            userId: actor.userId,
            credentialId: voice.id,
          },
        },
      }),
    ).resolves.toMatchObject({ voiceId: "space-specific-voice", isDefault: true });
    await expect(db.userModelCredential.count({ where: { userId: actor.userId } })).resolves.toBe(
      1,
    );
    await expect(db.userVoiceCredential.count({ where: { userId: actor.userId } })).resolves.toBe(
      1,
    );
  });

  it("shares model credentials and the main model across spaces until one customizes it", async () => {
    const { app, db, stamp } = get();
    const cookie = await signup(app, `model-defaults-${stamp}@rakazo.test`, "Model Defaults");
    const actor = await rpc<Actor>(app, cookie, "me");
    const support = await rpc<Space>(app, cookie, "spaces/create", { name: "Support models" });
    const expectSpaceModelDefault = async (spaceId: string, provider: string, modelId: string) => {
      const main = await rpc<ModelRoleSettings>(
        app,
        cookie,
        "models/role",
        { role: "main" },
        spaceId,
      );
      expect(main.primary).toMatchObject({ provider, modelId });
    };

    const connectedA = await rpc<ModelCredential>(app, cookie, "models/connect", {
      provider: "provider-a",
      apiKey: "fake-provider-a-key",
      label: "Provider A",
      modelId: "a/one",
    });
    expect(connectedA.isDefault).toBe(true);
    const providerABeforeRotation = await db.userModelCredential.findUniqueOrThrow({
      where: { id: connectedA.id },
    });

    const rotatedA = await rpc<ModelCredential>(app, cookie, "models/connect", {
      provider: "provider-a",
      apiKey: "fake-provider-a-replacement-key",
      label: "Provider A rotated",
      modelId: "a/rotated",
    });
    const providerAAfterRotation = await db.userModelCredential.findUniqueOrThrow({
      where: { id: connectedA.id },
    });
    expect(rotatedA.id).toBe(connectedA.id);
    expect(providerAAfterRotation.secretId).not.toBe(providerABeforeRotation.secretId);
    expect(
      await db.secret.findUnique({ where: { id: providerABeforeRotation.secretId } }),
    ).toBeNull();
    await expect(
      db.secret.findUniqueOrThrow({ where: { id: providerAAfterRotation.secretId } }),
    ).resolves.toMatchObject({ userId: actor.userId, spaceId: null, kind: "model" });
    expect(
      await db.userModelCredential.count({
        where: { userId: actor.userId, provider: "provider-a" },
      }),
    ).toBe(1);

    const supportCredentials = await rpc<ModelCredential[]>(
      app,
      cookie,
      "models/credentials",
      {},
      support.id,
    );
    // The other Space follows the account's main model.
    expect(supportCredentials).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: connectedA.id, provider: "provider-a", isDefault: true }),
      ]),
    );
    await expectSpaceModelDefault(support.id, "provider-a", "a/rotated");
    await rpc(
      app,
      cookie,
      "models/setDefault",
      { provider: "provider-a", modelId: "a/shared" },
      support.id,
    );
    await expectSpaceModelDefault(support.id, "provider-a", "a/shared");
    await expectSpaceModelDefault(actor.spaceId, "provider-a", "a/shared");

    // A customized Space starts from the account's models and then keeps its own.
    await expect(
      rpc(
        app,
        cookie,
        "spaceSettings/setOverride",
        { setting: "models", enabled: true },
        support.id,
      ),
    ).resolves.toEqual(["models"]);
    await rpc(
      app,
      cookie,
      "models/setDefault",
      { provider: "provider-a", modelId: "a/support" },
      support.id,
    );
    await expectSpaceModelDefault(support.id, "provider-a", "a/support");
    await expectSpaceModelDefault(actor.spaceId, "provider-a", "a/shared");
    const accountFromSupport = await rpc<ModelRoleSettings>(
      app,
      cookie,
      "models/role",
      { role: "main", scope: "account" },
      support.id,
    );
    expect(accountFromSupport.primary).toMatchObject({ modelId: "a/shared" });

    const connectedB = await rpc<ModelCredential>(app, cookie, "models/connect", {
      provider: "provider-b",
      apiKey: "fake-provider-b-key",
      label: "Provider B",
      modelId: "b/one",
    });
    expect(connectedB.isDefault).toBe(true);
    await expectSpaceModelDefault(actor.spaceId, "provider-b", "b/one");

    await rpc(app, cookie, "models/setDefault", { provider: "provider-a", modelId: "a/two" });
    await expectSpaceModelDefault(actor.spaceId, "provider-a", "a/two");

    await rpc(app, cookie, "models/setDefault", { provider: "provider-b", modelId: "b/two" });
    await expectSpaceModelDefault(actor.spaceId, "provider-b", "b/two");

    await rpc(app, cookie, "models/setDefault", { provider: "provider-a", modelId: "a/three" });
    await expectSpaceModelDefault(actor.spaceId, "provider-a", "a/three");
    await expectSpaceModelDefault(support.id, "provider-a", "a/support");

    // Using the defaults again drops the Space's copy.
    await expect(
      rpc(
        app,
        cookie,
        "spaceSettings/setOverride",
        { setting: "models", enabled: false },
        support.id,
      ),
    ).resolves.toEqual([]);
    await expectSpaceModelDefault(support.id, "provider-a", "a/three");
    const listed = await rpc<ModelCredential[]>(app, cookie, "models/credentials");
    expect(JSON.stringify(listed)).not.toContain("fake-provider-a-key");
    expect(JSON.stringify(listed)).not.toContain("fake-provider-b-key");

    const missing = await raw(app, cookie, "models/setDefault", {
      provider: "missing-provider",
      modelId: "missing/model",
    });
    expect(missing.status).toBeGreaterThanOrEqual(400);
    expect(await missing.text()).toMatch(/credential/i);
  });

  it("deletes an owned non-default space with all of its content", async () => {
    const { app, db, stamp } = get();
    const cookie = await signup(app, `space-delete-${stamp}@rakazo.test`, "Space Delete");
    const actor = await rpc<Actor>(app, cookie, "me");
    const keepBot = await rpc<Bot>(app, cookie, "bots/create", botInput("Keep bot"));
    const keepRoutine = await rpc<{ id: string }>(
      app,
      cookie,
      "routines/create",
      routineInput(keepBot.id),
    );
    const busy = await rpc<Space>(app, cookie, "spaces/create", { name: "Busy" });
    const botA = await rpc<Bot>(app, cookie, "bots/create", botInput("Busy A"), busy.id);
    const botB = await rpc<Bot>(app, cookie, "bots/create", botInput("Busy B"), busy.id);
    const archived = await rpc<Bot>(app, cookie, "bots/create", botInput("Busy old"), busy.id);
    await rpc(app, cookie, "bots/archive", { botId: archived.id }, busy.id);
    const busyGroup = await rpc<{ id: string }>(
      app,
      cookie,
      "groups/create",
      { name: "Busy group", botIds: [botA.id, botB.id] },
      busy.id,
    );
    await rpc(app, cookie, "routines/create", routineInput(botA.id), busy.id);
    await db.memoryDocument.create({
      data: {
        spaceId: busy.id,
        userId: actor.userId,
        botId: botA.id,
        scope: "bot",
        path: "BUSY.md",
        content: "busy-space-memory",
      },
    });
    await db.artifact.create({
      data: {
        spaceId: busy.id,
        userId: actor.userId,
        botId: botA.id,
        name: "busy.txt",
        mimeType: "text/plain",
        size: 4,
        hash: "sha256:not-a-real-hash",
        storageKey: `test/space-delete-${stamp}.txt`,
      },
    });

    const listed = await rpc<SpaceNavigation>(app, cookie, "spaces/list", {}, busy.id);
    expect(listed.spaces.find((space) => space.id === busy.id)).toMatchObject({
      hasContent: true,
      canDelete: true,
      canRename: true,
      // The archived bot goes too, so the confirmation counts it.
      botCount: 3,
    });
    expect(listed.spaces.find((space) => space.id === actor.spaceId)?.canDelete).toBe(false);
    await expect(
      raw(app, cookie, "spaces/remove", { spaceId: actor.spaceId }),
    ).resolves.toMatchObject({ status: 400 });
    await expect(
      raw(app, cookie, "spaces/remove", { spaceId: "missing-space" }),
    ).resolves.toMatchObject({ status: 404 });

    const intruder = await signup(app, `space-delete-intruder-${stamp}@rakazo.test`, "Intruder");
    await expect(raw(app, intruder, "spaces/remove", { spaceId: busy.id })).resolves.toMatchObject({
      status: 404,
    });
    await expect(
      raw(app, intruder, "spaces/rename", { spaceId: busy.id, name: "Stolen" }),
    ).resolves.toMatchObject({ status: 404 });
    expect(await db.bot.count({ where: { spaceId: busy.id } })).toBe(3);

    const removed = await rpc<{ ok: true; activeSpaceId: string }>(app, cookie, "spaces/remove", {
      spaceId: busy.id,
    });
    expect(removed).toEqual({ ok: true, activeSpaceId: actor.spaceId });
    await expect(db.space.findUnique({ where: { id: busy.id } })).resolves.toBeNull();
    for (const count of [
      db.bot.count({ where: { spaceId: busy.id } }),
      db.chatGroup.count({ where: { id: busyGroup.id } }),
      db.thread.count({ where: { spaceId: busy.id } }),
      db.routine.count({ where: { spaceId: busy.id } }),
      db.memoryDocument.count({ where: { spaceId: busy.id } }),
      db.artifact.count({ where: { spaceId: busy.id } }),
      db.spaceMember.count({ where: { spaceId: busy.id } }),
      db.botDeletion.count({ where: { spaceId: busy.id } }),
    ]) {
      await expect(count).resolves.toBe(0);
    }
    // Nothing outside the deleted space goes with it.
    await expect(db.bot.findUnique({ where: { id: keepBot.id } })).resolves.not.toBeNull();
    await expect(db.thread.count({ where: { botId: keepBot.id } })).resolves.toBe(1);
    await expect(db.routine.findUnique({ where: { id: keepRoutine.id } })).resolves.not.toBeNull();
    await expect(
      db.memoryDocument.count({ where: { spaceId: actor.spaceId } }),
    ).resolves.toBeGreaterThan(0);
    // Already gone: a retry cannot reach another space.
    await expect(raw(app, cookie, "spaces/remove", { spaceId: busy.id })).resolves.toMatchObject({
      status: 404,
    });
    const navigation = await rpc<SpaceNavigation>(app, cookie, "spaces/list");
    expect(navigation.spaces.map((space) => space.id)).not.toContain(busy.id);
  });

  it("lets only the owner rename or delete a shared space, removing its members", async () => {
    const { app, db, handles, stamp } = get();
    const cookie = await signup(app, `space-shared-${stamp}@rakazo.test`, "Space Owner");
    const shared = await rpc<Space>(app, cookie, "spaces/create", { name: "Shared" });
    const ownerBot = await rpc<Bot>(app, cookie, "bots/create", botInput("Shared bot"), shared.id);
    const sharedRow = await handles.prisma.space.findUniqueOrThrow({
      where: { id: shared.id },
      select: { organizationId: true },
    });
    const memberCookie = await signup(
      app,
      `space-shared-member-${stamp}@rakazo.test`,
      "Space Member",
    );
    const memberActor = await rpc<Actor>(app, memberCookie, "me");
    await handles.prisma.member.deleteMany({ where: { userId: memberActor.userId } });
    await handles.prisma.member.create({
      data: {
        id: `space-shared-org-member-${stamp}`,
        organizationId: sharedRow.organizationId,
        userId: memberActor.userId,
        role: "member",
        createdAt: new Date(),
      },
    });
    await handles.prisma.spaceMember.create({
      data: {
        id: `space-shared-space-member-${stamp}`,
        spaceId: shared.id,
        organizationId: sharedRow.organizationId,
        userId: memberActor.userId,
        role: "member",
        createdAt: new Date(),
      },
    });
    const memberNavigation = await rpc<SpaceNavigation>(
      app,
      memberCookie,
      "spaces/list",
      {},
      shared.id,
    );
    expect(memberNavigation.spaces.find((space) => space.id === shared.id)).toMatchObject({
      hasContent: true,
      canDelete: false,
      canRename: false,
    });
    await expect(
      raw(app, memberCookie, "spaces/remove", { spaceId: shared.id }, shared.id),
    ).resolves.toMatchObject({ status: 403 });
    await expect(
      raw(app, memberCookie, "spaces/rename", { spaceId: shared.id, name: "Stolen" }, shared.id),
    ).resolves.toMatchObject({ status: 403 });
    await expect(
      handles.prisma.space.findUnique({ where: { id: shared.id }, select: { name: true } }),
    ).resolves.toEqual({ name: "Shared" });
    await expect(db.bot.findUnique({ where: { id: ownerBot.id } })).resolves.not.toBeNull();

    // A member's only space stays even when they own it.
    await handles.prisma.spaceMember.deleteMany({
      where: { userId: memberActor.userId, spaceId: { not: shared.id } },
    });
    await handles.prisma.spaceMember.update({
      where: { id: `space-shared-space-member-${stamp}` },
      data: { role: "owner" },
    });
    expect(
      (await rpc<SpaceNavigation>(app, memberCookie, "spaces/list", {}, shared.id)).spaces.find(
        (space) => space.id === shared.id,
      )?.canDelete,
    ).toBe(false);
    await expect(
      raw(app, memberCookie, "spaces/remove", { spaceId: shared.id }, shared.id),
    ).resolves.toMatchObject({ status: 400 });
    await expect(db.bot.findUnique({ where: { id: ownerBot.id } })).resolves.not.toBeNull();

    const renamed = await rpc<{ id: string; name: string }>(app, cookie, "spaces/rename", {
      spaceId: shared.id,
      name: "  Shared renamed  ",
    });
    expect(renamed).toEqual({ id: shared.id, name: "Shared renamed" });
    const ownerRemoved = await rpc<{ ok: true; activeSpaceId: string }>(
      app,
      cookie,
      "spaces/remove",
      { spaceId: shared.id },
    );
    expect(ownerRemoved.ok).toBe(true);
    await expect(handles.prisma.space.findUnique({ where: { id: shared.id } })).resolves.toBeNull();
    await expect(db.bot.findUnique({ where: { id: ownerBot.id } })).resolves.toBeNull();
    await expect(
      db.spaceMember.count({ where: { userId: memberActor.userId, spaceId: shared.id } }),
    ).resolves.toBe(0);
  });
}
