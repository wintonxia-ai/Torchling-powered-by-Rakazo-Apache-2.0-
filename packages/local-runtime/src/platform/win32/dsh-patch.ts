import { chmodSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accountModels } from "../../harness/dsh-account.js";
import { channelUnavailable } from "../../harness/gemini-channel.js";
import { checkRoot, exactFile, readonlyRoot } from "../../workspace/readonly.js";

// The account overlay has no verified instruction channel. Never materialize
// a protected prompt in the overlay or pass it on the command line.
export function desktopPatch(model: string, developerInstructions?: string) {
  if (developerInstructions !== undefined) channelUnavailable();
  if (!accountModels.some((id) => id === model)) throw Error("no_models");
  const content = [
    "- id: credentials",
    "  disabled: false",
    "- id: authorization",
    "  disabled: false",
    "- id: deepseek-account",
    "  disabled: false",
    "- id: agent-default-model",
    "  config:",
    "    provider: deepseek-account",
    `    model: ${model}`,
    "",
  ].join("\n");
  const dir = readonlyRoot(mkdtempSync(join(tmpdir(), "tl-dsh-")));
  const path = join(dir.path, "account.yml");
  let created = false;
  function check() {
    checkRoot(dir);
    if (exactFile(path, 1024).toString("utf8") !== content) throw Error("protocol_incompatible");
  }
  function close() {
    checkRoot(dir);
    if (created) {
      exactFile(path, 1024);
      chmodSync(path, 0o600);
      unlinkSync(path);
    }
    rmdirSync(dir.path);
  }
  try {
    writeFileSync(path, content, { flag: "wx", mode: 0o600 });
    created = true;
    chmodSync(path, 0o400);
    check();
    return { model, path, check, close };
  } catch (error) {
    close();
    throw error;
  }
}
