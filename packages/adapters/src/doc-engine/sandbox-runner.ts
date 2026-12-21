import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { DocError, requireDoc } from "@rakazo/db/doc-engine";

const unavailable = () => new DocError("SANDBOX_UNAVAILABLE", 503);
type Task = "inspect" | "outline" | "range" | "thumbnail" | "convert" | "self-test";
export function sandboxArgs(image: string, name: string, task: Task, ext: string) {
  requireDoc(
    /^sha256:[a-f0-9]{64}$/.test(image) && /^[a-z0-9]{1,16}$/.test(ext),
    "SANDBOX_UNAVAILABLE",
    503,
  );
  return [
    "run",
    "--rm",
    "--pull=never",
    "--name",
    name,
    "--network=none",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--user=65534:65534",
    "--pids-limit=32",
    "--memory=512m",
    "--memory-swap=512m",
    "--cpus=1",
    "--ipc=none",
    "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=256m,mode=1777",
    "--log-driver=none",
    "--interactive",
    "--entrypoint=/usr/local/bin/doc-convert",
    image,
    task,
    ext,
  ];
}
// Only a pre-provisioned, pinned local image is accepted. No application secrets or host volumes.
export async function runSandbox(
  task: Task,
  ext: string,
  data: Buffer,
  image = process.env.DOCUMENT_SANDBOX_IMAGE,
) {
  if (!image) throw unavailable();
  const name = `doc-${randomUUID()}`;
  const args = sandboxArgs(image, name, task, ext);
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    DOCKER_HOST:
      process.platform === "win32"
        ? "npipe:////./pipe/docker_engine"
        : "unix:///var/run/docker.sock",
  };
  const child = spawn("docker", args, { env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finished = false;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let bytes = 0;
      const stop = () => {
        child.kill("SIGKILL");
        reject(unavailable());
      };
      timer = setTimeout(stop, 30000);
      child.once("error", () => reject(unavailable()));
      child.once("close", (code) => {
        if (code !== 0) return reject(unavailable());
        finished = true;
        resolve(Buffer.concat(chunks));
      });
      for (const stream of [child.stdout, child.stderr]) {
        stream.on("data", (part: Buffer) => {
          bytes += part.length;
          if (bytes > 65536) return stop();
          if (stream === child.stdout) chunks.push(part);
        });
      }
      child.stdin.on("error", stop);
      child.stdin.end(data);
    });
  } finally {
    clearTimeout(timer);
    if (!finished && child.pid) {
      await promisify(execFile)("docker", ["rm", "-f", name], {
        env,
        windowsHide: true,
        timeout: 5000,
        maxBuffer: 65536,
      }).catch(() => undefined);
    }
  }
}
