import { randomUUID } from "node:crypto";
import type { ClientVerification, Completion } from "@rakazo/adapters/external-ai-org";
import { runStrictTurn } from "@rakazo/adapters/external-ai-org";
import type { ExternalMessage } from "@rakazo/contracts/external-ai-org";
import { ExternalError, filterConfidential } from "@rakazo/contracts/external-ai-org";
import { withAbort } from "@rakazo/core";
import type { Pool } from "@rakazo/db";
import type { Access } from "@rakazo/db/external-ai-org";
import { admit, commitTurn, release, turnContext } from "@rakazo/db/external-ai-org";
import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { StreamSignals } from "./acl.js";
import type { GatewayEnv } from "./auth.js";
import type { Signer } from "./tools-proxy.js";
import { checkMedia, loadImages, readTool } from "./tools-proxy.js";

export type Gateway = {
  pool: Pool;
  signals: StreamSignals;
  complete: Completion;
  signer: Signer;
  verification?: ClientVerification;
  key: Buffer;
  price: number;
};
export async function messages(
  c: Context<GatewayEnv>,
  g: Gateway,
  a: Access,
  id: string,
  message: ExternalMessage,
) {
  const { pool, signals, price } = g;
  checkMedia(message, a.client.allowedMediaHosts);
  const requestId = randomUUID(),
    ticket = await signals.register(a);
  let ctx: Awaited<ReturnType<typeof turnContext>>;
  try {
    ctx = await turnContext(pool, a, id);
    await admit(pool, a, requestId, price);
  } catch (e) {
    ticket.remove();
    throw e;
  }
  const { session, policy, procedures } = ctx;
  const pos = a.client.nodes.findIndex(
    (n) => n.nodeId === session.currentNode && n.botId === session.currentBotId,
  );
  const node = a.client.nodes[pos],
    next = a.client.nodes[pos + 1];
  c.header("X-Accel-Buffering", "no");
  return streamSSE(c, async (stream) => {
    const disconnect = new AbortController();
    stream.onAbort(() => disconnect.abort());
    const signal = AbortSignal.any([
      c.req.raw.signal,
      disconnect.signal,
      ticket.signal,
      AbortSignal.timeout(29000),
    ]);
    let charged = false;
    const emit = async (event: string, data: unknown) => {
      signal.throwIfAborted();
      await withAbort(
        stream.writeSSE({ event, data: JSON.stringify(filterConfidential(data, a.claims.role)) }),
        signal,
      );
    };
    try {
      if (!node) throw new ExternalError(503, "SERVICE_OFFLINE");
      signal.throwIfAborted();
      const images = await loadImages(message, a.client.allowedMediaHosts, signal);
      const { tokens, output } = await withAbort(
        runStrictTurn({
          claims: a.claims,
          policy,
          procedures,
          message,
          images,
          registered: a.client.tools.map((t) => t.toolId),
          nextNode: next?.nodeId,
          read: async () => message.read && readTool(a, message.read, g.signer, requestId, signal),
          complete: g.complete,
          signal,
        }),
        signal,
      );
      const stage = next && output.nodeId === next.nodeId ? next : node;
      const question = output.question
        ? { ...output.question, version: session.version + 1 }
        : undefined;
      const result = await commitTurn(
        pool,
        a,
        session,
        {
          requestId,
          node: stage,
          card: output.card,
          question,
          tokens,
          costMicros: price,
          audit: {
            role: a.claims.role,
            epoch: a.claims.acl_epoch,
            node: stage.nodeId,
            outOfScope: output.outOfScope,
            schema: output.draft?.schemaId,
            digest: output.draft?.payloadSha256,
          },
        },
        g.key,
        signal,
      );
      charged = true;
      if (stage !== node || session.turnSeq === 0)
        await emit("stage_changed", {
          nodeId: stage.nodeId,
          nodeName: stage.nodeName,
          botName: stage.botName,
        });
      let seq = 0;
      for (const text of output.text.match(/[\s\S]{1,256}/gu) ?? [])
        await emit("delta", { seq: ++seq, text });
      if (output.card) await emit("companion_card", output.card);
      if (output.draft) await emit("structured_draft", output.draft);
      if (question) await emit("confirm_required", question);
      await emit("done", { ...result, outOfScope: output.outOfScope, usageTokens: tokens });
    } catch (error) {
      const reason = signal.aborted ? signal.reason : error;
      const code = reason instanceof ExternalError ? reason.code : "SERVICE_UNAVAILABLE";
      if (!stream.aborted)
        await stream.writeSSE({ event: "error", data: JSON.stringify({ code, message: code }) });
    } finally {
      ticket.remove();
      await release(pool, a, requestId, charged ? 0 : price);
    }
  });
}
