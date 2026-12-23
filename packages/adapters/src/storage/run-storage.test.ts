import { expect, it } from "vitest";
import { READ_ONLY_AGENT_TOOLS } from "../runs/tools/run-tool-selection.js";
import { agentToolDefinitions } from "../runtime/pi/tools/pi-runtime-tools.js";
import { partitionTools } from "../tools/builtin-tool-bridge.js";
import { spaceTools } from "./storage.tool-definition.js";

it("presents only local file space tools through Pi and only lists and reads without writes", () => {
  const names = ["space_list", "space_read", "space_write"];
  expect(partitionTools(spaceTools).listed.map((t) => t.name)).toEqual(names);
  expect(new Set(agentToolDefinitions(spaceTools).keys())).toEqual(new Set(names));
  expect(names.filter((n) => READ_ONLY_AGENT_TOOLS.has(n))).toEqual(names.slice(0, 2));
  expect(JSON.stringify(spaceTools)).not.toMatch(
    /refresh_token|access_token|client_secret|userId|botId/,
  );
});
