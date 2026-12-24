import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { chmod, lstat, readFile, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  cadCapacity,
  cadLocation,
  cadTenantBytes,
  cadVolume,
  readCad,
  removeCad,
  storeCad,
} from "../../../packages/adapters/src/doc-engine/cad-cache.ts";
import {
  checkCadOutput,
  parseCadFrames,
} from "../../../packages/adapters/src/doc-engine/cad-output.ts";
import {
  cadArgv,
  cadFormat,
  cadImage,
  cadProfile,
  cadSocket,
  deadlineMs,
} from "../../../packages/adapters/src/doc-engine/cad-sandbox.ts";
import { LibreDwgProvider } from "../../../packages/adapters/src/providers/dwg/libredwg/index.ts";
import { GiB, hostSample, pressure, withCadSlot } from "../v1130/collab-guard.mjs";

const directory = "/var/lib/torchling-cad",
  fence = `${directory}/unconfirmed`;
const docker = "/usr/bin/docker",
  endpoint = "--host=unix:///var/run/docker.sock";
const options = { env: { PATH: "/usr/bin:/bin", HOME: "/nonexistent", LANG: "C" }, shell: false };
const idPattern = /^[a-f0-9]{64}$/;
const dockerCommand = async (args) =>
  (
    await promisify(execFile)(docker, [endpoint, ...args], {
      ...options,
      timeout: 6000,
      maxBuffer: 65536,
    })
  ).stdout.trim();
const all = async (run) =>
  (await run(["ps", "--all", "--no-trunc", "--quiet", "--filter", "label=torchling.cad=v1"]))
    .split("\n")
    .filter(Boolean);
const safe = (v, code = "capability_disabled") => {
  if (!v) throw Error(code);
};
export async function ensureEmpty(run = dockerCommand) {
  safe(!(await all(run)).length, "orphan");
}
export async function proveExit(id, run = dockerCommand, kill = true) {
  safe(idPattern.test(id));
  if (kill) {
    // --rm may win either race. Failed lookups alone never prove the daemon is healthy.
    await Promise.allSettled([run(["kill", id]), run(["wait", id])]);
  }
  const remain = await run(["ps", "--all", "--no-trunc", "--quiet", "--filter", `id=${id}`]);
  safe(remain === "", "unconfirmed");
  await ensureEmpty(run);
}
export function cadPressure(sample, guard, previous, other, used, now) {
  const fresh = (at) => Number.isSafeInteger(at) && at <= now && now - at < 15000;
  const invalid =
    !fresh(sample?.at) ||
    !fresh(guard?.at) ||
    guard.at !== guard.sample?.at ||
    previous?.at > sample.at ||
    (previous && now - previous.at >= 15000) ||
    ![other, used, sample?.cadPeak].every((x) => Number.isSafeInteger(x) && x >= 0) ||
    used > 4 * GiB ||
    sample.cadPeak < used ||
    sample.cadPeak > 4 * GiB ||
    !["open", "hold", "drain", "seal"].includes(guard?.level);
  if (invalid) return pressure({ at: now });
  const reserve = 4 * GiB - used + other;
  const gate = pressure(
    { ...sample, available: Math.max(0, sample.available - reserve), peak: sample.peak + reserve },
    previous,
  );
  const levels = ["open", "hold", "drain", "seal"];
  const stricter = [guard.level, pressure(guard.sample, guard).level, gate.level].sort(
    (a, b) => levels.indexOf(b) - levels.indexOf(a),
  )[0];
  if (stricter !== gate.level) return { ...gate, level: stricter, since: undefined, batch: 0 };
  return gate;
}
const group = "/sys/fs/cgroup/torchling.slice/torchling-cad.slice/";
let previous;
async function measure(other, running) {
  const [sample, raw, current, peak, swap, events] = await Promise.all([
    hostSample(),
    readFile("/run/torchling-collab/guard.json", "utf8"),
    ...["memory.current", "memory.peak", "memory.swap.current", "memory.events"].map((name) =>
      readFile(group + name, "utf8"),
    ),
  ]);
  sample.cadPeak = Number(peak);
  sample.oomKills += Number(/^oom_kill (\d+)$/m.exec(events)?.[1]);
  sample.swap += Number(swap);
  safe(
    Number.isSafeInteger(Number(current)) &&
      Number(current) > 0 &&
      sample.cadPeak >= Number(current),
  );
  previous = cadPressure(
    sample,
    JSON.parse(raw),
    previous,
    other,
    running ? Number(current) : 0,
    Date.now(),
  );
  return previous.level;
}
async function absent(path) {
  try {
    await lstat(path);
    return false;
  } catch (e) {
    if (e.code === "ENOENT") return true;
    throw e;
  }
}
export async function clear(isAbsent = absent, checkContainers = ensureEmpty, holdingSlot = false) {
  safe(
    (await isAbsent(fence)) &&
      (holdingSlot || (await isAbsent(`${directory}/cad.lock`))) &&
      (await isAbsent("/run/torchling-collab/cad.lock")),
  );
  await checkContainers();
}
export async function guardedExecution({ signal, execute, terminate, quarantine, ms }) {
  const aborted = AbortSignal.any([signal, AbortSignal.timeout(ms)]);
  let kill;
  const cancel = () => {
    kill ??= Promise.resolve()
      .then(terminate)
      .then(
        () => true,
        () => false,
      );
  };
  aborted.throwIfAborted();
  aborted.addEventListener("abort", cancel, { once: true });
  try {
    const result = await execute(aborted);
    aborted.throwIfAborted();
    return result;
  } catch (e) {
    cancel();
    if (!(await kill)) {
      await quarantine();
      throw Error("unconfirmed");
    }
    throw aborted.aborted && !signal.aborted ? Error("timed_out") : e;
  } finally {
    aborted.removeEventListener("abort", cancel);
  }
}
async function independentWatch(id, format) {
  safe(idPattern.test(id));
  cadFormat.parse(format);
  const ms = deadlineMs(format);
  let done = false;
  const stop = async () => {
    if (done) return;
    done = true;
    try {
      await proveExit(id);
    } catch {
      console.error("CAD watchdog cannot prove exit");
      process.exitCode = 1;
    }
    process.stdin.destroy();
  };
  const timer = setTimeout(stop, ms);
  process.stdin.once("data", (b) => {
    if (b.toString() === "confirmed") {
      done = true;
      clearTimeout(timer);
      process.stdin.destroy();
    }
  });
  process.stdin.once("end", () => {
    clearTimeout(timer);
    void stop();
  });
  process.stdin.once("error", () => {
    clearTimeout(timer);
    void stop();
  });
  process.stdout.write("ready");
}
async function convertContainer(meta, input, signal) {
  const { format, revision, image } = meta;
  const ms = deadlineMs(format);
  await writeFile(fence, "creating", { flag: "wx", mode: 0o600 });
  const id = await dockerCommand(cadArgv(image, format, revision));
  safe(idPattern.test(id));
  await writeFile(fence, id, { mode: 0o600 });
  const watchdog = spawn(
    process.execPath,
    [fileURLToPath(import.meta.url), "--watchdog", id, format],
    { ...options, stdio: ["pipe", "pipe", "inherit"] },
  );
  const fail = new AbortController();
  watchdog.stdin.on("error", () => fail.abort());
  watchdog.on("exit", () => fail.abort());
  let confirmed = false;
  const terminate = async () => {
    await proveExit(id);
    confirmed = true;
  };
  watchdog.once("error", () => fail.abort());
  const cleanup = async () => {
    try {
      if (!confirmed) await terminate();
      watchdog.stdin.end("confirmed");
      await unlink(fence);
    } catch {
      console.error("CAD cleanup unconfirmed, operator reconciliation required");
      watchdog.stdin.destroy();
      throw Error("unconfirmed");
    }
  };
  try {
    await once(watchdog.stdout, "data", { signal: AbortSignal.timeout(5000) });
    const combined = AbortSignal.any([signal, fail.signal]);
    const response = await guardedExecution({
      signal: combined,
      ms,
      terminate,
      quarantine: () => console.error("CAD slot quarantined"),
      execute: async (live) => {
        const child = spawn(docker, [endpoint, "start", "--attach", "--interactive", id], {
          ...options,
          stdio: ["pipe", "pipe", "pipe"],
        });
        const stderr = [];
        let length = 0;
        const errors = async () => {
          for await (const b of child.stderr) {
            length += b.length;
            safe(length <= 65536, "invalid_output");
            stderr.push(b);
          }
        };
        const hash = createHash("sha256");
        let size = 0;
        async function* verified() {
          for await (const chunk of input) {
            live.throwIfAborted();
            size += chunk.length;
            safe(size <= meta.size, "limit_exceeded");
            hash.update(chunk);
            yield chunk;
          }
          safe(size === meta.size && hash.digest("hex") === meta.sha, "revision_changed");
        }
        try {
          const [[exit], frames] = await Promise.all([
            once(child, "close", { signal: live }),
            parseCadFrames(child.stdout, format === "dwg"),
            errors(),
            pipeline(verified(), child.stdin, { signal: live }),
          ]);
          await proveExit(id, dockerCommand, false);
          confirmed = true;
          return { frames, exit, stderr: Buffer.concat(stderr) };
        } finally {
          if (child.exitCode === null) child.kill("SIGKILL");
        }
      },
    });
    return response;
  } finally {
    await cleanup();
  }
}
async function convert(meta, source, signal) {
  let frames,
    warnings = [];
  if (meta.format === "dwg") {
    const provider = new LibreDwgProvider(async ({ input }) => {
      const output = await convertContainer(meta, input, signal);
      frames = output.frames;
      safe(frames.size === 1 || (output.exit !== 0 && frames.size === 0), "invalid_output");
      return { ...output, dxf: frames.get("dxf") };
    });
    const result = await provider.convert({ version: meta.version, input: source, signal });
    safe(result.ok, result.reason);
    warnings = result.diagnostics.warnings;
  } else {
    const output = await convertContainer(meta, source, signal);
    safe(output.exit === 0, "conversion_failed");
    frames = output.frames;
  }
  try {
    return {
      frames,
      product: checkCadOutput(
        frames,
        meta.revision,
        meta.loc.generation,
        meta.format === "dwg" ? "dxf" : "model",
        warnings,
      ),
    };
  } catch {
    throw Error("invalid_output");
  }
}
const positive = (n) => Number.isSafeInteger(n) && n > 0;
async function serve() {
  const policy = await lstat("/etc/torchling-cad/approved.json");
  safe(policy.isFile() && policy.uid === 0 && !(policy.mode & 0o022));
  const config = JSON.parse(await readFile("/etc/torchling-cad/approved.json", "utf8"));
  const profiles = {};
  for (const [format, image] of Object.entries(config.images)) {
    profiles[cadFormat.parse(format)] = cadProfile(cadImage.parse(image), format);
    const actual = await dockerCommand([
      "image",
      "inspect",
      "--format",
      "{{json .RepoDigests}}",
      image,
    ]);
    safe(JSON.parse(actual).includes(image));
  }
  safe(positive(config.tenantQuota) && config.tenantQuota < 50 * GiB);
  let busy = false;
  const sample = async () => {
    if (!busy)
      try {
        await measure(0, false);
      } catch {
        previous = undefined;
      }
  };
  await sample();
  setInterval(sample, 5000).unref();
  async function handle(req, res) {
    safe(req.method === "POST" && req.headers["x-cad-v1"]?.length < 3000);
    const m = JSON.parse(Buffer.from(req.headers["x-cad-v1"], "base64url").toString());
    const v = await cadVolume();
    if (req.url === "/health") {
      if (!busy) await clear();
      return JSON.stringify({
        available: v.available,
        capacity: v.capacity,
        tenantQuota: config.tenantQuota,
        profiles,
        sealed:
          !previous ||
          previous.level === "seal" ||
          Date.now() < previous.at ||
          Date.now() - previous.at >= 15000,
        open:
          previous?.level === "open" &&
          Date.now() >= previous.at &&
          Date.now() - previous.at < 15000,
      });
    }
    if (req.url === "/read") {
      try {
        return await readCad(v, m.loc, m.kind, m.size, m.sha, m.start, m.length);
      } catch (e) {
        if (e.code === "ENOENT") throw Error("invalid_output");
        throw e;
      }
    }
    safe(!busy, "resource_pressure");
    const abort = new AbortController();
    res.once("close", () => abort.abort());
    return withCadSlot(async () => {
      busy = true;
      try {
        await clear(undefined, undefined, true);
        if (req.url === "/remove") {
          safe((await measure(0, false)) !== "seal", "resource_pressure");
          await removeCad(v, cadLocation.parse(m));
          return "ok";
        }
        safe(req.url === "/convert");
        abort.signal.throwIfAborted();
        const loc = cadLocation.parse(m.loc),
          format = cadFormat.parse(m.format);
        safe(
          loc.profile === profiles[format] &&
            positive(m.size) &&
            m.size <= 200 * 2 ** 20 &&
            idPattern.test(m.sha),
        );
        const check = async (running) => {
          const current = await cadVolume();
          safe(v.mount === current.mount && v.dev === current.dev);
          safe((await measure(m.other, running)) === "open", "resource_pressure");
        };
        await check(false);
        safe(
          cadCapacity(
            v.capacity,
            v.available,
            v.inodes,
            await cadTenantBytes(v, loc.tenant),
            config.tenantQuota,
          ),
          "quota_exceeded",
        );
        let pending = false;
        const timer = setInterval(() => {
          if (pending) {
            abort.abort();
            return;
          }
          pending = true;
          check(true)
            .catch(() => abort.abort())
            .finally(() => {
              pending = false;
            });
        }, 2000);
        try {
          abort.signal.throwIfAborted();
          const { frames, product } = await convert(
            { ...m, loc, format, image: config.images[format] },
            req,
            abort.signal,
          );
          await check(true);
          await storeCad(v, loc, frames, abort.signal);
          await check(true);
          abort.signal.throwIfAborted();
          return JSON.stringify(product);
        } finally {
          clearInterval(timer);
        }
      } finally {
        busy = false;
      }
    }, directory);
  }
  await clear();
  const server = createServer(
    { maxHeaderSize: 4096, requestTimeout: 135000, headersTimeout: 5000 },
    (req, res) => {
      handle(req, res).then(
        (b) => res.end(b),
        (e) => {
          const codes = [
            "resource_pressure",
            "quota_exceeded",
            "timed_out",
            "cancelled",
            "unsupported_version",
            "limit_exceeded",
            "invalid_output",
            "revision_changed",
            "conversion_failed",
          ];
          res.writeHead(503, { connection: "close" });
          res.end(codes.includes(e.message) ? e.message : "capability_disabled");
        },
      );
    },
  );
  server.maxConnections = 20;
  server.listen(cadSocket);
  await once(server, "listening");
  await chmod(cadSocket, 0o660);
}
if (import.meta.main) {
  if (process.argv[2] === "--watchdog") await independentWatch(process.argv[3], process.argv[4]);
  else if (process.argv.length === 2) await serve();
  else throw Error("unknown operation");
}
