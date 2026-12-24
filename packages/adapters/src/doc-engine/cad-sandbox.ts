import { createHash } from "node:crypto";
import { once } from "node:events";
import { request } from "node:http";
import type { CadFailureCode, CadPartKind } from "@rakazo/contracts/cad-preview";
import { cadFailureCode, cadManifest, cadPartKind } from "@rakazo/contracts/cad-preview";
import { z } from "zod";
import type { CadLocation } from "./cad-cache.js";

export const cadSocket = "/run/torchling-cad/control.sock";
export const cadFormat = z.enum(["dwg", "step", "iges", "ifc"]);
export type CadFormat = z.infer<typeof cadFormat>;
export const cadImage = z.string().regex(/^[a-z0-9][a-z0-9._/-]*@sha256:[0-9a-f]{64}$/);
export const deadlineMs = (format: CadFormat) => (format === "dwg" ? 90000 : 120000);
export function cadProfile(image: string, format: CadFormat) {
  return createHash("sha256")
    .update(JSON.stringify(["cad1", cadImage.parse(image), cadFormat.parse(format), "mesh-v1", 1]))
    .digest("hex");
}
export function cadArgv(image: string, format: CadFormat, revision: string) {
  return [
    "create",
    "-i",
    "--label=torchling.cad=v1",
    "--network=none",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--pids-limit=64",
    "--memory=3584m",
    "--memory-swap=3584m",
    "--cpus=2",
    "--user=65534:65534",
    "--ipc=none",
    "--oom-score-adj=800",
    "--cgroup-parent=torchling-cad.slice",
    "--pull=never",
    "--rm",
    "--log-driver=none",
    "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=768m,mode=1777",
    cadImage.parse(image),
    cadFormat.parse(format),
    z.uuid().parse(revision),
  ];
}
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const health = z.strictObject({
  capacity: z
    .int()
    .positive()
    .max(50 * 2 ** 30),
  available: z.int().nonnegative(),
  tenantQuota: z.int().positive(),
  profiles: z.partialRecord(cadFormat, hash),
  open: z.boolean(),
  sealed: z.boolean(),
});
const result = z.strictObject({
  manifest: cadManifest,
  digests: z.partialRecord(cadPartKind, hash),
});
export type CadProduct = z.infer<typeof result>;
export class CadFault extends Error {
  readonly code: CadFailureCode;
  constructor(code: CadFailureCode) {
    super(code);
    this.code = code;
  }
}
export type CadRun = {
  loc: CadLocation;
  revision: string;
  format: CadFormat;
  sha: string;
  size: number;
  other: number;
  version?: string;
};
export type CadRead = {
  loc: CadLocation;
  kind: CadPartKind;
  size: number;
  sha: string;
  start: number;
  length: number;
};
async function rpc(
  op: "health" | "read" | "convert" | "remove",
  meta: object,
  signal?: AbortSignal,
  body?: AsyncIterable<Uint8Array>,
) {
  const deadline = AbortSignal.timeout(op === "convert" ? 140000 : 15000);
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  combined.throwIfAborted();
  const req = request({
    socketPath: cadSocket,
    method: "POST",
    path: `/${op}`,
    agent: false,
    signal: combined,
    headers: { "x-cad-v1": Buffer.from(JSON.stringify(meta)).toString("base64url") },
  });
  try {
    const response = new Promise<Buffer>((resolve, reject) => {
      req.on("error", reject);
      req.once("response", (res) => {
        const chunks: Buffer[] = [];
        let n = 0;
        res.on("error", reject);
        res.on("data", (chunk: Buffer) => {
          n += chunk.length;
          if (n > 2 ** 20) res.destroy(new CadFault("invalid_output"));
          else chunks.push(chunk);
        });
        res.once("end", () => {
          const bytes = Buffer.concat(chunks);
          if (res.statusCode === 200) resolve(bytes);
          else
            reject(
              new CadFault(
                cadFailureCode.safeParse(bytes.toString()).data ?? "capability_disabled",
              ),
            );
        });
      });
    });
    const send = async () => {
      if (body)
        for await (const chunk of body) {
          combined.throwIfAborted();
          if (!req.write(chunk)) await once(req, "drain", { signal: combined });
        }
      req.end();
    };
    const [bytes] = await Promise.all([response, send()]);
    return bytes;
  } catch (e) {
    if (e instanceof CadFault) throw e;
    throw new CadFault(
      signal?.aborted ? "cancelled" : deadline.aborted ? "timed_out" : "capability_disabled",
    );
  } finally {
    req.destroy();
  }
}
export function cadClient() {
  return {
    async health() {
      return health.parse(JSON.parse((await rpc("health", {})).toString()));
    },
    async convert(meta: CadRun, source: AsyncIterable<Uint8Array>, signal: AbortSignal) {
      return result.parse(JSON.parse((await rpc("convert", meta, signal, source)).toString()));
    },
    async read(meta: CadRead, signal?: AbortSignal) {
      const data = await rpc("read", meta, signal);
      if (data.length !== meta.length) throw new CadFault("invalid_output");
      return data;
    },
    async remove(loc: CadLocation) {
      await rpc("remove", loc);
    },
  };
}
