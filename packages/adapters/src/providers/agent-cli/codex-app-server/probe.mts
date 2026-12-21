import { once } from "node:events";
import { AppServer } from "./index.js";

// Separate peer. stdout is the RPC wire and stderr contains a capability result only.
const server = new AppServer({
  stdin: process.stdout,
  stdout: process.stdin,
  exit: once(process.stdin, "end").then(() => ({ code: 0, signal: null })),
});
const feature = await server.probe("gpt-5");
process.stderr.write(JSON.stringify(feature));
process.stdout.end();
