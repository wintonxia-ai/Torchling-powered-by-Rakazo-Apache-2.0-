import { once } from "node:events";
import { PassThrough } from "node:stream";
import { expect, it } from "vitest";
import { AppServer } from "./index.js";

function peer(returned: string | undefined) {
  const stdin = new PassThrough(),
    stdout = new PassThrough();
  const calls: { method: string; params: { model?: string } }[] = [];
  const thread = { id: "t", cwd: "workspace", turns: [], status: { type: "idle" } };
  stdin.on("data", (data) => {
    const msg = JSON.parse(data.toString());
    calls.push(msg);
    if (msg.id === undefined) return;
    const result =
      msg.method === "account/read"
        ? { account: {} }
        : msg.method === "model/list"
          ? { data: [{ id: "A" }, { id: "B" }] }
          : msg.method === "thread/read"
            ? { thread }
            : msg.method === "turn/start"
              ? { turn: { id: "turn" } }
              : { thread, model: returned };
    stdout.write(`${JSON.stringify({ id: msg.id, result })}\n`);
  });
  const exit = once(stdin, "finish").then(() => {
    stdout.end();
    return { code: 0, signal: null };
  });
  return { app: new AppServer({ stdin, stdout, exit }), calls };
}
for (const method of ["thread/start", "thread/resume"]) {
  it.each(["A", "B", undefined] as const)(
    `${method} pins the model when response is %s`,
    async (model) => {
      const { app, calls } = peer(model);
      try {
        await app.probe("A");
        const attempt =
          method === "thread/start"
            ? app.open("workspace", "A")
            : app.resume("t", "workspace", true);
        if (model === "A") {
          expect(await attempt).toBe("t");
          await app.prompt("go");
          expect(calls.filter((c) => c.method === "turn/start").map((c) => c.params.model)).toEqual(
            ["A"],
          );
        } else {
          await expect(attempt).rejects.toThrow(/MODEL_MISMATCH/);
          await expect(app.prompt("go")).rejects.toThrow();
          expect(calls.some((c) => c.method === "turn/start")).toBe(false);
        }
        expect(calls.find((c) => c.method === method)?.params.model).toBe("A");
      } finally {
        await app.close();
      }
    },
  );
}
