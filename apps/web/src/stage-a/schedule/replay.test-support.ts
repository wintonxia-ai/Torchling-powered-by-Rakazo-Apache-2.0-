import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { onTestFinished } from "vitest";

// Keep test-only Hono code in the API package and exchange one JSON frame at a time.
export function scenario() {
  const worker = spawn(
    process.execPath,
    ["--import", "tsx", "apps/api/src/routes/stage-a/schedule/replay.test-support.mjs"],
    { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] },
  );
  const lines = createInterface({ input: worker.stdout })[Symbol.asyncIterator]();
  const exited = new Promise<void>((resolve) => worker.on("close", () => resolve()));
  onTestFinished(async () => {
    worker.stdin.end();
    await exited;
  });
  let previous: Promise<unknown> = Promise.resolve();
  function send<T = unknown>(method: string, ...args: string[]): Promise<T> {
    const result = previous.then(async () => {
      worker.stdin.write(`${JSON.stringify([method, ...args])}\n`);
      const line = await lines.next();
      if (line.done) throw Error("Replay stopped");
      const response = JSON.parse(line.value);
      if (response.error) throw Error("Rejected");
      return response.value as T;
    });
    previous = result.catch(() => {});
    return result;
  }
  return {
    request: async (path: string, role = "admin") => {
      const r = await send<{
        body: unknown;
        status: number;
        view: string | null;
        cache: string | null;
      }>("request", path, role);
      const headers = new Headers();
      if (r.view) headers.set("X-Torchling-Debug-View", r.view);
      if (r.cache) headers.set("Cache-Control", r.cache);
      return Response.json(r.body, { status: r.status, headers });
    },
    tool: () => send("tool"),
    edit: () => send("edit"),
    next: () => send("next"),
    revoke: () => send("revoke"),
    newRevision: () => send("newRevision"),
    auditTrail: (user: string) => send<string[]>("auditTrail", user),
  };
}
