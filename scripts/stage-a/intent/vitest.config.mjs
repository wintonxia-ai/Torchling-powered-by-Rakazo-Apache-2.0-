// Run the former API boundary specifications with synthetic authority, billing and evidence.
export default {
  test: {
    environment: "node",
    setupFiles: [
      "./packages/testkit/src/pin-test-env.ts",
      "./apps/api/src/routes/stage-a/intent/review.test-support.ts",
    ],
    include: [
      "apps/api/src/routes/torchling-work/work.test.ts",
      "apps/api/src/routes/torchling-work/bot-delivery.test.ts",
      "apps/api/src/routes/torchling-workflows/workflow.test.ts",
    ],
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
  },
};
