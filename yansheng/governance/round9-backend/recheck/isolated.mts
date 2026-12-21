// Keep the original suite and all assertions. Windows aliases uppercase and lowercase
// proxy names, so Vitest's stubEnv cleanup can retain a test proxy in a shared process.
import config from "../../../../vitest.config.ts";

const fixtures = [
  "packages/adapters/src/web/web-ssrf.test.ts",
  "packages/adapters/src/network/proxy-dispatcher.test.ts",
  "packages/adapters/src/runtime/pi/models/pi-openai-compatible-provider.test.ts",
];
const projects = config.test.projects;
const shared = projects.find((p) => p.test.name === "shared").test;
const isolated = projects.find((p) => p.test.name === "isolated").test;
for (const file of fixtures) {
  if (!shared.exclude.includes(file)) {
    shared.exclude.push(file);
    isolated.include.push(file);
  }
}
export default config;
