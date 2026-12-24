import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { Socket } from "node:net";
import { createServer } from "node:net";
import { dirname, isAbsolute } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

type Bounds = {
  job: string;
  signal?: AbortSignal;
  until: () => number;
  treeFixture?: boolean;
  restricted?: boolean;
  fullAccessKey?: string;
  broker?: { source: string; key: string };
};
type RecordOfJob = {
  job: string;
  pid: number;
  started: string;
  mode: string;
  sid?: string;
  denyAce?: boolean;
  networkCaps?: number;
};
export async function launchJob(
  host: string,
  exe: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  bounds?: Bounds,
) {
  if (process.platform !== "win32" || process.arch !== "x64" || ![host, exe, cwd].every(isAbsolute))
    throw Error("unverified launcher");
  const signal = bounds?.signal;
  signal?.throwIfAborted();
  const job = bounds?.job ?? randomUUID(),
    mode = bounds?.broker
      ? "brokered_write"
      : bounds?.fullAccessKey
        ? "full_access"
        : bounds?.restricted
          ? "restricted"
          : bounds
            ? bounds.treeFixture
              ? "tree"
              : "readonly"
            : "managed";
  // Reserve 50 ms for cross-process clock quantization. The private Job
  // watchdog may expire early, but a duplicate must never restart it.
  let lastPermit = 0;
  function sendPermit(socket: Socket, until: number) {
    const now = Date.now();
    if (!Number.isSafeInteger(until) || until <= now || until > now + 4000) {
      socket.write("stop\n");
      return;
    }
    if (until <= lastPermit) return;
    lastPermit = until;
    socket.write(String(Math.min(until, now + 3950)) + "\n");
  }
  let control: Socket | undefined;
  const pipe = createServer((socket) => {
    if (control) {
      socket.destroy();
      return;
    }
    control = socket;
    socket.on("error", () => socket.destroy());
    if (bounds) sendPermit(socket, bounds.until());
  });
  pipe.listen("\\\\.\\pipe\\tl-" + job);
  await once(pipe, "listening");
  if (signal?.aborted) {
    pipe.close();
    signal.throwIfAborted();
  }
  const rootArgs = bounds?.broker
    ? [bounds.broker.source, bounds.broker.key]
    : bounds?.fullAccessKey
      ? [cwd, bounds.fullAccessKey]
      : [];
  const child = spawn(host, [job, mode, exe, ...rootArgs, ...args], {
    cwd: bounds?.fullAccessKey ? dirname(host) : cwd,
    env,
    windowsHide: true,
    stdio: "pipe",
  });
  const cancel = () => {
    if (control?.writable) control.write("stop\n");
    else child.kill();
  };
  signal?.addEventListener("abort", cancel, { once: true });
  child.stdin.on("error", () => child.stdin.destroy());
  const lines = createInterface({ input: child.stderr });
  let peak = 0,
    total = 0,
    record: RecordOfJob | undefined;
  const first = new Promise<void>((resolve) => {
    lines.on("line", (line) => {
      try {
        const data = JSON.parse(line);
        if (data.job !== job) return;
        if (
          !record &&
          data.mode === mode &&
          (!bounds?.broker ||
            (data.denyAce === true &&
              data.networkCaps === 0 &&
              /^S-1-15-2-(?:\d+-){6}\d+$/.test(data.sid))) &&
          Number.isSafeInteger(data.pid) &&
          data.pid > 0 &&
          typeof data.started === "string" &&
          /^\d{17,19}$/.test(data.started)
        ) {
          record = data;
          resolve();
        } else if (
          record &&
          data.active === 0 &&
          data.mainExited === true &&
          Number.isSafeInteger(data.total) &&
          data.total >= 1
        ) {
          total = data.total;
          peak = data.peak;
        }
      } catch {
        /* Only the private host may attest exit. */
      }
    });
  });
  const exit = once(child, "close")
    .then(
      ([code, signal]) => ({
        code: code as number | null,
        signal: signal as string | null,
        total,
        peak,
        verified: !!record && total > 0 && !signal,
      }),
      () => ({ code: null, signal: null, total: 0, peak: 0, verified: false }),
    )
    .finally(() => {
      signal?.removeEventListener("abort", cancel);
      control?.destroy();
      pipe.close();
      lines.close();
    });
  await Promise.race([first, exit, delay(10000, undefined, { ref: false })]);
  if (!record || !control) {
    child.kill();
    await exit;
    throw Error("job startup unknown");
  }
  const processRef = JSON.stringify(record);
  const sid = (record as RecordOfJob).sid;
  return {
    async terminate() {
      if ((await this.stop(processRef, async () => {}, 0)) !== "exited")
        throw Error("unknown process tree");
    },
    processRef,
    sid,
    mode,
    pid: record.pid,
    stdin: child.stdin,
    stdout: child.stdout,
    exit,
    permit(until: number) {
      if (
        !bounds ||
        signal?.aborted ||
        !Number.isSafeInteger(until) ||
        !control?.writable ||
        until <= Date.now() ||
        until > Date.now() + 4000
      )
        throw Error("invalid execution permit");
      sendPermit(control, until);
    },
    async stop(identity: string, interrupt: () => Promise<void>, grace: number) {
      if (processRef !== identity) return "unknown";
      if (grace > 0) {
        const graceful = Promise.resolve()
          .then(interrupt)
          .then(
            () => exit,
            () => exit,
          );
        await Promise.race([graceful, delay(Math.min(grace, 1000), null, { ref: false })]);
      }
      if (control?.writable) control.write("stop\n");
      const ended = await Promise.race([exit, delay(2700, null, { ref: false })]);
      if (!ended) child.kill();
      return ended?.verified ? "exited" : "unknown";
    },
  };
}
