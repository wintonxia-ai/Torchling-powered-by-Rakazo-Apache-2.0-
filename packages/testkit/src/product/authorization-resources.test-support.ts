import { ExpoPushProvider } from "@rakazo/adapters";
import type { RpcOutput } from "@rakazo/contracts";
import { APPROVAL_RULES_CHANGED } from "@rakazo/contracts";
import { pushSessionExpiresAt } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { asSystem } from "../system-db.js";
import type { AuthorizationContext } from "./authorization.test.js";
import type { Actor, Bot } from "./authorization.test-support.js";
import {
  authPost,
  botInput,
  capabilityInput,
  connectionInput,
  expectDenied,
  phoneSession,
  raw,
  routineInput,
  rpc,
  signin,
  signup,
  skillPlaybookInput,
} from "./authorization.test-support.js";
export function resourcesCases(get: () => AuthorizationContext) {
  it("prevents one user from reading or mutating another user's resources", async () => {
    const { app, db, handles, stamp } = get();
    const owner = await signup(app, `owner-authz-${stamp}@rakazo.test`, "Authorization Owner");
    const intruder = await signup(
      app,
      `intruder-authz-${stamp}@rakazo.test`,
      "Authorization Intruder",
    );
    const ownerActor = await rpc<Actor>(app, owner, "me");
    const intruderActor = await rpc<Actor>(app, intruder, "me");
    expect(ownerActor.spaceId).not.toBe(intruderActor.spaceId);

    const ownerBot = await rpc<Bot>(app, owner, "bots/create", botInput("Owner Bot"));
    const intruderBot = await rpc<Bot>(app, intruder, "bots/create", botInput("Intruder Bot"));
    const ownerRoutine = await rpc<{ id: string }>(
      app,
      owner,
      "routines/create",
      routineInput(ownerBot.id),
    );
    const ownerScratchpad = await rpc<{ id: string }>(app, owner, "scratchpad/create", {
      botId: ownerBot.id,
      title: "Owner open work",
      notes: "private",
    });
    const ownerSkill = await db.taughtSkill.create({
      data: {
        spaceId: ownerActor.spaceId,
        botId: ownerBot.id,
        userId: ownerActor.userId,
        name: "Owner Skill",
        goal: "Owner-only skill",
        status: "saved",
        playbook: skillPlaybookInput(),
        recording: { events: [], snapshots: [] },
      },
    });
    const ownerAgentSkill = await rpc<{ id: string }>(app, owner, "agentSkills/create", {
      name: "Owner Recipe",
      description: "Owner-only shared skill",
      body: "1. Do the private thing.",
    });
    const ownerCapability = await rpc<{ id: string }>(
      app,
      owner,
      "capabilities/install",
      capabilityInput("Owner Capability"),
    );
    const ownerConnection = await rpc<{ connectionId: string }>(
      app,
      owner,
      "connections/begin",
      connectionInput("Owner Connection"),
    );
    const ownerMemory = await db.memoryDocument.create({
      data: {
        spaceId: ownerActor.spaceId,
        userId: ownerActor.userId,
        botId: ownerBot.id,
        scope: "bot",
        path: "PRIVATE.md",
        content: "owner-only-memory",
      },
    });
    const ownerArtifact = await db.artifact.create({
      data: {
        spaceId: ownerActor.spaceId,
        userId: ownerActor.userId,
        botId: ownerBot.id,
        name: "owner-secret.txt",
        mimeType: "text/plain",
        size: 17,
        hash: "sha256:not-a-real-hash",
        storageKey: "test/owner-secret.txt",
      },
    });
    const ownerThread = await db.thread.findFirstOrThrow({
      where: { botId: ownerBot.id, isHome: true },
    });
    const ownerTask = await asSystem(handles.prisma).task.create({
      data: {
        spaceId: ownerActor.spaceId,
        userId: ownerActor.userId,
        botId: ownerBot.id,
        threadId: ownerThread.id,
        prompt: "owner prompt",
        status: "waiting_input",
      },
    });
    const ownerRun = await asSystem(handles.prisma).run.create({
      data: {
        spaceId: ownerActor.spaceId,
        userId: ownerActor.userId,
        botId: ownerBot.id,
        threadId: ownerThread.id,
        taskId: ownerTask.id,
        status: "waiting_input",
        trigger: "user",
      },
    });

    const botIdCalls: Array<[string, unknown]> = [
      ["bots/get", { botId: ownerBot.id }],
      ["bots/duplicate", { botId: ownerBot.id }],
      ["bots/update", { botId: ownerBot.id, name: "Stolen Bot" }],
      ["bots/archive", { botId: ownerBot.id }],
      ["bots/restore", { botId: ownerBot.id }],
      ["bots/emailAddress", { botId: ownerBot.id }],
      ["bots/claimEmailAddress", { botId: ownerBot.id, name: "intruder-claim" }],
      ["threads/get", { botId: ownerBot.id }],
      ["threads/messages", { botId: ownerBot.id, before: 1 }],
      ["threads/subscribe", { botId: ownerBot.id, cursor: -1 }],
      ["threads/send", { botId: ownerBot.id, text: "intruder message" }],
      ["threads/send", { botId: ownerBot.id, artifactIds: [ownerArtifact.id] }],
      ["threads/stop", { botId: ownerBot.id }],
      ["threads/stopHelper", { botId: ownerBot.id, messageId: "missing-message" }],
      ["threads/retry", { botId: ownerBot.id, runId: ownerRun.id }],
      ["threads/clear", { botId: ownerBot.id }],
      ["threads/followUp", { botId: ownerBot.id, text: "intruder follow-up" }],
      [
        "threads/answer",
        {
          botId: ownerBot.id,
          runId: ownerRun.id,
          messageId: "missing-message",
          answer: "intruder answer",
        },
      ],
      [
        "threads/answerToolQuestion",
        { botId: ownerBot.id, messageId: "missing-message", action: "decline" },
      ],
      ["threads/markRead", { botId: ownerBot.id }],
      ["threads/markUnread", { botId: ownerBot.id }],
      ["threads/snooze", { botId: ownerBot.id, until: null }],
      ["computer/status", { botId: ownerBot.id }],
      ["computer/boot", { botId: ownerBot.id }],
      ["computer/stop", { botId: ownerBot.id }],
      ["computer/takeover", { botId: ownerBot.id }],
      ["computer/release", { botId: ownerBot.id }],
      ["computer/input", { botId: ownerBot.id, kind: "key", payload: { key: "A" } }],
      ["computer/files", { botId: ownerBot.id, path: "/" }],
      ["computer/readFile", { botId: ownerBot.id, path: "PRIVATE.md" }],
      ["computer/screenUrl", { botId: ownerBot.id }],
      ["computer/preview", { botId: ownerBot.id }],
      ["computer/heartbeat", { botId: ownerBot.id }],
      ["routines/list", { botId: ownerBot.id }],
      ["routines/mcpEventServers", { botId: ownerBot.id }],
      ["routines/mcpEventTypes", { botId: ownerBot.id, serverId: "missing-server" }],
      ["routines/create", routineInput(ownerBot.id)],
      ["scratchpad/list", { botId: ownerBot.id }],
      ["scratchpad/create", { botId: ownerBot.id, title: "Stolen item" }],
      ["skills/list", { botId: ownerBot.id }],
      ["skills/start", { botId: ownerBot.id, goal: "Intruder demo" }],
      ["artifacts/list", { botId: ownerBot.id }],
      [
        "artifacts/create",
        {
          botId: ownerBot.id,
          name: "intruder.txt",
          mimeType: "text/plain",
          contentBase64: Buffer.from("nope").toString("base64"),
        },
      ],
      ["artifacts/get", { botId: ownerBot.id, artifactId: ownerArtifact.id }],
      ["export/bot", { botId: ownerBot.id }],
      ["voice/prepare", { text: "stolen speech", botId: ownerBot.id }],
    ];
    await Promise.all(
      botIdCalls.map(([procedure, input]) => expectDenied(app, intruder, procedure, input)),
    );

    const ownerBot2 = await rpc<Bot>(app, owner, "bots/create", botInput("Owner Bot Two"));
    const ownerGroup = await rpc<{ id: string }>(app, owner, "groups/create", {
      name: "Owner Group",
      botIds: [ownerBot.id, ownerBot2.id],
    });
    const groupCalls: Array<[string, unknown]> = [
      ["groups/get", { groupId: ownerGroup.id }],
      ["groups/update", { groupId: ownerGroup.id, name: "Stolen Group" }],
      ["groups/remove", { groupId: ownerGroup.id }],
      ["threads/get", { groupId: ownerGroup.id }],
      ["threads/messages", { groupId: ownerGroup.id, before: 1 }],
      ["threads/subscribe", { groupId: ownerGroup.id, cursor: -1 }],
      ["threads/send", { groupId: ownerGroup.id, text: "intruder group message" }],
      ["threads/stop", { groupId: ownerGroup.id }],
      ["threads/followUp", { groupId: ownerGroup.id, text: "intruder follow-up" }],
      ["threads/markRead", { groupId: ownerGroup.id }],
      ["threads/markUnread", { groupId: ownerGroup.id }],
      ["threads/snooze", { groupId: ownerGroup.id, until: null }],
    ];
    await Promise.all(
      groupCalls.map(([procedure, input]) => expectDenied(app, intruder, procedure, input)),
    );

    // A caller cannot pair their own bot with another workspace's run ID.
    await expectDenied(app, intruder, "threads/answer", {
      botId: intruderBot.id,
      runId: ownerRun.id,
      messageId: "missing-message",
      answer: "mixed-resource attack",
    });

    const resourceIdCalls = [
      ["routines/update", { routineId: ownerRoutine.id, name: "Stolen Routine" }],
      ["routines/remove", { routineId: ownerRoutine.id }],
      ["routines/testRun", { routineId: ownerRoutine.id }],
      [
        "threads/sendWithRoutines",
        { botId: intruderBot.id, clientNonce: "stolen", routineIds: [ownerRoutine.id] },
      ],
      [
        "threads/sendWithRoutines",
        {
          botId: intruderBot.id,
          clientNonce: "stolen-text",
          text: "intruder message",
          routineIds: [ownerRoutine.id],
        },
      ],
      ["scratchpad/update", { itemId: ownerScratchpad.id, title: "Stolen item" }],
      ["scratchpad/remove", { itemId: ownerScratchpad.id }],
      ["skills/get", { skillId: ownerSkill.id }],
      [
        "skills/appendEvent",
        { skillId: ownerSkill.id, event: { at: new Date().toISOString(), kind: "key", key: "x" } },
      ],
      ["skills/snapshot", { skillId: ownerSkill.id }],
      ["skills/stop", { skillId: ownerSkill.id }],
      ["skills/updateDraft", { skillId: ownerSkill.id, playbook: skillPlaybookInput() }],
      ["skills/save", { skillId: ownerSkill.id }],
      ["skills/testRun", { skillId: ownerSkill.id }],
      ["skills/remove", { skillId: ownerSkill.id }],
      ["agentSkills/get", { skillId: ownerAgentSkill.id }],
      ["agentSkills/update", { skillId: ownerAgentSkill.id, description: "Stolen" }],
      ["agentSkills/remove", { skillId: ownerAgentSkill.id }],
      ["memory/update", { documentId: ownerMemory.id, content: "stolen" }],
      ["connections/complete", { connectionId: ownerConnection.connectionId }],
    ] satisfies Array<[string, unknown]>;
    await Promise.all(
      resourceIdCalls.map(([procedure, input]) => expectDenied(app, intruder, procedure, input)),
    );

    expect(await rpc<unknown[]>(app, intruder, "memory/list", { botId: ownerBot.id })).toEqual([]);
    expect(await rpc<string>(app, intruder, "memory/exportMarkdown", { botId: ownerBot.id })).toBe(
      "",
    );
    expect(await rpc<Array<{ id: string }>>(app, intruder, "capabilities/list")).not.toContainEqual(
      expect.objectContaining({ id: ownerCapability.id }),
    );
    expect(await rpc<Array<{ id: string }>>(app, intruder, "agentSkills/list")).not.toContainEqual(
      expect.objectContaining({ id: ownerAgentSkill.id }),
    );
    expect(await rpc<Array<{ id: string }>>(app, intruder, "connections/list")).not.toContainEqual(
      expect.objectContaining({ id: ownerConnection.connectionId }),
    );
    expect(
      await rpc<{ hits: unknown[] }>(app, intruder, "search/query", { q: ownerBot.name }),
    ).toEqual({ hits: [] });

    // These endpoints are deliberately idempotent for unknown IDs. Success must not mutate
    // a row in a different workspace or disclose whether it exists.
    await rpc(app, intruder, "capabilities/remove", { id: ownerCapability.id });
    await rpc(app, intruder, "connections/revoke", {
      connectionId: ownerConnection.connectionId,
    });
    expect(
      await db.capabilityInstall.findUnique({ where: { id: ownerCapability.id } }),
    ).not.toBeNull();
    expect(
      await asSystem(handles.prisma).connection.findUniqueOrThrow({
        where: { id: ownerConnection.connectionId },
      }),
    ).toMatchObject({ status: "connected", userId: ownerActor.userId });

    const ownerBotAfter = await asSystem(handles.prisma).bot.findUniqueOrThrow({
      where: { id: ownerBot.id },
    });
    expect(ownerBotAfter.name).toBe("Owner Bot");
    expect(
      await asSystem(handles.prisma).routine.findUniqueOrThrow({ where: { id: ownerRoutine.id } }),
    ).toMatchObject({ name: "Owner Routine" });
    expect(
      await asSystem(handles.prisma).scratchpadItem.findUniqueOrThrow({
        where: { id: ownerScratchpad.id },
      }),
    ).toMatchObject({ title: "Owner open work", notes: "private" });
    expect(
      await db.memoryDocument.findUniqueOrThrow({ where: { id: ownerMemory.id } }),
    ).toMatchObject({ content: "owner-only-memory" });

    // Destructive bot removal is checked last so an authorization regression is unmistakable.
    await expectDenied(app, intruder, "bots/removePreview", { botId: ownerBot.id });
    await expectDenied(app, intruder, "bots/remove", {
      botId: ownerBot.id,
      deleteMemories: true,
    });
    expect(
      await asSystem(handles.prisma).bot.findUnique({ where: { id: ownerBot.id } }),
    ).not.toBeNull();
  });

  it("hands a device's push token to the account that registers it last", async () => {
    const { app, loadPushToken, stamp } = get();
    const first = await signup(app, `push-first-${stamp}@rakazo.test`, "Push First");
    const second = await signup(app, `push-second-${stamp}@rakazo.test`, "Push Second");
    const firstUser = (await rpc<Actor>(app, first, "me")).userId;
    const secondUser = (await rpc<Actor>(app, second, "me")).userId;
    const device = "ExponentPushToken[shared-device]";

    await rpc(app, first, "notifications/registerPush", { token: device });
    // Another device, or unregistering, only ever touches the caller's own token.
    await rpc(app, second, "notifications/registerPush", { token: "ExponentPushToken[other]" });
    await rpc(app, second, "notifications/unregisterPush");
    await expect(loadPushToken(firstUser)).resolves.toBe(device);

    await rpc(app, second, "notifications/registerPush", { token: device });
    await expect(loadPushToken(secondUser)).resolves.toBe(device);
    await expect(loadPushToken(firstUser)).resolves.toBeUndefined();
    const multiline = await raw(app, first, "notifications/registerPush", {
      token: `${device}\nsession`,
    });
    expect(multiline.status).toBe(400);
  });

  // On the wire, the POST older phone apps send without a body arrives as an empty one.
  const emptyBody = { method: "POST", body: "" };

  it("ends the session when an older phone app signs out with an empty body", async () => {
    const { app, stamp } = get();
    const phone = await phoneSession(app, `phone-sign-out-${stamp}@rakazo.test`);
    const signedOut = await app.request("/api/auth/sign-out", {
      ...emptyBody,
      headers: { ...phone.headers, "content-type": "application/json", "content-length": "0" },
    });
    expect(signedOut.status).toBe(200);
    expect(await phone.me()).toBe(401);
  });

  it("accepts the deletion-code request older apps send with no body", async () => {
    const { app, stamp } = get();
    const phone = await phoneSession(app, `phone-deletion-code-${stamp}@rakazo.test`);
    const response = await app.request("/api/auth/request-account-deletion", {
      ...emptyBody,
      headers: { ...phone.headers, "content-length": "0" },
    });
    // A password account reaches the endpoint, which offers deletion by password instead.
    expect(await response.json()).toMatchObject({ code: "EMAIL_DELETION_UNAVAILABLE" });
  });

  it("still rejects a malformed auth body", async () => {
    const { app, stamp } = get();
    const phone = await phoneSession(app, `phone-malformed-${stamp}@rakazo.test`);
    const response = await app.request("/api/auth/sign-out", {
      method: "POST",
      headers: { ...phone.headers, "content-type": "application/json" },
      body: "{",
    });
    expect(response.status).toBe(400);
    expect(await phone.me()).toBe(200);
  });

  it("marks account and RPC replies as not cacheable, including errors", async () => {
    const { app, stamp } = get();
    const email = `phone-no-store-${stamp}@rakazo.test`;
    const phone = await phoneSession(app, email);
    const rpc = (path: string, headers: Record<string, string>) =>
      app.request(`/rpc/${path}`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ json: {} }),
      });
    const signIn = (password: string) =>
      app.request("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "rakazo://" },
        body: JSON.stringify({ email, password }),
      });
    const responses = {
      signIn: await signIn("password12"),
      wrongPassword: await signIn("wrong-pass"),
      blockedAuthPath: await app.request("/api/auth/organization/list"),
      oversizedAuthBody: await app.request("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": String(1024 * 1024) },
        body: "{}",
      }),
      me: await rpc("me", phone.headers),
      signedOutMe: await rpc("me", { origin: "rakazo://" }),
      unknownProcedure: await rpc("not-a-procedure", phone.headers),
    };

    expect(
      Object.fromEntries(
        Object.entries(responses).map(([name, response]) => [
          name,
          [response.status, response.headers.get("cache-control")],
        ]),
      ),
    ).toEqual({
      signIn: [200, "no-store"],
      wrongPassword: [401, "no-store"],
      blockedAuthPath: [404, "no-store"],
      oversizedAuthBody: [413, "no-store"],
      me: [200, "no-store"],
      signedOutMe: [401, "no-store"],
      unknownProcedure: [404, "no-store"],
    });
  });

  it("uses the bearer session over another account's session cookie", async () => {
    const { app, stamp } = get();
    const a = await phoneSession(app, `phone-cookie-a-${stamp}@rakazo.test`);
    const b = await phoneSession(app, `phone-cookie-b-${stamp}@rakazo.test`);
    const both = { ...b.headers, cookie: a.cookie, "content-type": "application/json" };
    const me = () =>
      app.request("/rpc/me", { method: "POST", headers: both, body: JSON.stringify({ json: {} }) });

    const signedIn = await me();
    expect(signedIn.status).toBe(200);
    expect(await signedIn.json()).toMatchObject({ json: { userId: b.userId } });

    const signedOut = await app.request("/api/auth/sign-out", {
      method: "POST",
      headers: both,
      body: "{}",
    });
    expect(signedOut.status).toBe(200);
    expect((await me()).status).toBe(401);
    expect(await a.me()).toBe(200);
  });

  it("accepts only signed bearer tokens, and every sign-in hands one out", async () => {
    const { app, handles, stamp } = get();
    const email = `phone-signed-${stamp}@rakazo.test`;
    const phone = await phoneSession(app, email);
    const me = async (token: string) =>
      (
        await app.request("/rpc/me", {
          method: "POST",
          headers: {
            origin: "rakazo://",
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ json: {} }),
        })
      ).status;
    const authJson = async (path: string, token: string, body: unknown) => {
      const response = await app.request(`/api/auth${path}`, {
        method: "POST",
        headers: {
          origin: "rakazo://",
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(200);
      const json = (await response.json()) as { token: string };
      expect(json.token).toBe(decodeURIComponent(response.headers.get("set-auth-token") ?? ""));
      return json.token;
    };

    const stored = await handles.prisma.session.findFirstOrThrow({
      where: { userId: phone.userId },
      select: { token: true },
    });
    expect(phone.token.startsWith(`${stored.token}.`)).toBe(true);
    expect(phone.token).toBe(decodeURIComponent(phone.setAuthToken));
    expect(await me(phone.token)).toBe(200);
    expect(await me(encodeURIComponent(phone.token))).toBe(200);

    // A token copied out of the session table, or given a forged signature, is not a session.
    expect(await me(stored.token)).toBe(401);
    expect(await me(`${stored.token}.${"A".repeat(43)}=`)).toBe(401);
    const rawSession = await app.request("/api/auth/get-session", {
      headers: { origin: "rakazo://", authorization: `Bearer ${stored.token}` },
    });
    expect(await rawSession.json()).toBeNull();

    const signedIn = await authJson("/sign-in/email", "", { email, password: "password12" });
    expect(await me(signedIn)).toBe(200);

    // Replacing the session on a password change hands the phone the signed replacement.
    const replaced = await authJson("/change-password", signedIn, {
      currentPassword: "password12",
      newPassword: "password34",
      revokeOtherSessions: true,
    });
    expect(replaced).not.toBe(signedIn);
    expect(await me(replaced)).toBe(200);
    expect(await me(signedIn)).toBe(401);
  });

  it("drops a push token when the session that registered it is revoked", async () => {
    const { app, loadPushToken, stamp } = get();
    const email = `push-sessions-${stamp}@rakazo.test`;
    const phone = await signup(app, email, "Push Sessions");
    const userId = (await rpc<Actor>(app, phone, "me")).userId;
    const token = "ExponentPushToken[phone]";
    await rpc(app, phone, "notifications/registerPush", { token });

    // Signing out or revoking other sessions elsewhere keeps the phone's token.
    await authPost(app, await signin(app, email), "/sign-out");
    await authPost(app, phone, "/revoke-other-sessions");
    await expect(loadPushToken(userId)).resolves.toBe(token);

    await authPost(app, await signin(app, email), "/revoke-other-sessions");
    await expect(loadPushToken(userId)).resolves.toBeUndefined();

    const relogged = await signin(app, email);
    await rpc(app, relogged, "notifications/registerPush", { token });
    await authPost(app, await signin(app, email), "/change-password", {
      currentPassword: "password12",
      newPassword: "password34",
      revokeOtherSessions: true,
    });
    await expect(loadPushToken(userId)).resolves.toBeUndefined();

    // Changing the password on the phone itself replaces its session; the token follows it.
    const samePhone = await signin(app, email, "password34");
    await rpc(app, samePhone, "notifications/registerPush", { token });
    await authPost(app, samePhone, "/change-password", {
      currentPassword: "password34",
      newPassword: "password56",
      revokeOtherSessions: true,
    });
    await expect(loadPushToken(userId)).resolves.toBe(token);
    await authPost(app, await signin(app, email, "password56"), "/revoke-other-sessions");
    await expect(loadPushToken(userId)).resolves.toBeUndefined();

    const signedIn = await signin(app, email, "password56");
    await rpc(app, signedIn, "notifications/registerPush", { token });
    await authPost(app, signedIn, "/revoke-sessions");
    await expect(loadPushToken(userId)).resolves.toBeUndefined();
  });

  it("does not deliver a push token after its session expires without a request", async () => {
    const { app, pushTokens, loadPushToken, handles, stamp } = get();
    const email = `push-expired-${stamp}@rakazo.test`;
    const phone = await signup(app, email, "Push Expired");
    const userId = (await rpc<Actor>(app, phone, "me")).userId;
    const token = "ExponentPushToken[expired-session]";
    await rpc(app, phone, "notifications/registerPush", { token });
    await handles.prisma.session.updateMany({
      where: { userId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      const push = new ExpoPushProvider(pushTokens, {
        sessionExpiresAt: (sessionId) => pushSessionExpiresAt(handles.prisma, sessionId),
      });
      await expect(
        push.deliver(
          { kind: "completion", title: "done", body: "secret", botId: "b", threadId: "t" },
          {
            operationId: "n",
            traceId: "n",
            spaceId: "w",
            userId,
            signal: new AbortController().signal,
          },
        ),
      ).resolves.toBe("undeliverable");
      expect(fetchMock).not.toHaveBeenCalled();
      await expect(loadPushToken(userId)).resolves.toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps approval rules private to each user in a shared Space", async () => {
    const { app, handles, stamp } = get();
    const owner = await signup(app, `approval-owner-${stamp}@rakazo.test`, "Approval Owner");
    const member = await signup(app, `approval-member-${stamp}@rakazo.test`, "Approval Member");
    const ownerActor = await rpc<Actor>(app, owner, "me");
    const memberActor = await rpc<Actor>(app, member, "me");

    await handles.prisma.member.deleteMany({ where: { userId: memberActor.userId } });
    await handles.prisma.member.create({
      data: {
        id: `approval-member-${stamp}`,
        organizationId: ownerActor.spaceId,
        userId: memberActor.userId,
        role: "member",
        createdAt: new Date(),
      },
    });
    const ownerRule = await rpc<{ id: string }>(app, owner, "approvalRules/set", {
      effect: "always_allow",
      matchKind: "tool",
      matchValue: "destination.write",
    });
    expect(await rpc<unknown[]>(app, member, "approvalRules/list")).toEqual([]);

    const memberRule = await rpc<{ id: string }>(app, member, "approvalRules/set", {
      effect: "deny",
      matchKind: "tool",
      matchValue: "gmail_send_email",
    });
    expect(await rpc<Array<{ id: string }>>(app, owner, "approvalRules/list")).toEqual([
      expect.objectContaining({ id: ownerRule.id }),
    ]);
    expect(await rpc<Array<{ id: string }>>(app, member, "approvalRules/list")).toEqual([
      expect.objectContaining({ id: memberRule.id }),
    ]);

    await rpc(app, member, "approvalRules/remove", { id: ownerRule.id });
    expect(
      await asSystem(handles.prisma).userActionApprovalRule.findUnique({
        where: { id: ownerRule.id },
      }),
    ).not.toBeNull();
  });

  it("saves an approval rule whose match value holds a NUL byte, by the value its row stores", async () => {
    const { app, stamp } = get();
    const owner = await signup(app, `approval-nul-${stamp}@rakazo.test`, "Approval NUL Owner");
    const matchKind = "tool";

    const saved = await rpc<RpcOutput<"approvalRules/set">>(app, owner, "approvalRules/set", {
      effect: "deny",
      matchKind,
      matchValue: "example\u0000send",
    });

    expect(saved.matchValue).toBe("example\uFFFDsend");
    // The stored spelling is the same match, so it replaces the rule instead of adding one.
    const replaced = await rpc<RpcOutput<"approvalRules/set">>(app, owner, "approvalRules/set", {
      effect: "always_allow",
      matchKind,
      matchValue: "example\uFFFDsend",
    });
    expect(replaced).toMatchObject({ effect: "always_allow" });
    expect(await rpc<unknown[]>(app, owner, "approvalRules/list")).toEqual([
      expect.objectContaining({ id: replaced.id }),
    ]);
  });

  it("rejects a rule edit after a Space stops following the displayed Account copy", async () => {
    const { app, stamp } = get();
    const cookie = await signup(app, `approval-target-${stamp}@rakazo.test`, "Approval Target");
    const { spaceId } = await rpc<Actor>(app, cookie, "me");
    const rule = { effect: "deny", matchKind: "tool", matchValue: "example_send" };
    const accountRule = await rpc<RpcOutput<"approvalRules/set">>(
      app,
      cookie,
      "approvalRules/set",
      rule,
      spaceId,
    );
    const read = () =>
      rpc<RpcOutput<"approvalRules/effective">>(
        app,
        cookie,
        "approvalRules/effective",
        {},
        spaceId,
      );
    const displayed = await read();
    expect(displayed.target).toEqual({ scope: "account", spaceId });

    await rpc(
      app,
      cookie,
      "spaceSettings/setOverride",
      { setting: "confirmations", enabled: true },
      spaceId,
    );
    await rpc(app, cookie, "autoReview/set", { mode: "never", scope: "space" }, spaceId);
    const response = await raw(
      app,
      cookie,
      "approvalRules/set",
      {
        ...rule,
        effect: "always_allow",
        expectedTarget: displayed.target,
      },
      spaceId,
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ json: { code: APPROVAL_RULES_CHANGED } });
    const current = await read();
    expect(current).toMatchObject({
      target: { scope: "space", spaceId },
      mode: "never",
      rules: [rule],
    });
    expect(current.rules[0]?.id).not.toBe(accountRule.id);
    await expect(
      rpc(app, cookie, "approvalRules/list", { scope: "account" }, spaceId),
    ).resolves.toEqual([accountRule]);
  });
}
