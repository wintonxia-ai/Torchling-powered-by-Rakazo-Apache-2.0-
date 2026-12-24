import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { register } from "tsx/esm/api";
import { WebSocket } from "../../../apps/api/node_modules/ws/wrapper.mjs";
import * as Y from "../../../apps/api/node_modules/yjs/dist/yjs.mjs";
import { HocuspocusProvider } from "../../../apps/web/node_modules/@hocuspocus/provider/dist/hocuspocus-provider.esm.js";

register();
const { createNativeServer, yjsPath, internalPath } = await import(
  "../../../apps/api/src/doc-collab/server.ts"
);
const { createAiEditor } = await import("../../../apps/api/src/doc-collab/ai-editor.ts");
const { seedNative, snapshot, restore } = await import(
  "../../../apps/api/src/doc-collab/schema.ts"
);

const origin = "https://collaboration.test";
class BrowserSocket extends WebSocket {
  constructor(url) {
    super(url, { origin });
  }
}
const paragraph = (doc) => doc.getXmlFragment("default").get(0).get(0);
const text = (doc) => paragraph(doc).toString();
const wait = (events, name) => once(events, name, { signal: AbortSignal.timeout(5000) });

test("native convergence over loopback WebSockets", { timeout: 25000 }, async (t) => {
  const roomId = randomUUID();
  const base = {
    org: "fixture",
    docId: randomUUID(),
    roomId,
    baseRevisionId: randomUUID(),
    baseEtag: "revision-one",
    globalEpoch: 1,
    userEpoch: 1,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  const seed = seedNative(
    Buffer.from(
      JSON.stringify({
        type: "doc",
        content: [
          {
            type: "paragraph",
            attrs: { blockId: "first" },
            content: [{ type: "text", text: "原文" }],
          },
        ],
      }),
    ),
  );
  let saved = snapshot(seed, 0, 1);
  seed.destroy();
  const used = new Set();
  let revoked = false;
  const api = {
    async authenticate(name, token) {
      assert.equal(name, roomId);
      if (revoked || used.has(token)) throw new Error("EXPIRED");
      used.add(token);
      return {
        actorType: token === "bot" ? "bot" : "human",
        displayName: `Member ${token[0]}`,
        color: "#654321",
        binding: {
          ...base,
          ticketId: randomUUID(),
          userId: token[0],
          sessionId: randomUUID(),
          memberId: randomUUID(),
          derivedPerm: token.startsWith("R") ? "comment" : "edit",
        },
      };
    },
    async verify(b) {
      if (revoked) throw new Error("REVOKED");
      return { ...b };
    },
    async load() {
      return structuredClone(saved);
    },
    async cas(b, next) {
      assert.equal(revoked, false);
      assert.equal(b.derivedPerm, "edit");
      assert.equal(next.stateSeq, saved.stateSeq);
      assert.equal(next.globalEpoch, saved.globalEpoch);
      saved = { ...structuredClone(next), stateSeq: next.stateSeq + 1 };
      return saved.stateSeq;
    },
  };
  let server;
  let url;
  const controlKey = randomUUID();
  const clients = new Set();
  const suggestions = [];
  const bots = {
    suggest: async (block) => {
      suggestions.push(block);
    },
    resolveRun: async (run) => ({ ...run, recalled: false }),
    directPolicy: async () => ({
      taskBound: true,
      explicitDocumentWrite: true,
      actorAndBotOrRole: true,
      allowed: true,
      approvalRequired: false,
      submittedOrApproved: false,
    }),
    patchPlan: async () => true,
    async casBot(batch, next) {
      assert.equal(batch.actorType, "bot");
      assert.ok(!JSON.stringify(batch).includes("ticketId"));
      assert.equal(next.stateSeq, saved.stateSeq);
      saved = { ...structuredClone(next), stateSeq: next.stateSeq + 1 };
      return saved.stateSeq;
    },
  };
  function ai(lines, key = controlKey) {
    return fetch(`http://127.0.0.1:${server.http.address().port}${internalPath}/ai`, {
      method: "POST",
      headers: { "Content-Type": "application/x-ndjson", Authorization: `Bearer ${key}` },
      body: `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
    });
  }
  async function start() {
    server = createNativeServer(api, { origin, controlKey, bots });
    server.http.listen(0, "127.0.0.1");
    await once(server.http, "listening");
    url = `ws://127.0.0.1:${server.http.address().port}${yjsPath}`;
  }
  t.after(async () => {
    for (const client of clients) client.destroy();
    await server.destroy();
  });
  function connect(token) {
    const doc = new Y.Doc(),
      events = new EventEmitter();
    const provider = new HocuspocusProvider({
      name: roomId,
      url,
      token,
      document: doc,
      WebSocketPolyfill: BrowserSocket,
      maxAttempts: 1,
      onAuthenticationFailed: () => events.emit("denied"),
      onAuthenticated: ({ scope }) => events.emit("scope", scope),
      onSynced: ({ state }) => {
        if (state) events.emit("ready");
      },
      onStateless: ({ payload }) => {
        const event = JSON.parse(payload);
        if (event.type === "acl.revoked") events.emit("acl", event);
        if (event.type === "persisted") events.emit("receipt", event.stateSeq);
      },
      onAwarenessUpdate: ({ states }) => {
        if (states.some((s) => s.user?.name === "Member A" && s.user.color === "#654321"))
          events.emit("presence");
      },
      onClose: () => events.emit("closed"),
    });
    const client = {
      doc,
      provider,
      events,
      destroy() {
        if (!clients.delete(client)) return;
        provider.destroy();
        doc.destroy();
      },
    };
    clients.add(client);
    return client;
  }
  await start();
  await t.test(
    "upgrade rejects query strings and other origins before authentication",
    async () => {
      for (const [address, from] of [
        [`${url}?unused=1`, origin],
        [url, "https://other.test"],
      ]) {
        const socket = new WebSocket(address, { origin: from });
        const [, response] = await wait(socket, "unexpected-response");
        assert.equal(response.statusCode, 403);
        response.resume();
        response.destroy();
      }
      assert.equal(used.size, 0);
    },
  );
  await t.test("only the first authentication frame can introduce a room", async () => {
    const socket = new BrowserSocket(url);
    await wait(socket, "open");
    const closed = wait(socket, "close");
    socket.send(
      Buffer.concat([Buffer.of(roomId.length), Buffer.from(roomId), Buffer.of(0, 0, 1, 0)]),
    );
    assert.equal((await closed)[0], 1008);
    assert.equal(used.size, 0);
  });
  await t.test("a bot cannot join the human socket", async () => {
    const bot = connect("bot");
    await wait(bot.events, "denied");
    bot.destroy();
    assert.equal(saved.stateSeq, 0);
  });
  const a = connect("A-one"),
    b = connect("B-one");
  await Promise.all([wait(a.events, "ready"), wait(b.events, "ready")]);
  assert.equal(text(a.doc), "原文");
  await t.test("frames cannot override member identity or persist awareness", async () => {
    const presence = wait(b.events, "presence");
    a.provider.awareness.setLocalStateField("user", { name: "other", color: "#ffffff" });
    await presence;
    assert.equal(saved.stateSeq, 0);
    assert.ok(!("awareness" in saved));
  });
  await t.test("same paragraph merges, with two durable receipts", async () => {
    const receipts = Promise.all([wait(a.events, "receipt"), wait(b.events, "receipt")]);
    const both = (client) => {
      const synced = () => {
        if (text(client.doc).length === 4) client.events.emit("merged");
      };
      client.doc.on("update", synced);
      return wait(client.events, "merged").finally(() => client.doc.off("update", synced));
    };
    const changes = Promise.all([both(a), both(b)]);
    paragraph(a.doc).insert(1, "甲");
    paragraph(b.doc).insert(1, "乙");
    assert.deepEqual((await receipts).flat().sort(), [1, 2]);
    await changes;
    assert.equal(text(a.doc), text(b.doc));
    assert.equal(text(b.doc), text(restore(saved)));
    assert.deepEqual(Y.encodeStateVector(a.doc), Y.encodeStateVector(b.doc));
  });
  await t.test("same-block change stops the bot and preserves its suggestion", async () => {
    let proposal;
    const bot = createAiEditor(
      server.room(roomId),
      {
        suggest: async (block) => {
          proposal = block;
        },
        resolveRun: async (run) => ({ ...run, recalled: false }),
        directPolicy: async () => ({
          taskBound: true,
          explicitDocumentWrite: true,
          actorAndBotOrRole: true,
          allowed: true,
          approvalRequired: false,
          submittedOrApproved: false,
        }),
        patchPlan: async () => true,
        casBot: async () => assert.fail("stale anchor"),
      },
      { ...base, runId: "run", userId: "user", botId: "bot", workId: "work", attemptId: "attempt" },
      { blockId: "first", start: 0, end: 1, original: "原" },
    );
    await bot.append("建议");
    const receipt = wait(a.events, "receipt");
    paragraph(a.doc).insert(0, "人");
    await receipt;
    assert.equal(await bot.flush(), "suggested");
    assert.equal(proposal.text, "建议");
    assert.equal(saved.stateSeq, 3);
  });
  await t.test("new connection uses fresh credentials and a clean document", async () => {
    a.destroy();
    const fresh = connect("A-two");
    await wait(fresh.events, "ready");
    assert.equal(text(fresh.doc), text(restore(saved)));
    fresh.destroy();
  });
  await t.test("comments cannot change the binary document", async () => {
    const reader = connect("R-one");
    const ready = wait(reader.events, "ready");
    assert.deepEqual(await wait(reader.events, "scope"), ["readonly"]);
    await ready;
    const closed = wait(reader.events, "closed");
    paragraph(reader.doc).insert(0, "拒绝");
    await closed;
    assert.equal(saved.stateSeq, 3);
    reader.destroy();
  });
  await t.test(
    "private stream writes authorized batches only, without a human ticket",
    async () => {
      const run = {
        roomId,
        docId: base.docId,
        org: base.org,
        userId: "fixture",
        runId: randomUUID(),
        workId: randomUUID(),
        attemptId: randomUUID(),
        botId: "bot",
      };
      const selection = { blockId: "first", start: 0, end: 1, original: "人" };
      const lines = [
        { run, selection },
        { text: "甲", flush: true },
        { text: "乙", flush: true },
      ];
      assert.equal((await ai(lines, "wrong")).status, 403);
      assert.equal(
        (
          await ai([
            { run: { ...run, ticketId: "human" }, selection },
            { text: "refused", flush: true },
          ])
        ).status,
        400,
      );
      assert.equal(suggestions.length, 0);
      const result = await ai(lines);
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), { batches: 2 });
      assert.equal(suggestions[1].text, "甲乙");
      assert.equal(saved.stateSeq, 5);
      assert.ok(text(restore(saved)).startsWith("甲乙"));
    },
  );
  await t.test(
    "private freeze removes only a targeted user, and refresh retires the remaining peers",
    async () => {
      const extra = connect("X-one");
      await wait(extra.events, "ready");
      const freeze = (event) =>
        fetch(`http://127.0.0.1:${server.http.address().port}${internalPath}/freeze`, {
          method: "POST",
          headers: { authorization: `Bearer ${controlKey}`, "content-type": "application/json" },
          body: JSON.stringify({ roomId, event }),
        });
      const notice = {
        type: "acl.revoked",
        docId: base.docId,
        newGlobalAclEpoch: 1,
        newUserAclEpoch: 2,
        targetUserId: "X",
        kind: "revoke_read",
        clientDirective: "purge_and_blank_immediately",
      };
      const received = wait(extra.events, "acl");
      const removed = wait(extra.events, "closed");
      assert.equal((await freeze(notice)).status, 204);
      assert.equal((await received)[0].kind, "revoke_read");
      await removed;
      extra.destroy();
      const refreshed = wait(b.events, "acl");
      const closed = wait(b.events, "closed");
      assert.equal((await freeze({ ...notice, newGlobalAclEpoch: 2 })).status, 204);
      const [event] = await refreshed;
      assert.equal(event.kind, "refresh");
      assert.equal(event.newUserAclEpoch, undefined);
      assert.equal(event.targetUserId, undefined);
      await closed;
    },
  );
  const expected = text(restore(saved));
  await t.test("restart from the last CAS without any store hook or publish", async () => {
    b.destroy();
    await server.destroy();
    await start();
    const fresh = connect("B-two");
    await wait(fresh.events, "ready");
    assert.equal(text(fresh.doc), expected);
    assert.deepEqual(Y.encodeStateVector(fresh.doc), saved.vector);
    const closed = wait(fresh.events, "closed");
    revoked = true;
    server.freeze(roomId);
    await closed;
    fresh.destroy();
  });
  await t.test("revoked generation closes and cannot reconnect or replay", async () => {
    const old = connect("B-two");
    await wait(old.events, "denied");
    old.destroy();
    assert.equal(saved.stateSeq, 5);
    assert.equal(text(restore(saved)), expected);
  });
});

test("a killed sidecar restores the last receipt from authenticated API callbacks", {
  timeout: 20000,
}, async (t) => {
  const binding = {
    org: "test",
    roomId: randomUUID(),
    docId: randomUUID(),
    memberId: "member",
    sessionId: "session",
    derivedPerm: "edit",
    globalEpoch: 1,
    userEpoch: 1,
    userId: "user",
    ticketId: "ticket",
    baseRevisionId: randomUUID(),
    baseEtag: "rev-example",
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  const apiKey = randomUUID(),
    controlKey = randomUUID();
  const doc = seedNative(
    Buffer.from(
      JSON.stringify({
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "base" }] }],
      }),
    ),
  );
  let stored = snapshot(doc, 0, 1);
  doc.destroy();
  const rpc = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${apiKey}` || req.method !== "POST") {
      res.writeHead(403).end();
      return;
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const reply = (result) =>
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
    if (req.url === `${internalPath}/authenticate`) {
      assert.equal(body.roomId, binding.roomId);
      assert.ok(body.credential);
      return reply({ actorType: "human", displayName: "A", color: "#336699", binding });
    }
    assert.deepEqual(body.binding, binding);
    if (req.url === `${internalPath}/verify`) return reply(binding);
    if (req.url === `${internalPath}/load`)
      return reply({
        ...stored,
        vector: Buffer.from(stored.vector).toString("base64"),
        update: Buffer.from(stored.update).toString("base64"),
      });
    if (req.url === `${internalPath}/cas`) {
      const { next } = body;
      assert.equal(next.stateSeq, stored.stateSeq);
      stored = {
        ...next,
        stateSeq: stored.stateSeq + 1,
        update: Buffer.from(next.update, "base64"),
        vector: Buffer.from(next.vector, "base64"),
      };
      return reply({ stateSeq: stored.stateSeq });
    }
    res.writeHead(404).end();
  });
  rpc.listen(0, "127.0.0.1");
  await once(rpc, "listening");
  const built = process.argv.includes("--built");
  const entry = new URL(
    built ? "../../../apps/api/dist/cli/doc-collab.js" : "../../../apps/api/src/cli/doc-collab.ts",
    import.meta.url,
  );
  let child, provider;
  t.after(() => {
    provider?.destroy();
    child?.kill("SIGKILL");
    rpc.closeAllConnections();
    rpc.close();
  });
  async function start() {
    child = fork(entry, [], {
      execArgv: built ? [] : ["--import", "tsx"],
      windowsHide: true,
      env: {
        DOC_COLLAB_PORT: "0",
        DOC_COLLAB_API_ORIGIN: `http://127.0.0.1:${rpc.address().port}`,
        DOC_COLLAB_API_KEY: apiKey,
        DOC_COLLAB_CONTROL_KEY: controlKey,
        DOC_COLLAB_PUBLIC_ORIGIN: origin,
      },
    });
    const [{ port }] = await wait(child, "message");
    const events = new EventEmitter();
    provider = new HocuspocusProvider({
      url: `ws://127.0.0.1:${port}${yjsPath}`,
      name: binding.roomId,
      token: randomUUID(),
      WebSocketPolyfill: BrowserSocket,
      maxAttempts: 1,
      onSynced: ({ state }) => {
        if (state) events.emit("ready");
      },
      onStateless: ({ payload }) => events.emit("receipt", JSON.parse(payload)),
    });
    await wait(events, "ready");
    return events;
  }
  const events = await start();
  const receipt = wait(events, "receipt");
  paragraph(provider.document).insert(4, "-saved");
  assert.deepEqual(await receipt, [{ type: "persisted", stateSeq: 1 }]);
  const exit = wait(child, "exit");
  child.kill("SIGKILL");
  await exit;
  provider.destroy();
  await start();
  assert.equal(text(provider.document), "base-saved");
  assert.ok(Buffer.from(Y.encodeStateVector(provider.document)).equals(stored.vector));
});
