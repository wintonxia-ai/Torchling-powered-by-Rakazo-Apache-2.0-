import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import {
  createDb,
  createGroupRepos,
  createRepos,
  IsolationError,
  provisionMessagingIdentity,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  delegateGroupTasks,
  finishGroupDelegation,
  settleGroupDelegationItem,
} from "./group-delegation.js";
import { postToGroup } from "./group-post.js";

const url = process.env.DATABASE_URL;
describe.runIf(process.env.VERIFY_DATABASE && url)("group routing on PostgreSQL", () => {
  let db: ReturnType<typeof createDb>;
  let actor: Actor;
  const bots: string[] = [];
  const enqueue = vi.fn(async (_job: unknown) => {});
  const notify = vi.fn(async () => {});
  const deps = () =>
    ({ prisma: db.prisma, jobs: { enqueue }, events: { notify } }) as unknown as Parameters<
      typeof delegateGroupTasks
    >[0];
  const repos = () => createGroupRepos(db.prisma);
  const group = () => repos().createGroup(actor, { name: "Parallel", botIds: bots });
  const address = `group-test-${randomUUID()}`;
  beforeAll(async () => {
    db = createDb(url!);
    await runAsSystem("group fixture", async () => {
      const owner = await provisionMessagingIdentity(db.prisma, { provider: "sendblue", address });
      expect(owner.created).toBe(true);
      actor = {
        userId: owner.userId,
        spaceId: owner.spaceId,
        email: "group@example.com",
        isDeploymentOwner: false,
      };
      bots.push(owner.botId);
      for (const name of ["Coder", "Reviewer"]) {
        const bot = await createRepos(db.prisma).createBot(actor, {
          name,
          description: "",
          instructions: "",
          notifyOnFinish: true,
        });
        bots.push(bot.id);
      }
    });
  });
  afterAll(async () => {
    if (actor)
      await runAsSystem("remove fixture", async () => {
        await db.prisma.chatGroup.deleteMany({ where: { spaceId: actor.spaceId } });
        await db.prisma.messagingIdentity.deleteMany({ where: { provider: "sendblue", address } });
        await db.prisma.organization.deleteMany({ where: { id: actor.spaceId } });
        await db.prisma.user.deleteMany({ where: { id: actor.userId } });
      });
    await db.prisma.$disconnect();
    await db.pool.end();
  });
  async function source(threadId: string, botId = bots[0]!) {
    const fields = {
      spaceId: actor.spaceId,
      userId: actor.userId,
      threadId,
      botId,
      status: "running",
    };
    const task = await db.prisma.task.create({ data: { ...fields, prompt: "Coordinate" } });
    return db.prisma.run.create({ data: { ...fields, taskId: task.id, trigger: "user" } });
  }
  async function dispatch(
    run: Awaited<ReturnType<typeof source>>,
    groupId: string,
    targets: string[],
  ) {
    const created = await delegateGroupTasks(deps(), run, groupId, {
      message: "Review @Coder @Reviewer",
      bot_ids: targets,
    });
    if (!created.runIds) throw new Error(created.error);
    return Promise.all(
      created.runIds.map((id) =>
        db.prisma.run.update({ where: { id }, data: { status: "running" } }),
      ),
    );
  }
  async function complete(id: string, status = "completed") {
    return db.prisma.run.update({ where: { id }, data: { status } });
  }
  it("visible @names do not wake members", () =>
    runAsTenant(actor, async () => {
      const g = await group();
      const outside = await group();
      const run = await source(outside.threadId);
      const before = await db.prisma.run.count({ where: { threadId: g.threadId } });
      await expect(
        postToGroup(deps(), run, g, { message: "@Coder @Reviewer" }),
      ).resolves.toMatchObject({ ok: true });
      expect(await db.prisma.run.count({ where: { threadId: g.threadId } })).toBe(before);
      const event = await db.prisma.event.findFirst({
        where: { threadId: g.threadId, type: "thread.message.created" },
      });
      expect(event?.payload).toMatchObject({ routeKind: "visible" });
    }));
  it("serializes opposite simultaneous delegations and refuses the losing edge", () =>
    runAsTenant(actor, async () => {
      const g = await group();
      const a = await source(g.threadId);
      const b = await source(g.threadId, bots[1]);
      const results = await Promise.all([
        delegateGroupTasks(deps(), a, g.id, { message: "review", bot_id: b.botId }),
        delegateGroupTasks(deps(), b, g.id, { message: "review", bot_id: a.botId }),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => r.error === "group delegation cycle")).toHaveLength(1);
      expect(
        await db.prisma.run.count({ where: { threadId: g.threadId, trigger: "follow_up" } }),
      ).toBe(1);
    }));
  it("two concurrent children, duplicate receipts, one durable summary", () =>
    runAsTenant(actor, async () => {
      const g = await group();
      const run = await source(g.threadId);
      const children = await dispatch(run, g.id, bots.slice(1));
      expect(children.map((c) => c.botId)).toEqual(bots.slice(1));
      await complete(run.id);
      await Promise.all(children.map((c) => complete(c.id)));
      enqueue.mockClear();
      const settle = (child: typeof run) =>
        settleGroupDelegationItem(deps(), child, g.id, { status: "done", text: "Reviewed" });
      const outcomes = await Promise.all([
        settle(children[0]!),
        settle(children[1]!),
        settle(children[0]!),
        settle(children[1]!),
      ]);
      expect(outcomes.filter(Boolean)).toHaveLength(1);
      expect(enqueue).toHaveBeenCalledTimes(1);
      expect(
        await db.prisma.run.count({
          where: { threadId: g.threadId, botId: bots[0], trigger: "follow_up" },
        }),
      ).toBe(1);
    }));
  it("first result waits and failure completes the barrier", () =>
    runAsTenant(actor, async () => {
      const g = await group();
      const run = await source(g.threadId);
      const [b, c] = await dispatch(run, g.id, bots.slice(1));
      enqueue.mockClear();
      await settleGroupDelegationItem(deps(), await complete(b!.id), g.id, {
        status: "done",
        text: "Reviewed",
      });
      expect(enqueue).not.toHaveBeenCalled();
      await settleGroupDelegationItem(deps(), await complete(c!.id, "failed"), g.id, {
        status: "failed",
        text: "Unavailable",
      });
      expect(enqueue).toHaveBeenCalledTimes(1);
    }));
  it("rejects direct and transitive cycles, including a nested handoff", () =>
    runAsTenant(actor, async () => {
      const g = await group();
      const a = await source(g.threadId);
      const [b] = await dispatch(a, g.id, [bots[1]!]);
      const [c] = await dispatch(b!, g.id, [bots[2]!]);
      await complete(b!.id);
      for (const id of [bots[0], bots[1]]) {
        await expect(
          delegateGroupTasks(deps(), c!, g.id, { message: "loop", bot_id: id }),
        ).resolves.toEqual({ error: "group delegation cycle" });
      }
      expect(await db.prisma.run.count({ where: { threadId: g.threadId } })).toBe(3);
      const inner = await settleGroupDelegationItem(deps(), await complete(c!.id), g.id, {
        status: "done",
        text: "result",
      });
      const outer = await settleGroupDelegationItem(
        deps(),
        await complete(inner!.runIds[0]!),
        g.id,
        { status: "done", text: "summary" },
      );
      expect(outer?.runIds).toHaveLength(1);
    }));
  it("terminal hook resets a two-round streak on a materialized artifact", () =>
    runAsTenant(actor, async () => {
      const g = await group();
      for (let round = 1; round <= 5; round++) {
        const a = await source(g.threadId);
        const [b] = await dispatch(a, g.id, [bots[1]!]);
        await complete(a.id);
        const child = await complete(b!.id);
        if (round === 3) {
          await db.prisma.artifact.create({
            data: {
              spaceId: actor.spaceId,
              userId: actor.userId,
              botId: child.botId,
              runId: child.id,
              groupId: g.id,
              name: "progress.txt",
              mimeType: "text/plain",
              size: 1,
              hash: "file-change",
              storageKey: randomUUID(),
            },
          });
        }
        enqueue.mockClear();
        await finishGroupDelegation(
          {
            deps: deps(),
            run: child,
            runId: child.id,
            thread: { groupId: g.id },
            state: { handedOff: false },
          } as unknown as Parameters<typeof finishGroupDelegation>[0],
          "done",
          "same",
        );
        expect(enqueue).toHaveBeenCalledTimes(1);
        expect(repos().mapGroup(await repos().getGroup(actor, g.id)).pauseState).toBeNull();
      }
    }));
  it("never wakes a removed caller", () =>
    runAsTenant(actor, async () => {
      const g = await group();
      const a = await source(g.threadId);
      const [b] = await dispatch(a, g.id, [bots[1]!]);
      await complete(a.id);
      await db.prisma.chatGroupMember.deleteMany({ where: { groupId: g.id, botId: a.botId } });
      enqueue.mockClear();
      await settleGroupDelegationItem(deps(), await complete(b!.id), g.id, {
        status: "done",
        text: "reply",
      });
      expect(enqueue).not.toHaveBeenCalled();
    }));
  it("three normalized identical rounds pause, one resume releases the held summary", () =>
    runAsTenant(actor, async () => {
      const g = await group();
      for (const [index, text] of ["same output", " same    output ", "same\noutput"].entries()) {
        const a = await source(g.threadId);
        const [b] = await dispatch(a, g.id, [bots[1]!]);
        await complete(a.id);
        const result = await settleGroupDelegationItem(deps(), await complete(b!.id), g.id, {
          status: "done",
          text,
        });
        expect(result?.runIds).toHaveLength(index === 2 ? 0 : 1);
      }
      const read = async () => repos().mapGroup(await repos().getGroup(actor, g.id)).pauseState;
      expect(await read()).toMatchObject({ pauseReason: "no_progress", stagnationCount: 3 });
      expect((await repos().listGroups(actor)).find((row) => row.id === g.id)?.pauseState).toEqual(
        await read(),
      );
      const a = await source(g.threadId);
      await expect(
        delegateGroupTasks(deps(), a, g.id, { message: "blocked", bot_id: bots[1] }),
      ).resolves.toMatchObject({ error: "group paused: no_progress" });
      await expect(
        repos().resumePausedGroup({ ...actor, spaceId: "different" }, g.id),
      ).rejects.toBeInstanceOf(IsolationError);
      const resumed = await Promise.all([
        repos().resumePausedGroup(actor, g.id),
        repos().resumePausedGroup(actor, g.id),
      ]);
      expect(resumed.flatMap((r) => r?.runIds ?? [])).toHaveLength(1);
      expect(await read()).toBeNull();
      expect(await dispatch(a, g.id, [bots[1]!])).toHaveLength(1);
    }));
});
