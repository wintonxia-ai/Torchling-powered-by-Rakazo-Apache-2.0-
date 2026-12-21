import { expect, it } from "vitest";
import { READ_ONLY_AGENT_TOOLS } from "../runs/tools/run-tool-selection.js";
import { agentToolDefinitions } from "../runtime/pi/tools/pi-runtime-tools.js";
import { partitionTools } from "../tools/builtin-tool-bridge.js";
import { storageTools } from "./storage.tool-definition.js";

it("presents all five individually through Pi and classifies only list and read as read-only", () => {
  const names = [
    "gdrive_list",
    "gdrive_read",
    "gdrive_upload",
    "gdrive_mkdir",
    "gdrive_move_or_delete",
  ];
  expect(partitionTools(storageTools).listed.map((t) => t.name)).toEqual(names);
  expect(new Set(agentToolDefinitions(storageTools).keys())).toEqual(new Set(names));
  expect(names.filter((n) => READ_ONLY_AGENT_TOOLS.has(n))).toEqual(names.slice(0, 2));
  expect(JSON.stringify(storageTools)).not.toMatch(
    /refresh_token|access_token|client_secret|userId|botId/,
  );
});
