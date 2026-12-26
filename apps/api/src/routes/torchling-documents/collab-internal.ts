import { randomBytes, timingSafeEqual } from "node:crypto";
import type { CollabEngine, RoomBinding } from "@rakazo/contracts/doc-engine";
import { requireDoc, roomState, withRoom } from "@rakazo/db/doc-engine";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { Docs } from "./acl-and-tickets.js";
import type { CollabServices } from "./collab-session.js";
import { receiveShadow } from "./office-review.js";

const operation = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["authorize", "authorize_write", "load"]) }),
  z.strictObject({
    action: z.literal("persist"),
    seq: z.number().int().safe().nonnegative(),
    update: z.string().max(11184812).base64(),
    vector: z.string().max(349528).base64(),
  }),
]);
const rpc = z.strictObject({ credential: z.string().min(32).max(4096), operation });
export type InternalKeys = Partial<Record<CollabEngine, string>>;

// Only mounted by the private listener. The sidecar cannot supply an actor or database key.
export function collabInternal(d: Docs, services: CollabServices, keys: InternalKeys) {
  const app = new Hono();
  app.onError((_e, c) => c.json({ ok: false }, 403));
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    requireDoc(!c.req.header("cookie") && !c.req.header("origin") && !new URL(c.req.url).search);
    await next();
  });
  for (const engine of ["yjs", "office"] as const) {
    const key = keys[engine];
    if (!key) continue;
    requireDoc(Buffer.byteLength(key) >= 32 && keys.yjs !== keys.office, "BAD_INTERNAL_KEY", 503);
    const authenticate: import("hono").MiddlewareHandler = async (c, next) => {
      const supplied = Buffer.from(c.req.header("authorization") ?? "");
      const expected = Buffer.from(`Bearer ${key}`);
      requireDoc(supplied.length === expected.length && timingSafeEqual(supplied, expected));
      await next();
    };
    if (engine === "yjs" && services.native) {
      const port = services.native;
      app.post(
        "/internal/doc-collab/yjs/:method",
        authenticate,
        bodyLimit({ maxSize: 12 * 1024 * 1024 }),
        async (c) => {
          const body = await c.req.json();
          const method = c.req.param("method");
          if (method === "authenticate") {
            const input = z
              .strictObject({ roomId: z.uuid(), credential: z.string().length(43) })
              .parse(body);
            return c.json(await port.authenticate(input.roomId, input.credential));
          }
          const b: RoomBinding = body.binding;
          requireDoc(b?.org === d.org);
          if (method === "verify") return c.json(await port.verify(b));
          if (method === "load") {
            const s = await port.load(b);
            return c.json({
              ...s,
              update: Buffer.from(s.update).toString("base64"),
              vector: Buffer.from(s.vector).toString("base64"),
            });
          }
          requireDoc(method === "cas");
          const next = z
            .strictObject({
              stateSeq: z.number().int().nonnegative(),
              globalEpoch: z.number().int().positive(),
              update: z.string().max(11184812).base64(),
              vector: z.string().max(349528).base64(),
            })
            .parse(body.next);
          return c.json({
            stateSeq: await port.cas(b, {
              ...next,
              update: Buffer.from(next.update, "base64"),
              vector: Buffer.from(next.vector, "base64"),
            }),
          });
        },
      );
      continue;
    }
    if (engine === "office" && services.officeConfig) {
      const config = services.officeConfig;
      // Only the isolated document relay can fetch this shell. It also proxies a fixed
      // same-origin POST /office-host/session to the authenticated RPC below.
      app.get("/office-host", authenticate, (c) => {
        const parentOrigin = new URL(d.origin).origin;
        const nonce = randomBytes(18).toString("base64");
        // Keep script-src locked to the per-response nonce + 'self' (never 'unsafe-inline').
        // Remaining onmousewheel="" / unload notices originate inside upstream ONLYOFFICE
        // documentserver:10.0.0 vendor bundles and must not be silenced by relaxing CSP/sandbox.
        c.header(
          "Content-Security-Policy",
          `default-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors ${parentOrigin}; script-src 'nonce-${nonce}' 'self'; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-src 'self'`,
        );
        c.header("Referrer-Policy", "no-referrer");
        c.header(
          "Permissions-Policy",
          "camera=(), microphone=(), geolocation=(), payment=(), usb=(), accelerometer=(), gyroscope=(), magnetometer=(), display-capture=()",
        );
        return c.html(`<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"><title>协作文档</title>
          <style>html,body,#editor{height:100%;margin:0}</style></head><body><div id="editor"></div>
          <script src="/web-apps/apps/api/documents/api.js"></script>
          <script nonce="${nonce}">
          const main=${JSON.stringify(parentOrigin)};
          let editor, sessionId;
          const report=(type,id)=>parent.postMessage({type,id,sessionId},main);
          addEventListener("message",async e=>{
            const data=e.data;
            if(editor && e.origin===location.origin && e.source===document.querySelector("iframe")?.contentWindow && data?.type==="torchling.office.review"){
              report(data.type,data.id);
              return;
            }
            if(sessionId || e.origin!==main || e.source!==parent || data?.type!=="torchling.office.init" || !data.sessionId)return;
            sessionId=data.sessionId;
            try {
              const response=await fetch("/office-host/session",{method:"POST",headers:{"content-type":"application/json"},cache:"no-store",credentials:"omit",redirect:"error",body:JSON.stringify({roomId:data.roomId,credential:data.token})});
              if(!response.ok)throw Error();
              const config=await response.json();
              editor=new DocsAPI.DocEditor("editor",{...config,events:{onDocumentReady:()=>report("torchling.office.ready"),onError:()=>report("torchling.office.disconnect")}});
            }catch{report("torchling.office.disconnect");}
          });
          addEventListener("pagehide",()=>editor?.destroyEditor());
          </script></body></html>`);
      });

      app.post(
        "/internal/doc-collab/office/candidate",
        authenticate,
        bodyLimit({ maxSize: 30 * 1024 * 1024 }),
        async (c) => c.json(await receiveShadow(d, await c.req.json())),
      );
      app.post("/internal/collab/office", authenticate, bodyLimit({ maxSize: 2048 }), async (c) => {
        const { credential, roomId } = z
          .strictObject({ credential: z.string().length(43), roomId: z.uuid() })
          .parse(await c.req.json());
        const b = await services.resolveCredential?.("office", credential);
        requireDoc(b && b.org === d.org && b.roomId === roomId);
        return c.json(await config(b));
      });
      continue;
    }
    if (services.bootstrap) continue;
    app.post(
      `/internal/collab/${engine}`,
      authenticate,
      bodyLimit({ maxSize: 12 * 1024 * 1024 }),
      async (c) => {
        const { credential, operation: op } = rpc.parse(await c.req.json());
        requireDoc(services.resolveCredential && services.ports[engine]);
        const b = await services.resolveCredential(engine, credential);
        requireDoc(b.org === d.org);
        const writing = op.action === "authorize_write" || op.action === "persist";
        if (op.action === "persist") {
          requireDoc(engine === "yjs" && services.validateState);
          await withRoom(d.pool, engine, b, true, async () => undefined);
          const state = {
            update: Buffer.from(op.update, "base64"),
            vector: Buffer.from(op.vector, "base64"),
          };
          requireDoc(
            state.update.length > 0 &&
              state.update.length <= 8388608 &&
              state.vector.length > 0 &&
              state.vector.length <= 262144,
          );
          await services.validateState(state);
          const seq = await withRoom(d.pool, engine, b, true, async ({ tx }) => {
            const result = await tx.query(
              `update a_doc_collab_rooms set y_update=$6,y_vector=$7,state_seq=state_seq+1,updated_at=clock_timestamp()
      where org=$1 and doc_id=$2 and room_id=$3 and state_seq=$4 and global_epoch=$5 and phase='active' and engine='yjs' and expires_at>clock_timestamp() returning state_seq`,
              [b.org, b.docId, b.roomId, op.seq, b.globalEpoch, state.update, state.vector],
            );
            requireDoc(result.rowCount, "STALE_COLLAB_STATE", 409);
            return Number(result.rows[0].state_seq);
          });
          return c.json({ ok: true, seq });
        }
        const data = await withRoom(d.pool, engine, b, writing, async ({ tx }) => {
          if (op.action !== "load")
            return { mode: b.derivedPerm, expiresAt: b.expiresAt, roomId: b.roomId };
          requireDoc(engine === "yjs");
          const state = await roomState(tx, b);
          return {
            seq: state.seq,
            update: state.update.toString("base64"),
            vector: state.vector.toString("base64"),
          };
        });
        return c.json({ ok: true, ...data });
      },
    );
  }
  return app;
}
