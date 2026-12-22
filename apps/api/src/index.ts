import { checkSnapshot } from "@rakazo/core/node/stage-a-boot";

const snapshot = checkSnapshot("api");
if (snapshot) {
  const { start } = await import("./torchling/stage-a-composition/start.js");
  const { createRootLogger } = await import("@rakazo/logging/axiom");
  await start(snapshot, createRootLogger);
}
