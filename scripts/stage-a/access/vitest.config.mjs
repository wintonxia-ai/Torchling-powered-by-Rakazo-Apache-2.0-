export default {
  test: {
    include: ["scripts/stage-a/access/*.test.ts"],
    execArgv: ["--import", "tsx"],
    isolate: true,
  },
};
