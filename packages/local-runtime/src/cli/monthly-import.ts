import { lstat, open, readdir, realpath } from "node:fs/promises";
import { extname, isAbsolute, join, parse, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { monthlyRow } from "@rakazo/contracts/public-ledger";

// The authenticated local host supplies a same-origin transport. No raw files,
// marketplace credentials or export metadata are accepted by this boundary.
export async function importMonthly(
  botId: string,
  rows: readonly unknown[],
  send: (path: string, body: object) => Promise<unknown>,
) {
  if (!/^[a-zA-Z0-9_-]{1,160}$/.test(botId)) throw Error("请选择日常采购岗位");
  const entries = rows.map((v) => monthlyRow.parse(v));
  const path = `/api/v1/torchling/public-bots/${encodeURIComponent(botId)}/ledger`;
  const batches: unknown[] = [];
  for (let i = 0; i < entries.length; i += 100)
    batches.push(await send(path, { action: "import", rows: entries.slice(i, i + 100) }));
  return batches;
}

// The user selects one dedicated local directory. No background service is
// installed. Polling avoids relying on platform-specific change notifications.
export async function monthlyDirectory(
  directory: string,
  botId: string,
  decode: (bytes: Buffer, extension: string) => { rows: readonly unknown[] },
  send: Parameters<typeof importMonthly>[2],
) {
  const root = resolve(directory);
  if (
    !isAbsolute(directory) ||
    root === parse(root).root ||
    /^[/\\]{2}/.test(root) ||
    !/^[a-zA-Z0-9_-]{1,160}$/.test(botId)
  )
    throw Error("请选择本机账单专用目录和采购岗位");
  const original = await lstat(root, { bigint: true });
  const unchanged = async () => {
    const dir = await lstat(root, { bigint: true });
    if (
      !dir.isDirectory() ||
      dir.isSymbolicLink() ||
      dir.dev !== original.dev ||
      dir.ino !== original.ino ||
      (await realpath(root)) !== root
    )
      throw Error("账单目录已变化或包含链接");
  };
  await unchanged();
  let seen = new Map<string, string>();
  const processed = new Map<string, string>();
  let running = false;
  async function scan(signal?: AbortSignal) {
    if (running) throw Error("账单目录正在同步");
    running = true;
    const next = new Map<string, string>();
    const result = { files: 0, rows: 0, failed: 0 };
    try {
      await unchanged();
      for (const file of await readdir(root, { withFileTypes: true })) {
        if (signal?.aborted) break;
        if (
          !file.isFile() ||
          file.isSymbolicLink() ||
          /^[.~]/.test(file.name) ||
          !/\.(csv|xlsx)$/i.test(file.name)
        )
          continue;
        const path = join(root, file.name);
        try {
          const before = await lstat(path, { bigint: true });
          if (
            !before.isFile() ||
            before.isSymbolicLink() ||
            before.nlink !== 1n ||
            before.size === 0n
          )
            continue;
          if (before.size > 16777216n) throw Error("月账超过 16 MiB");
          const stamp = [before.dev, before.ino, before.size, before.mtimeNs, before.ctimeNs].join(
            "/",
          );
          next.set(path, stamp);
          if (seen.get(path) !== stamp || processed.get(path) === stamp) continue;
          await unchanged();
          if ((await realpath(path)) !== path) continue;
          const handle = await open(path, "r");
          let bytes: Buffer;
          try {
            const matches = async () => {
              const stat = await handle.stat({ bigint: true });
              return (
                stat.isFile() &&
                stat.nlink === 1n &&
                [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join("/") === stamp
              );
            };
            if (!(await matches())) continue;
            bytes = Buffer.alloc(Number(before.size));
            const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
            if (bytesRead !== bytes.length || !(await matches())) continue;
          } finally {
            await handle.close();
          }
          if (signal?.aborted) break;
          const { rows } = decode(bytes, extname(path).toLowerCase());
          await importMonthly(botId, rows, async (url, body) => {
            signal?.throwIfAborted();
            return send(url, body);
          });
          processed.set(path, stamp);
          result.files++;
          result.rows += rows.length;
        } catch {
          if (!signal?.aborted) result.failed++;
        }
      }
      seen = next;
      for (const path of processed.keys()) if (!seen.has(path)) processed.delete(path);
      return result;
    } finally {
      running = false;
    }
  }
  async function watch(
    signal: AbortSignal,
    report: (counts: Awaited<ReturnType<typeof scan>>) => void,
  ) {
    while (!signal.aborted) {
      const counts = await scan(signal);
      if (signal.aborted) break;
      report(counts);
      try {
        await wait(counts.failed ? 60000 : 5000, undefined, { signal });
      } catch (error) {
        if (!signal.aborted) throw error;
      }
    }
  }
  return { scan, watch };
}
