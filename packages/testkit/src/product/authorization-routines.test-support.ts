import type { Space } from "@rakazo/contracts";
import { expect, it } from "vitest";
import type { AuthorizationContext } from "./authorization.test.js";
import type { Actor, Bot } from "./authorization.test-support.js";
import { botInput, routineInput, rpc, signup } from "./authorization.test-support.js";
export function routinesCases(get: () => AuthorizationContext) {
  it("keeps another member's routine test run keys apart from a send's", async () => {
    const { app, db, stamp } = get();
    const owner = await signup(app, `routine-keys-owner-${stamp}@rakazo.test`, "Owner");
    const peer = await signup(app, `routine-keys-peer-${stamp}@rakazo.test`, "Peer");
    const ownerActor = await rpc<Actor>(app, owner, "me");
    const peerActor = await rpc<Actor>(app, peer, "me");
    const space = await db.space.findUniqueOrThrow({ where: { id: ownerActor.spaceId } });
    await db.member.create({
      data: {
        id: `routine-keys-member-${stamp}`,
        organizationId: space.organizationId,
        userId: peerActor.userId,
        role: "member",
        createdAt: new Date(),
      },
    });
    const ownBot = await rpc<Bot>(app, owner, "bots/create", botInput("Own"), space.id);
    const peerBot = await rpc<Bot>(app, peer, "bots/create", botInput("Peer"), space.id);
    const own = await rpc<{ id: string }>(
      app,
      owner,
      "routines/create",
      routineInput(ownBot.id),
      space.id,
    );
    const peers = await rpc<{ id: string }>(
      app,
      peer,
      "routines/create",
      routineInput(peerBot.id),
      space.id,
    );
    const clientNonce = `routine-keys-${stamp}`;
    // The peer test-runs their own routine under the key the owner's send will use.
    await rpc(
      app,
      peer,
      "routines/testRun",
      { routineId: peers.id, clientNonce: `routine-mention:${clientNonce}:${own.id}` },
      space.id,
    );

    const sent = await rpc<{ routineRunIds: string[] }>(
      app,
      owner,
      "threads/sendWithRoutines",
      { botId: ownBot.id, clientNonce, routineIds: [own.id] },
      space.id,
    );

    expect(sent.routineRunIds).toHaveLength(1);
    expect(await db.run.findUniqueOrThrow({ where: { id: sent.routineRunIds[0] } })).toMatchObject({
      routineId: own.id,
      userId: ownerActor.userId,
    });

    // The previous release stored `routine-test:<client nonce>` as given, so the peer could write
    // a key shaped like the owner's. That run must not become the owner's receipt.
    const later = `routine-keys-legacy-${stamp}`;
    const peerThread = await db.thread.findFirstOrThrow({
      where: { botId: peerBot.id, isHome: true },
    });
    const task = await db.task.create({
      data: {
        spaceId: space.id,
        botId: peerBot.id,
        threadId: peerThread.id,
        userId: peerActor.userId,
        prompt: "Peer routine",
        status: "queued",
      },
    });
    await db.run.create({
      data: {
        spaceId: space.id,
        botId: peerBot.id,
        threadId: peerThread.id,
        taskId: task.id,
        userId: peerActor.userId,
        status: "queued",
        trigger: "routine",
        routineId: peers.id,
        clientNonce: `routine-test:${ownerActor.userId}:routine-mention:${later}:${own.id}`,
      },
    });
    const withText = await rpc<{ routineRunIds: string[]; send?: { runId: string } }>(
      app,
      owner,
      "threads/sendWithRoutines",
      { botId: ownBot.id, clientNonce: later, text: "and the notes", routineIds: [own.id] },
      space.id,
    );
    expect(withText.send).toBeDefined();
    expect(await db.message.count({ where: { clientNonce: later } })).toBe(1);
    expect(withText.routineRunIds).toHaveLength(1);
    expect(
      await db.run.findUniqueOrThrow({ where: { id: withText.routineRunIds[0] } }),
    ).toMatchObject({ routineId: own.id, userId: ownerActor.userId });
  });

  it("batches routine mentions with the same space and archive isolation as per-bot reads", async () => {
    const { app, db, stamp } = get();
    const owner = await signup(app, `routine-mentions-owner-${stamp}@rakazo.test`, "Owner");
    const peer = await signup(app, `routine-mentions-peer-${stamp}@rakazo.test`, "Peer");
    const ownerActor = await rpc<Actor>(app, owner, "me");
    const peerActor = await rpc<Actor>(app, peer, "me");
    const space = await db.space.findUniqueOrThrow({ where: { id: ownerActor.spaceId } });
    await db.member.deleteMany({ where: { userId: peerActor.userId } });
    await db.member.create({
      data: {
        id: `mention-member-${stamp}`,
        organizationId: space.organizationId,
        userId: peerActor.userId,
        role: "member",
        createdAt: new Date(),
      },
    });
    const own = await rpc<Bot>(app, owner, "bots/create", botInput("Own"), space.id);
    const other = await rpc<Bot>(app, peer, "bots/create", botInput("Peer"), space.id);
    const archived = await rpc<Bot>(app, owner, "bots/create", botInput("Archived"), space.id);
    const second = await rpc<Space>(app, owner, "spaces/create", { name: "Second" });
    const cross = await rpc<Bot>(app, owner, "bots/create", botInput("Cross"), second.id);
    for (const [cookie, bot, targetSpace] of [
      [owner, own, space.id],
      [peer, other, space.id],
      [owner, archived, space.id],
      [owner, cross, second.id],
    ] as const) {
      await rpc(app, cookie, "routines/create", routineInput(bot.id), targetSpace);
    }
    await rpc(app, owner, "bots/archive", { botId: archived.id }, space.id);
    const botIds = [own.id, other.id, archived.id, cross.id, "missing-bot"];
    // Members of one space share its bots and routines; archived and other-space bots stay out.
    // Each row says whether the viewer is who it runs as, so a viewer's batch matches their own reads.
    const listFor = async (cookie: string) => [
      {
        botId: own.id,
        routines: await rpc<unknown[]>(app, cookie, "routines/list", { botId: own.id }, space.id),
      },
      {
        botId: other.id,
        routines: await rpc<unknown[]>(app, cookie, "routines/list", { botId: other.id }, space.id),
      },
    ];
    const ownerShared = await listFor(owner);
    const peerShared = await listFor(peer);
    expect(peerShared).not.toEqual(ownerShared);
    expect(await rpc(app, owner, "routines/listForMentions", { botIds }, space.id)).toEqual(
      ownerShared,
    );
    expect(await rpc(app, peer, "routines/listForMentions", { botIds }, space.id)).toEqual(
      peerShared,
    );
    const crossRows = await rpc<unknown[]>(
      app,
      owner,
      "routines/list",
      { botId: cross.id },
      second.id,
    );
    expect(await rpc(app, owner, "routines/listForMentions", { botIds }, second.id)).toEqual([
      { botId: cross.id, routines: crossRows },
    ]);
  });
}
