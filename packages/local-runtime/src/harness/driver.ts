import type { AgentProbe } from "@rakazo/contracts/stage-a";
import {
  AppServer,
  serverArgs,
} from "../../../adapters/src/providers/agent-cli/codex-app-server/index.js";
import { discoverAcp } from "../discovery/acp-probe.js";
import { AcpDriver } from "./acp-driver.js";
import type { SnapshotScope } from "./app-server.js";
import { appServer } from "./app-server.js";
import { geminiCapability } from "./gemini-channel.js";
import type { Harness, Wire } from "./session.js";

type Id = AgentProbe["agentId"];
export type HarnessDriver = {
  id: Id;
  names: string[];
  args: string[];
  probeArgs?: string[];
  instructionCapability?: string;
  protocols: readonly string[];
  probe: (wire: Wire, cwd?: string) => ReturnType<AppServer["discover"]>;
  createHarness: (wire: Wire, snapshot: SnapshotScope) => Harness;
};
function acp(id: Id, names: string[], args: string[]): HarnessDriver {
  return {
    id,
    names,
    args,
    protocols: ["acp-v1", "acp-v2"],
    probe: (wire, cwd) => discoverAcp(wire, cwd, id === "cursor"),
    createHarness: (wire, scope) => {
      if (scope.native) throw Error("native_approval_unavailable");
      return new AcpDriver(
        wire,
        id === "cursor",
        undefined,
        id === "gemini_cli" ? scope.gemini : undefined,
      );
    },
  };
}
export const drivers: Record<Id, HarnessDriver> = {
  codex: {
    id: "codex",
    names: ["codex"],
    args: serverArgs,
    protocols: ["app-server/stdio"],
    probe: (wire) => new AppServer(wire).discover(),
    createHarness: appServer,
  },
  claude_code: acp("claude_code", ["claude-agent-acp", "claude-code-acp"], []),
  gemini_cli: {
    ...acp("gemini_cli", ["gemini"], ["--acp"]),
    instructionCapability: geminiCapability,
  },
  cursor: acp("cursor", ["cursor-agent"], ["acp"]),
  dsh: {
    ...acp("dsh", ["dsh", "deepseekharness"], ["acp"]),
    protocols: ["acp-v1", "acp-v2", "dsh-headless-jsonl/v1"],
  },
  xiaomi: acp("xiaomi", ["mimo", "mimo-code"], ["acp", "--pure"]),
};
export const driverRegistry = {
  isAdmitted(id: Id, protocol?: string) {
    return Object.hasOwn(drivers, id) && (!protocol || drivers[id].protocols.includes(protocol));
  },
};
