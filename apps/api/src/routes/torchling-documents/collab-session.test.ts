import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { OfficeCollabProvider } from "@rakazo/adapters/doc-engine";
import type { CollabPort, DocumentOpenTicket } from "@rakazo/contracts/doc-engine";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import {
  assembleCollab,
  nativeTunnel,
  yjsPath,
} from "../../torchling/stage-a-composition/collab-runtime.js";
import type { Docs } from "./acl-and-tickets.js";
import { collabInternal } from "./collab-internal.js";
import { chooseEngine, describeTicket, mountCollabSession } from "./collab-session.js";

const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
it("limits native and office admission by extension, content type, owner and size", () => {
  expect(chooseEngine("xlsx", mime, "private_disk", 20971520)).toBe("office");
  expect(chooseEngine("xlsx", mime, "private_disk", 20971521)).toBeUndefined();
  expect(chooseEngine("xlsm", mime, "private_disk", 123)).toBeUndefined();
  expect(chooseEngine("native", "text/plain", "enterprise_standard", 40)).toBeUndefined();
  expect(chooseEngine("native", "text/plain", "private_disk", 40)).toBe("yjs");
  expect(chooseEngine("docx", mime, "private_disk", 40)).toBeUndefined();
});
it("keeps legacy history out and redacts large or unavailable edit sessions", () => {
  const port = { engine: "office" } as CollabPort;
  const d = {
    collab: { ports: { office: port }, admit: () => true, freezeWrites: () => false },
  } as unknown as Docs;
  const t = {
    docId: randomUUID(),
    derivedPerm: "edit",
    ext: "xlsx",
    detectedMime: mime,
    sizeBytes: 42,
    saveUrl: "legacy",
    sourceLabel: "private_disk",
    expiresAt: new Date(Date.now() + 120000).toISOString(),
  } as DocumentOpenTicket;
  expect(describeTicket(d, t, true)).toBe(t);
  expect(describeTicket(d, t)).toMatchObject({
    saveUrl: undefined,
    collab: { engine: "office", mode: "edit" },
  });
  if (d.collab) d.collab.admit = () => false;
  expect(describeTicket(d, t)).toMatchObject({
    saveUrl: undefined,
    derivedPerm: "read",
    sheetPreview: true,
  });
});
it("does not expose internal RPC on the public router or resolve an unauthenticated credential", async () => {
  const app = new Hono(),
    resolveCredential = vi.fn();
  const d = {} as Docs;
  mountCollabSession(app, d);
  const privateApp = collabInternal(
    d,
    { ports: {}, admit: () => true, freezeWrites: () => false, resolveCredential },
    { yjs: "a".repeat(44) },
  );
  const path = "/internal/collab/yjs";
  expect((await app.request(path, { method: "POST" })).status).toBe(404);
  expect((await privateApp.request(path, { method: "POST" })).status).toBe(403);
  expect(resolveCredential).not.toHaveBeenCalled();
});

it("mounts the typed Office fixture and service credentials on the private listener only", async () => {
  const provider: OfficeCollabProvider = {
    async createConfig() {
      return {};
    },
    async verifyDownload() {},
    async verifyCallback() {
      return { kind: "presence", documentKey: "fixture", participantIds: [] };
    },
    async forceSave() {},
    async drop() {},
  };
  const office: CollabPort = {
    engine: "office",
    open: vi.fn(),
    freeze: vi.fn(),
    close: vi.fn(),
    checkpoint: vi.fn(),
    revoke: vi.fn(),
  };
  const d = {} as Docs;
  const { app, ports } = assembleCollab(d, {
    keys: { office: "x".repeat(40) },
    gate: "missing-fixture",
    privatePort: 8178,
    factories: {
      officeProvider: provider,
      createOfficePort: (_docs, p) => {
        expect(p).toBe(provider);
        return office;
      },
      mountOfficePrivate: (privateRouter, _docs, p) => {
        privateRouter.post("/callback", async (c) =>
          c.text((await p.verifyCallback(c.req.raw)).kind),
        );
      },
      admit: () => true,
      resolveCredential: vi.fn(),
    },
  });
  expect(ports.office).toBe(office);
  expect(d.collab?.freezeWrites()).toBe(true);
  expect(await (await app.request("/callback", { method: "POST" })).text()).toBe("presence");
  const pub = new Hono();
  mountCollabSession(pub, d);
  expect((await pub.request("/callback", { method: "POST" })).status).toBe(404);
});
it("relays native binary frames over 2048 bytes without forwarding application credentials", async () => {
  const backend = createServer(),
    gateway = createServer(),
    abort = new AbortController();
  const ws = new WebSocketServer({ server: backend, path: yjsPath, perMessageDeflate: false });
  let seen: Record<string, unknown> = {};
  ws.on("connection", (s, r) => {
    seen = r.headers;
    s.on("message", (data) => s.send(data));
  });
  const listen = async (server: ReturnType<typeof createServer>) => {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error("missing tcp address");
    return `127.0.0.1:${addr.port}`;
  };
  const addr = await listen(backend);
  const tunnel = nativeTunnel(`http://${addr}`, abort.signal);
  gateway.on("upgrade", (r, s, h) => void tunnel(r, s, h));
  const dest = await listen(gateway);
  const peer = new WebSocket(`ws://${dest}${yjsPath}`, {
    origin: "https://app.example.test",
    headers: { cookie: "session=fixture", authorization: "fixture" },
  });
  try {
    await once(peer, "open");
    const body = Buffer.alloc(4096, 37);
    peer.send(body);
    expect((await once(peer, "message"))[0]).toEqual(body);
    expect(seen).toMatchObject({ origin: "https://app.example.test", host: addr });
    expect(seen.cookie).toBeUndefined();
    expect(seen.authorization).toBeUndefined();
  } finally {
    peer.terminate();
    abort.abort();
    ws.close();
    gateway.close();
    backend.close();
  }
});
