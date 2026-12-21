import { createInterface } from "node:readline";
import { scenario } from "./fixture.ts";

const rig = scenario();
for await (const line of createInterface({ input: process.stdin })) {
  const [method, ...args] = JSON.parse(line);
  try {
    if (
      !["request", "tool", "next", "revoke", "edit", "auditTrail", "newRevision"].includes(method)
    )
      throw Error();
    let value = await rig[method](...args);
    if (method === "request")
      value = {
        body: await value.json(),
        status: value.status,
        view: value.headers.get("X-Torchling-Debug-View"),
        cache: value.headers.get("Cache-Control"),
      };
    process.stdout.write(`${JSON.stringify({ value })}\n`);
  } catch {
    process.stdout.write('{"error":true}\n');
  }
}
