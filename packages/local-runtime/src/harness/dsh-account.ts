import { IdSchema } from "@rakazo/contracts/stage-a";
import type { Json } from "../discovery/acp-probe.js";
import { AcpRpc, record } from "../discovery/acp-probe.js";
import type { Wire } from "./session.js";

export const accountModels = ["deepseek-flash", "deepseek-v4-pro"] as const;
export type DshRoute = "deepseek-official" | "deepseek-account";

// The two reviewed Desktop releases expose no authentication result through
// ACP initialize/authenticate. Boot their bundled ACP profile in the pinned
// Electron process and emit only a status and model IDs before its first RPC.
// A fresh listing publishes models-updated. Bundled fallback does not.
// No program text comes from configuration, the workspace or a remote peer.
const acpBoot = String.raw`
import { pathToFileURL } from 'node:url';
const [, cli, profile, flag, file] = process.argv;
if (profile !== 'acp' || (flag && flag !== '--patch')) throw Error('invalid profile');
const base = new URL('../../', pathToFileURL(cli));
const { runProfile } = await import(new URL('dsh/lib/profile-boot.js', base));
const { loadLayeredEnv, getDshRuntimeVersion } = await import(new URL('dsh-app-boot/lib/index.js', base));
const { ctx } = await runProfile({
  profile, args: [], patchFiles: file ? [file] : [], environment: loadLayeredEnv('dsh')
});
const route = file ? 'deepseek-account' : 'deepseek-official';
const account = file && ctx.get('deepseekAccount');
async function verify() {
  if (file) {
    if ((await account.getState()).status !== 'credential-stored') return { state: 'signed_out' };
    const client = { version: getDshRuntimeVersion(), locale: 'zh-CN', timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60 };
    const status = (await account.getProfile(client))?.status;
    if (!status) return { state: 'expired' };
    if (status !== 'ready') return { state: 'unverified' };
  }
  let fresh = false;
  ctx.on('llm/models-updated', provider => { if (provider === route) fresh = true });
  const choices = await ctx.get('llm').listModels(route);
  if (file && (await account.getState()).status !== 'credential-stored') return { state: 'signed_out' };
  if (!fresh) return { state: choices.length ? 'local_catalog' : 'unauthorized' };
  return { state: 'verified', models: choices.slice(0, 64).map(m => m.id) };
}
const result = await verify().catch(() => ({ state: 'unverified' }));
process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'torchling/dsh', params: { route, ...result } }) + '\n');
`;

export function dshAcpArgs(prefix: string[], args: string[]) {
  const [internals, cli] = prefix;
  if (!cli || internals !== "--expose-internals" || args[0] !== "acp")
    throw Error("protocol_incompatible");
  return [internals, "--input-type=module", "--eval", acpBoot, cli, ...args];
}

function objects(value: unknown): Json[] {
  return Array.isArray(value)
    ? value.slice(0, 64).filter((v) => v && typeof v === "object" && !Array.isArray(v))
    : [];
}

function groups(session: Json, route: DshRoute) {
  const models = new Set<string>();
  let emptyGroups = 0;
  for (const select of objects(session.configOptions)) {
    if (select.id !== "model" || (select.type !== undefined && select.type !== "select")) continue;
    for (const group of objects(select.options)) {
      if (group.group !== route) continue;
      let valid = false;
      for (const option of objects(group.options)) {
        if (typeof option.value !== "string" || option.value.length > 512) continue;
        try {
          const pair = JSON.parse(option.value);
          if (
            Array.isArray(pair) &&
            pair.length === 2 &&
            pair[0] === route &&
            typeof pair[1] === "string" &&
            /^[a-zA-Z0-9._:/-]{1,160}$/.test(pair[1])
          ) {
            valid = true;
            models.add(pair[1]);
          }
        } catch {
          // A malformed choice cannot attest its group or hide a later group.
        }
      }
      if (!valid) emptyGroups++;
    }
  }
  return { models, emptyGroups };
}

export async function dshAccount(wire: Wire, cwd: string, model: string, route: DshRoute) {
  let signal: Json | undefined;
  let wake = () => {};
  const ready = new Promise<void>((resolve) => {
    wake = resolve;
  });
  const rpc = new AcpRpc(
    wire,
    (message) => {
      if (message.id !== undefined) {
        rpc.write({ id: message.id, error: { code: -32601, message: "discovery only" } });
      } else if (message.method === "torchling/dsh") {
        if (signal) throw Error("protocol_incompatible");
        signal = record(message.params);
        wake();
      }
    },
    wake,
  );
  let acpModelCount = 0,
    emptyGroups = 0,
    selectedModelPresent = false;
  function result(reason: string, models: string[] = []) {
    return {
      models,
      loggedIn: reason === "verified",
      detail: { route, reason, acpModelCount, selectedModelPresent, emptyGroups },
    };
  }
  try {
    // The JobHost lease bounds startup, including the provider's network check.
    await ready;
    if (!signal || signal.route !== route) return result("protocol_mismatch");
    const init = await rpc.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "torchling", version: "1.0.0" },
    });
    if (init.protocolVersion !== 1 && init.protocolVersion !== 2)
      return result("protocol_mismatch");
    if (init.loggedIn === false) return result("signed_out");
    const session = await rpc.request("session/new", { cwd, mcpServers: [] });
    if (session.loggedIn === false) return result("signed_out");
    if (!IdSchema.safeParse(session.sessionId).success) return result("protocol_mismatch");
    const found = groups(session, route);
    acpModelCount = found.models.size;
    emptyGroups = found.emptyGroups;
    selectedModelPresent = found.models.has(model);
    switch (signal.state) {
      case "signed_out":
      case "expired":
      case "unverified":
      case "local_catalog":
        return result(signal.state);
      case "verified":
      case "unauthorized":
        break;
      default:
        return result("protocol_mismatch");
    }
    if (!acpModelCount) return result("no_model_group");
    if (acpModelCount === 1) return result("placeholder_only");
    if (!selectedModelPresent) return result("selected_missing");
    if (signal.state !== "verified" || !Array.isArray(signal.models)) return result("unauthorized");
    const live = new Set(signal.models.slice(0, 64));
    const usable = (route === "deepseek-account" ? accountModels : [model]).filter(
      (id) => live.has(id) && found.models.has(id),
    );
    if (!usable.includes(model)) return result("selected_missing");
    return result("verified", usable);
  } catch (error) {
    if (error instanceof Error && error.message === "login_required") return result("signed_out");
    if (error instanceof Error && error.message === "ACP deadline") throw Error("probe_timeout");
    return result("protocol_mismatch");
  } finally {
    await rpc.close();
  }
}
