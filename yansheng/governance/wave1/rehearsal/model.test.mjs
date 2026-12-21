import assert from "node:assert/strict";
import { test } from "node:test";
import { host, listen, modelServer, models } from "./model.mjs";

for (const protocol of ["chat/completions", "responses"]) {
  test("streams a function call over HTTP " + protocol, async () => {
    const server = modelServer({ phase: "tool-test" }, {});
    const port = await listen(server);
    try {
      const chat = protocol === "chat/completions";
      const tool = {
        name: "count_items",
        parameters: {
          type: "object",
          properties: { counts: { type: "array", items: { type: "integer" } } },
        },
      };
      const prompt = [{ role: "user", content: "Count 7 plus 9" }];
      const request = chat
        ? { messages: prompt, tools: [{ type: "function", function: tool }] }
        : { input: prompt, tools: [{ type: "function", ...tool }] };
      const res = await fetch("http://" + host + ":" + port + "/v1/" + protocol, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...request, model: models.main, stream: true }),
        redirect: "error",
      });
      assert.equal(res.status, 200);
      assert.match(res.headers.get("content-type"), /text\/event-stream/);
      const stream = (await res.text())
        .split("\n")
        .filter((l) => l.startsWith("data: ") && l !== "data: [DONE]")
        .map((l) => JSON.parse(l.slice(6)));
      if (chat) {
        const choices = stream.flatMap((p) => p.choices);
        const calls = choices.flatMap((c) => c.delta.tool_calls ?? []);
        assert.equal(calls[0].function.name, tool.name);
        assert.deepEqual(JSON.parse(calls.map((c) => c.function.arguments).join("")), {
          counts: [7, 9],
        });
        assert.equal(choices.at(-1).finish_reason, "tool_calls");
      } else {
        const completed = stream.at(-1);
        assert.equal(completed.type, "response.completed");
        const item = completed.response.output[0];
        assert.equal(item.name, tool.name);
        assert.equal(item.type, "function_call");
        const args = stream
          .filter((x) => x.type === "response.function_call_arguments.delta")
          .map((x) => x.delta)
          .join("");
        assert.equal(args, item.arguments);
        assert.deepEqual(JSON.parse(args), { counts: [7, 9] });
      }
    } finally {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
  });
}
