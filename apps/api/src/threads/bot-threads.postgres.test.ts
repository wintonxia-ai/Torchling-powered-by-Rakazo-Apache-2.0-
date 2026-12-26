import { randomUUID } from "node:crypto";
import { createRouterClient } from "@orpc/server";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  bootstrapUserSpace,
  clearThread,
  createDb,
  createRepos,
  createThreadEvents,
  createThreadMessage,
  ensureHomeThread,
  IsolationError,
  releaseUserControl,
  runAsTenant,
  unifiedActionInbox,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { takeComputerControl } from "../computers/computer-control.js";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";
import { changeBotThread, listBotThreads } from "./bot-threads.js";
import { resolveThreadTarget, sendThreadMessage } from "./thread-target.js";

const url = process.env.DATABASE_URL;
describe.skipIf(!url || process.env.VERIFY_DATABASE !== "1")(
  "physical bot chats (PostgreSQL)",
  () => {
    let db: ReturnType<typeof createDb>;
    let system: PrismaClient;
    let actor: Actor;
    let other: Actor;
    async function signup() {
      const userId = randomUUID();
      const email = `${userId}@example.test`;
      await system.user.create({
        data: { id: userId, email, name: "Member", emailVerified: true },
      });
      const { spaceId } = await bootstrapUserSpace(system, { id: userId });
      return { spaceId, userId, email, isDeploymentOwner: false };
    }
    beforeAll(async () => {
      db = createDb(url!, { encryptContent: true });
      system = asSystem(db.prisma);
      actor = await signup();
      other = await signup();
    });
    afterAll(async () => {
      if (!db) return;
      const ids = [actor, other].filter(Boolean).map((a) => a.userId);
      await system.organization.deleteMany({
        where: { members: { some: { userId: { in: ids } } } },
      });
      await system.user.deleteMany({ where: { id: { in: ids } } });
      await db.prisma.$disconnect();
      await db.pool.end();
    });
    async function setup(owner = actor) {
      const { spaceId, userId } = owner;
      const bot = await system.bot.create({
        data: { spaceId, userId, name: "Agent", color: "blue" },
      });
      const home = await ensureHomeThread(system, { spaceId, userId, botId: bot.id });
      return { botId: bot.id, spaceId, userId, home };
    }
    const create = (botId: string) =>
      changeBotThread(db.prisma, actor, { botId, action: "create" });
    const send = async (botId: string, threadId: string, text: string) => {
      const target = await resolveThreadTarget(db.prisma, actor, { botId, threadId });
      return sendThreadMessage(
        {
          prisma: db.prisma,
          sandbox: {} as never,
          events: { notify: vi.fn() } as never,
          jobs: { enqueue: vi.fn() } as never,
        },
        actor,
        target,
        { text, clientNonce: randomUUID() },
      );
    };

    const rpc = () =>
      createRouterClient(
        createRouter({
          prisma: db.prisma,
          events: {},
          env: {
            webOrigin: "https://example.test",
            sandboxProvider: "fake",
            agentRuntime: "scripted",
          },
        } as unknown as RouterDeps),
        { context: { actor } },
      ).threads;
    it("keeps personal read controls available on archived topics while rejecting stop and stopHelper", async () => {
      const { botId } = await setup();
      const threads = rpc();
      const { id: threadId } = await threads.create({ botId });
      const ref = { botId, threadId };
      await threads.archive(ref);
      expect((await threads.markUnread(ref)).ok).toBe(true);
      expect((await threads.markRead(ref)).ok).toBe(true);
      const until = new Date(Date.now() + 3600000);
      expect((await threads.snooze({ ...ref, until: until.toISOString() })).ok).toBe(true);
      expect(
        await system.threadRead.findUniqueOrThrow({
          where: { threadId_userId: { threadId, userId: actor.userId } },
        }),
      ).toMatchObject({ unread: false, snoozedUntil: until });
      await expect(threads.stop(ref)).rejects.toMatchObject({ kind: "CONFLICT" });
      await expect(threads.stopHelper({ ...ref, messageId: "unused" })).rejects.toMatchObject({
        kind: "CONFLICT",
      });
    });
    it("prevents archiving a topic through every active run state until the run stops", () =>
      runAsTenant(actor, async () => {
        const { botId, spaceId, userId } = await setup();
        const { id: threadId } = await create(botId);
        const scope = { botId, threadId, spaceId, userId };
        const task = await system.task.create({
          data: { ...scope, prompt: "Help", status: "running" },
        });
        const run = await system.run.create({
          data: { ...scope, taskId: task.id, trigger: "user", status: "queued" },
        });
        const archive = () =>
          changeBotThread(db.prisma, actor, { action: "archive", botId, threadId });
        for (const status of [
          "queued",
          "leased",
          "running",
          "waiting_input",
          "waiting_takeover",
        ] as const) {
          await system.run.update({ where: { id: run.id }, data: { status } });
          await expect(archive()).rejects.toMatchObject({
            kind: "CONFLICT",
            message: "该专题会话仍有进行中的回复，请先停止后再归档",
          });
        }
        expect(
          (await system.thread.findUniqueOrThrow({ where: { id: threadId } })).archivedAt,
        ).toBeNull();
        await system.run.update({ where: { id: run.id }, data: { status: "cancelled" } });
        expect((await archive()).archivedAt).toBeInstanceOf(Date);
      }));
    it("routes topic management and reads through the authenticated RPC contract", async () => {
      const { botId } = await setup();
      const threads = rpc();
      const topic = await threads.create({ botId });
      const ref = { botId, threadId: topic.id };
      expect(topic.title).toBeNull();
      expect((await threads.rename({ ...ref, title: "Plans" })).title).toBe("Plans");
      expect((await threads.archive(ref)).ok).toBe(true);
      expect((await threads.list({ botId })).items).toHaveLength(1);
      expect((await threads.list({ botId, includeArchived: true })).items).toHaveLength(2);
      expect((await threads.get(ref)).title).toBe("Plans");
      expect((await threads.restore(ref)).archivedAt).toBeNull();
      const [stored] = await system.$queryRaw<
        Array<{ title: string }>
      >`SELECT title FROM threads WHERE id=${topic.id}`;
      expect(stored?.title).not.toBe("Plans");
    });
    it("races Home creation without aborting the losing transaction and enforces the topic check", () =>
      runAsTenant(actor, async () => {
        const { botId, spaceId, userId, home } = await setup();
        const scope = { spaceId, userId, botId };
        await system.thread.delete({ where: { id: home.id } });
        const homes = await Promise.all(
          Array.from({ length: 4 }, () =>
            db.prisma.$transaction((tx) => ensureHomeThread(tx, scope)),
          ),
        );
        expect(new Set(homes.map((h) => h.id)).size).toBe(1);
        await expect(system.thread.create({ data: scope })).rejects.toMatchObject({
          code: "P2002",
        });
        await expect(
          system.thread.create({ data: { spaceId, userId, helperBotId: botId, isHome: false } }),
        ).rejects.toThrow(/threads_topic_bot_only/);
      }));
    it("binds space, user and bot and refuses non-direct targets without revealing existence", () =>
      runAsTenant(actor, async () => {
        const { botId, spaceId, userId } = await setup();
        const peer = await setup();
        const foreign = await setup(other);
        const hidden = await system.thread.create({
          data: { botId, spaceId, userId: other.userId, isHome: false },
        });
        const helper = await system.thread.create({
          data: { spaceId, userId, helperBotId: botId },
        });
        const group = await system.chatGroup.create({
          data: { spaceId, userId, name: "Team", thread: { create: { spaceId, userId } } },
          include: { thread: true },
        });
        for (const threadId of [
          peer.home.id,
          foreign.home.id,
          helper.id,
          group.thread!.id,
          hidden.id,
          randomUUID(),
        ]) {
          const input = { botId, threadId };
          await expect(
            resolveThreadTarget(db.prisma, actor, input, { access: "read" }),
          ).rejects.toBeInstanceOf(IsolationError);
          await expect(
            changeBotThread(db.prisma, actor, { ...input, action: "rename", title: "no" }),
          ).rejects.toBeInstanceOf(IsolationError);
        }
        const [role] = await db.prisma.$queryRaw<
          { restricted: boolean }[]
        >`SELECT row_security_active('public.threads') AS restricted`;
        if (role?.restricted)
          expect(
            await db.prisma.thread.count({ where: { id: { in: [hidden.id, foreign.home.id] } } }),
          ).toBe(0);
        expect((await listBotThreads(db.prisma, actor, { botId })).items).toHaveLength(1);
        await system.bot.update({ where: { id: botId }, data: { archivedAt: new Date() } });
        await expect(create(botId)).rejects.toBeInstanceOf(IsolationError);
      }));
    it("titles only the first text, preserves a rename and keeps the default Home", () =>
      runAsTenant(actor, async () => {
        const { botId, home } = await setup();
        const topic = await create(botId);
        expect(topic.title).toBeNull();
        const threadId = topic.id;
        const first = `主题 📋 ${"甲".repeat(30)}`;
        await send(botId, threadId, `## **主题**\n📋 ${"甲".repeat(30)}`);
        await send(botId, threadId, "later");
        const listed = await listBotThreads(db.prisma, actor, { botId });
        expect(listed.items.map((t) => t.title)).toEqual([
          null,
          Array.from(first).slice(0, 28).join(""),
        ]);
        expect((await resolveThreadTarget(db.prisma, actor, { botId })).threadId).toBe(home.id);
        expect((await createRepos(db.prisma).getBot(actor, botId)).thread?.id).toBe(home.id);
        const named = await create(botId);
        await changeBotThread(db.prisma, actor, {
          action: "rename",
          botId,
          threadId: named.id,
          title: "Kept",
        });
        await send(botId, named.id, "do not replace");
        expect((await db.prisma.thread.findUniqueOrThrow({ where: { id: named.id } })).title).toBe(
          "Kept",
        );
      }));
    it("archives read-only, suppresses unread and allows resuming after restore", () =>
      runAsTenant(actor, async () => {
        const { botId, home } = await setup();
        const { id: threadId } = await create(botId);
        const target = { botId, threadId };
        await expect(
          changeBotThread(db.prisma, actor, { botId, threadId: home.id, action: "archive" }),
        ).rejects.toMatchObject({ kind: "BAD_REQUEST" });
        await createThreadMessage(db.prisma, {
          threadId,
          botId,
          role: "bot",
          blocks: [{ kind: "text", text: "progress" }],
        });
        const inbox = () => unifiedActionInbox(db.prisma, actor, false);
        expect((await inbox()).suggest.some((t) => t.threadId === threadId)).toBe(true);
        const roster = async () =>
          (await createRepos(db.prisma).listBots(actor)).find((b) => b.id === botId);
        expect(await roster()).toMatchObject({
          threadId: home.id,
          unread: true,
          preview: "progress",
        });
        await changeBotThread(db.prisma, actor, { ...target, action: "archive" });
        expect((await inbox()).suggest.some((t) => t.threadId === threadId)).toBe(false);
        expect((await roster())?.unread).toBe(false);
        expect((await listBotThreads(db.prisma, actor, { botId })).items.map((t) => t.id)).toEqual([
          home.id,
        ]);
        expect(
          (await resolveThreadTarget(db.prisma, actor, target, { access: "read" })).threadId,
        ).toBe(threadId);
        await expect(send(botId, threadId, "blocked")).rejects.toMatchObject({ kind: "CONFLICT" });
        await expect(
          changeBotThread(db.prisma, actor, { ...target, action: "rename", title: "blocked" }),
        ).rejects.toMatchObject({ kind: "CONFLICT" });
        await changeBotThread(db.prisma, actor, { ...target, action: "restore" });
        await send(botId, threadId, "resume");
      }));
    it("counts concurrent creates and restores under one per-bot cap and paginates Home first", () =>
      runAsTenant(actor, async () => {
        const { botId, spaceId, userId, home } = await setup();
        const data = { botId, spaceId, userId, isHome: false };
        const archived = await system.thread.create({ data: { ...data, archivedAt: new Date() } });
        await system.thread.createMany({
          data: Array.from({ length: 199 }, (_, i) =>
            i === 0 ? { ...data, userId: other.userId } : data,
          ),
        });
        const results = await Promise.allSettled([
          create(botId),
          changeBotThread(db.prisma, actor, { botId, threadId: archived.id, action: "restore" }),
        ]);
        expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        expect(results.find((r) => r.status === "rejected")?.reason).toMatchObject({
          kind: "CONFLICT",
        });
        expect(
          await system.thread.count({ where: { botId, archivedAt: null, isHome: false } }),
        ).toBe(200);
        const page = await listBotThreads(db.prisma, actor, { botId, limit: 1 });
        expect(page.items[0]?.id).toBe(home.id);
        const next = await listBotThreads(db.prisma, actor, { botId, cursor: page.nextCursor });
        expect(next.items).toHaveLength(50);
        expect(next.items.every((t) => !t.isHome)).toBe(true);
      }));
    it("leaves orphan helper histories intact when clearing only a topic", () =>
      runAsTenant(actor, async () => {
        const { botId, spaceId, userId } = await setup();
        const { id: threadId } = await create(botId);
        const helper = await system.thread.create({
          data: { spaceId, userId, helperBotId: botId },
        });
        await clearThread(db.prisma, { spaceId, botId, threadId });
        expect(await system.thread.count({ where: { id: helper.id } })).toBe(1);
      }));
    it("grants and releases Home and every waiting chat once across topic owners", () =>
      runAsTenant(actor, async () => {
        const { botId, spaceId, userId, home } = await setup();
        const computer = await system.computer.create({
          data: {
            spaceId,
            userId,
            scope: "dedicated",
            scopeKey: botId,
            homeKey: botId,
            kind: "fake",
            state: "running",
            providerRef: "local-fixture",
          },
        });
        await system.bot.update({ where: { id: botId }, data: { computerId: computer.id } });
        const { organizationId } = await system.space.findUniqueOrThrow({
          where: { id: spaceId },
          select: { organizationId: true },
        });
        const membership = {
          organizationId,
          userId: other.userId,
          role: "member",
          createdAt: new Date(),
        };
        await system.member.create({ data: { ...membership, id: randomUUID() } });
        expect(await system.spaceMember.count({ where: { spaceId, userId: other.userId } })).toBe(
          1,
        );
        const member = await system.thread.create({
          data: { spaceId, userId: other.userId, botId, isHome: false },
        });
        const ids = [home.id, (await create(botId)).id, member.id];
        for (const threadId of [...ids, ids[1]!]) {
          const scope = {
            spaceId,
            userId: threadId === member.id ? other.userId : userId,
            botId,
            threadId,
          };
          const task = await system.task.create({
            data: { ...scope, prompt: "Help", status: "running" },
          });
          await system.run.create({
            data: { ...scope, taskId: task.id, trigger: "user", status: "waiting_takeover" },
          });
        }
        const { leaseId } = await takeComputerControl(
          {
            prisma: db.prisma,
            events: createThreadEvents(db.prisma),
            jobs: { enqueue: vi.fn(async () => undefined) } as never,
            sandbox: {} as never,
          },
          actor,
          botId,
        );
        const grants = await system.event.findMany({
          where: { botId, type: "computer.takeover.granted" },
        });
        expect(grants.map((e) => e.threadId).sort()).toEqual([...ids].sort());
        expect(
          await releaseUserControl(db.prisma, {
            spaceId,
            botId,
            computerId: computer.id,
            leaseId,
            reason: "released",
          }),
        ).toBe(true);
        const events = await system.event.findMany({
          where: { botId, type: "computer.takeover.released" },
        });
        expect(events.map((e) => e.threadId).sort()).toEqual(ids.sort());
      }));
  },
);
