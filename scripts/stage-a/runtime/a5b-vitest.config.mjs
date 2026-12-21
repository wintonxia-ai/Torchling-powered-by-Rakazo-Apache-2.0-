import { fileURLToPath } from "node:url";

const source = (path) => fileURLToPath(new URL(path, import.meta.url));
export default {
  resolve: {
    conditions: ["development"],
    alias: {
      "#a5b-gateway": source("../../../apps/api/src/torchling/stage-a-gateway/gateway.ts"),
      "#a5b-fixtures": source("../../../packages/local-runtime/src/queue/fixtures.ts"),
      "@rakazo/local-runtime": source("../../../packages/local-runtime/src/bootstrap/index.ts"),
    },
  },
  test: {
    environment: "node",
    testTimeout: 30000,
    include: [
      "scripts/stage-a/runtime/a5b-*.test.mts",
      "packages/local-runtime/src/**/*.test.ts",
      "packages/adapters/src/providers/agent-cli/codex-app-server/*.test.ts",
      "apps/api/src/torchling/stage-a-gateway/*.test.ts",
      "apps/web/src/stage-a/runtime/*.test.ts",
      "packages/db/src/stage-a/runtime/*.test.ts",
    ],
  },
};
