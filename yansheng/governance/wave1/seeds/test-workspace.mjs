// Only this verification harness uses testkit's workspace dependencies. Load
// through the public exports map as ESM so DB consumers share one tenant context.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const dependencies = createRequire(
  new URL("../../../../packages/testkit/package.json", import.meta.url),
);
export const adaptersProbe = dependencies.resolve("@rakazo/adapters/test-torchling");
export const dbUrl = pathToFileURL(dependencies.resolve("@rakazo/db")).href;
export const db = await import(dbUrl);
export const adapters = await import(pathToFileURL(dependencies.resolve("@rakazo/adapters")).href);
export const probe = await import(pathToFileURL(adaptersProbe).href);
export const api = await import(
  pathToFileURL(dependencies.resolve("@rakazo/api/test-torchling")).href
);
