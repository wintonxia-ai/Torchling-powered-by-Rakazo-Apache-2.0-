import type { Pool } from "@rakazo/db";
import type { Context, Hono } from "hono";
import { z } from "zod";
import {
  accessDraftDownload,
  enqueueDraft,
  prepareChatDispatch,
} from "../../../../yansheng/governance/bot-drafts.js";
import { requestBodyLimit } from "../http/request-body-limit.js";
import type { KeyCaller } from "./bot-access.js";

const draft = z.strictObject({
  grantId: z.uuid(),
  botId: z.string().min(1).max(200),
  project: z.string().min(1).max(200),
  task: z.string().min(1).max(200),
  body: z.string().min(1).max(8192),
});
export function mountProjectDraftRoute(
  app: Hono,
  pool: Pool,
  authenticate: (c: Context, next: (caller: KeyCaller) => Promise<Response>) => Promise<Response>,
  findBot: (caller: KeyCaller, id: string) => Promise<{ id: string; space: { id: string } }>,
) {
  const path = "/api/v1/torchling/project-drafts";
  const unavailable = (c: Context, trace: string) =>
    c.json({ error: "Download unavailable", traceId: trace }, 404, { "cache-control": "no-store" });
  app.post(path + "/:id/download-link", (c) =>
    authenticate(c, async (caller) => {
      const id = z.uuid().safeParse(c.req.param("id"));
      if (!id.success) return c.json({ error: "Invalid draft reference" }, 400);
      const check = await accessDraftDownload(pool, caller, id.data, "issue");
      if (!check.allowed || !check.token) return unavailable(c, check.traceId);
      return c.json({ url: path + "/downloads/" + check.token }, 201, {
        "cache-control": "no-store",
      });
    }),
  );
  app.get(path + "/downloads/:token", (c) =>
    authenticate(c, async (caller) => {
      const check = await accessDraftDownload(pool, caller, c.req.param("token") ?? "", "read");
      if (!check.allowed || check.body === undefined) return unavailable(c, check.traceId);
      const bytes = Buffer.from(check.body, "utf8");
      const headers = {
        "cache-control": "no-store",
        "content-type": "application/octet-stream",
        "accept-ranges": "bytes",
        "content-disposition": 'attachment; filename="draft.txt"',
      };
      const range = c.req.header("range");
      if (!range) return new Response(bytes, { headers });
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      const a = m?.[1] ?? "",
        b = m?.[2] ?? "";
      const start = a ? Number(a) : Math.max(0, bytes.length - Number(b));
      const end = a && b ? Math.min(Number(b), bytes.length - 1) : bytes.length - 1;
      if (
        !m ||
        (!a && !b) ||
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start > end ||
        start >= bytes.length
      )
        return new Response(null, {
          status: 416,
          headers: { ...headers, "content-range": "bytes */" + bytes.length },
        });
      return new Response(bytes.subarray(start, end + 1), {
        status: 206,
        headers: { ...headers, "content-range": `bytes ${start}-${end}/${bytes.length}` },
      });
    }),
  );
  const dispatchPath = "/api/v1/torchling/project-draft-dispatches";
  for (const [endpoint, prepare] of [
    [path, false],
    [dispatchPath, true],
  ] as const) {
    app.use(endpoint, requestBodyLimit(65536));
    app.post(endpoint, (c) =>
      authenticate(c, async (caller) => {
        const input = draft.safeParse(
          await c.req.json().catch((error: unknown) => {
            if (error instanceof SyntaxError) return null;
            throw error;
          }),
        );
        if (!input.success) return c.json({ error: "Invalid project draft" }, 400);
        const bot = await findBot(caller, input.data.botId);
        if (bot.id !== input.data.botId) return c.json({ error: "Use the registered bot id" }, 400);
        const request = {
          ...input.data,
          spaceId: bot.space.id,
          userId: caller.userId,
          keyId: caller.keyId,
        };
        if (prepare) {
          const dispatch = await prepareChatDispatch(pool, request);
          return c.json(dispatch, dispatch.allowed ? 201 : 403, { "cache-control": "no-store" });
        }
        const result = await enqueueDraft(pool, request);
        return c.json(result, result.queued ? 202 : 403, { "cache-control": "no-store" });
      }),
    );
  }
}
