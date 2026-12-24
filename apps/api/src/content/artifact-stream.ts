import type { Actor } from "@rakazo/contracts";
import { runAsTenant } from "@rakazo/db";
import { byteRange } from "../routes/governance/rich-file-preview.js";

export type BinaryArtifact = {
  size: number;
  open(signal: AbortSignal): AsyncIterable<Uint8Array>;
};

export function artifactResponse(req: Request, actor: Actor, file: BinaryArtifact) {
  const { size } = file;
  const range = req.headers.get("range") ?? undefined;
  const span = byteRange(range, size);
  const headers = new Headers({
    "Content-Type": "application/octet-stream",
    "Content-Disposition": "attachment",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (!span || range === "") {
    headers.set("Content-Range", `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  const { start, end } = span;
  headers.set("Content-Length", String(end - start + 1));
  if (range) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  const stop = new AbortController();
  const signal = AbortSignal.any([req.signal, stop.signal]);
  // Sealed objects must be opened in order. Skip preceding authenticated
  // chunks without retaining them, then release the source at the end of the range.
  async function* selected() {
    let offset = 0;
    signal.throwIfAborted();
    for await (const chunk of file.open(signal)) {
      signal.throwIfAborted();
      const next = offset + chunk.length;
      if (next > start && offset <= end)
        yield chunk.subarray(Math.max(0, start - offset), end + 1 - offset);
      offset = next;
      if (offset > end) return;
    }
    if (offset <= end) throw Error("Incomplete artifact");
  }
  const chunks = selected();
  const finish = () => runAsTenant(actor, () => chunks.return(undefined));
  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const aborted = () => {
          controller.error(req.signal.reason);
          stop.abort();
          void finish().catch(() => {
            /* The request has already closed. */
          });
        };
        if (req.signal.aborted) aborted();
        else req.signal.addEventListener("abort", aborted, { once: true, signal: stop.signal });
      },
      async pull(controller) {
        try {
          const next = await runAsTenant(actor, () => chunks.next());
          if (next.done) {
            stop.abort();
            controller.close();
          } else controller.enqueue(next.value);
        } catch (error) {
          stop.abort();
          controller.error(error);
        }
      },
      async cancel() {
        stop.abort();
        await finish();
      },
    },
    { highWaterMark: 0 },
  );
  return new Response(body, { status: range ? 206 : 200, headers });
}
