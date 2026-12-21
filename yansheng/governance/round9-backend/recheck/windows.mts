// QA only, no workspace edits. Translate fixture inputs before Vitest consumes
// them. Leave all production source, test cases and assertions unchanged.
import config from "./isolated.mts";

const fixtureInputs = {
  "computers/computer-reuse": [
    [
      'path.join(process.cwd(), ".computer-reuse-")',
      'path.join(process.env.TEMP!, ".computer-reuse-")',
    ],
  ],
  "computers/sandbox/host-aware-sandbox": [
    ["new DesktopSandboxProvider()", "new DesktopSandboxProvider({root:tmpdir()})"],
    [
      "new DesktopSandboxProvider({ hostRoots: [hostRoot] })",
      "new DesktopSandboxProvider({root:tmpdir(),hostRoots:[hostRoot]})",
    ],
  ],
  "computers/sandbox/sandbox-conformance": [
    ["new DesktopSandboxProvider()", "new DesktopSandboxProvider({root:tmpdir()})"],
  ],
  "bots/child-bots": [
    [
      'dataDir: "/tmp/rakazo-destroy-bot-test"',
      'dataDir: path.join(tmpdir(),"rakazo-destroy-bot-test")',
    ],
  ],
  "integrations/plugin-connectors": [
    [
      "path: relative(root, path),",
      'path: relative(root, path).split(process.getBuiltinModule("path").sep).join("/"),',
    ],
  ],
  "providers/messaging/lark/lark-lazy-loading": [
    ["base.pathname", 'process.getBuiltinModule("url").fileURLToPath(base)'],
    [
      "const path = join(prefix, entry.name);",
      'const path = process.getBuiltinModule("path").posix.join(prefix, entry.name);',
    ],
  ],
  "providers/messaging/lark/lark-bundle": [
    [
      'path.join(root, "packages/adapters/src/messaging/messaging-platforms.ts")',
      '"./packages/adapters/src/messaging/messaging-platforms.ts"',
    ],
  ],
  "runs/assembly/prompt-version": [
    [
      'path.join(root, "packages/adapters/src/runs/assembly/prompt-version.ts")',
      '"./packages/adapters/src/runs/assembly/prompt-version.ts"',
    ],
  ],
};
config.plugins.push({
  name: "windows-fixture-inputs",
  enforce: "pre",
  transform(code, id) {
    if (process.platform !== "win32") return;
    for (const [name, changes] of Object.entries(fixtureInputs)) {
      if (!id.endsWith("/packages/adapters/src/" + name + ".test.ts")) continue;
      for (const [from, to] of changes) {
        if (!code.includes(from)) throw new Error("Unexpected test fixture " + name);
        code = code.replaceAll(from, to);
      }
      return { code, map: null };
    }
  },
});
export default config;
