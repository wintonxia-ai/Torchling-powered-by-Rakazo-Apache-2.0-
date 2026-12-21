import { randomUUID } from "node:crypto";
import { AppServer } from "@rakazo/adapters/codex-app-server";
import type {
  BootProfile,
  BootProvenance,
  ResolvedBootConfig,
} from "@rakazo/core/node/stage-a-preflight";
import { assertCleanBoot, assertCleanBootSources } from "@rakazo/core/node/stage-a-preflight";
import type { ProbeOptions, RuntimePorts } from "@rakazo/local-runtime";

type Host = {
  profile: BootProfile;
  provenance: BootProvenance;
  resolve(): ResolvedBootConfig;
  pairing(): Promise<{
    deviceId: string;
    spaceId: string;
    origin: string;
    sqlite: string;
    dial: (url: string, headers: Readonly<Record<string, string>>) => WebSocket;
  }>;
  ports: RuntimePorts;
  verifyIsolation?: ProbeOptions["verifyIsolation"];
};
// The signed host owns the device credential, TLS trust and sandbox. Never
// accept an executable, workspace or environment from a webview message.
export async function openManaged(host: Host) {
  const { profile, provenance } = host;
  assertCleanBootSources(profile, provenance);
  const resolved = host.resolve();
  assertCleanBoot(profile, resolved, provenance);
  const { deviceId, spaceId, origin, sqlite, dial } = await host.pairing();
  if (!deviceId || !spaceId || !sqlite) throw Error("Pairing required");
  const runtime = await import("@rakazo/local-runtime");
  const connectionId = randomUUID();
  const session = runtime.boot(
    sqlite,
    origin,
    { connectionId, deviceId, installationId: deviceId },
    Object.assign(Object.create(host.ports) as RuntimePorts, {
      discover:
        host.ports.discover?.bind(host.ports) ??
        (() =>
          runtime.probeLocalAgents({
            discover: (wire) => new AppServer(wire).discover(),
            nodeKind: "local",
            verifyIsolation: host.verifyIsolation,
          })),
    }),
    (url) => dial(url, { "x-runtime-connection": connectionId, "x-runtime-space": spaceId }),
  );
  return session;
}
export async function openAssistant(host: Pick<Host, "profile" | "provenance" | "resolve">) {
  assertCleanBootSources(host.profile, host.provenance);
  assertCleanBoot(host.profile, host.resolve(), host.provenance);
  const { AppServer, serverArgs } = await import("@rakazo/adapters/codex-app-server");
  const { Turn, launchJob } = await import("@rakazo/local-runtime");
  return async (
    jobHost: string,
    approvedCli: string,
    workspace: string,
    env: NodeJS.ProcessEnv,
  ) => {
    const job = await launchJob(jobHost, approvedCli, serverArgs, workspace, env);
    return { job, turn: new Turn(new AppServer(job)) };
  };
}
