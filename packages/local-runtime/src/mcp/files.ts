import {
  closeSync,
  fstatSync,
  lstatSync,
  opendirSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import { isAbsolute, join, parse, resolve, sep } from "node:path";

const byteLimit = 256 * 1024;
function checked(path: string) {
  const stat = lstatSync(path, { bigint: true });
  if (
    stat.isSymbolicLink() ||
    (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1n)) ||
    realpathSync.native(path) !== path
  )
    throw Error("unsafe entry");
  return stat;
}

function text(path: string) {
  const before = checked(path);
  if (!before.isFile()) throw Error("file required");
  const fd = openSync(path, "r");
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (
      !opened.isFile() ||
      opened.nlink !== 1n ||
      before.dev !== opened.dev ||
      before.ino !== opened.ino
    )
      throw Error("file changed");
    const truncated = opened.size > byteLimit;
    const bytes = Buffer.alloc(truncated ? byteLimit : Number(opened.size));
    if (readSync(fd, bytes) !== bytes.length || bytes.includes(0)) throw Error("not text");
    const after = checked(path);
    if (
      after.dev !== opened.dev ||
      after.ino !== opened.ino ||
      after.ctimeNs !== opened.ctimeNs ||
      after.size !== opened.size
    )
      throw Error("file changed");
    return {
      value: new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: truncated }),
      truncated,
    };
  } finally {
    closeSync(fd);
  }
}

type Entry = { path: string; name: string; directory: boolean };
export function snapshotTools(root: string) {
  if (
    !isAbsolute(root) ||
    root.startsWith("\\\\") ||
    root.startsWith("//") ||
    resolve(root) !== root ||
    parse(root).root === root
  )
    throw Error("local snapshot required");
  const identity = checked(root);
  if (!identity.isDirectory()) throw Error("directory required");

  function locate(input: unknown): Entry {
    if (
      typeof input !== "string" ||
      !input ||
      isAbsolute(input) ||
      input.length > 4096 ||
      /[:*\p{Cc}]/u.test(input)
    )
      throw Error("relative path required");
    let path = root,
      stat = checked(root);
    if (
      !stat.isDirectory() ||
      stat.dev !== identity.dev ||
      stat.ino !== identity.ino ||
      stat.birthtimeNs !== identity.birthtimeNs
    )
      throw Error("snapshot changed");
    const parts = input.split(/[\\/]/).filter((part) => part !== ".");
    for (const part of parts) {
      if (
        !part ||
        part === ".." ||
        !stat.isDirectory() ||
        /[. ]$/.test(part) ||
        part.toLowerCase() === ".git" ||
        /^(?:con|conin\$|conout\$|prn|aux|nul|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i.test(part)
      )
        throw Error("unsafe component");
      path = join(path, part);
      if (!path.startsWith(root + sep)) throw Error("outside snapshot");
      stat = checked(path);
    }
    return { path, name: parts.join("/"), directory: stat.isDirectory() };
  }

  function* walk(start: Entry) {
    if (!start.directory) throw Error("directory required");
    const pending = [start];
    let budget = 2048;
    for (const folder of pending) {
      const dir = opendirSync(locate(folder.name || ".").path);
      try {
        for (let item = dir.readSync(); item; item = dir.readSync()) {
          if (--budget < 0) throw Error("snapshot too large");
          if (item.isSymbolicLink() || item.name.includes("\\")) continue;
          let entry: Entry;
          try {
            entry = locate(folder.name ? `${folder.name}/${item.name}` : item.name);
          } catch {
            // Never follow a link, alias or unverified directory during enumeration.
            continue;
          }
          if (entry.directory) pending.push(entry);
          yield entry;
        }
      } finally {
        dir.closeSync();
      }
    }
  }

  return (name: unknown, args: Record<string, unknown>) => {
    const search = name === "search_text";
    if (Object.keys(args).some((k) => k !== "path" && !(search && k === "query")))
      throw Error("invalid arguments");
    if (name === "read_file") {
      const entry = locate(args.path);
      const { value, truncated } = text(entry.path);
      return value + (truncated ? "\n[truncated at 256 KiB]" : "");
    }
    if (!search && name !== "list_files") throw Error("unsupported tool");
    const query = args.query;
    if (search && (typeof query !== "string" || !query || query.length > 256))
      throw Error("invalid query");
    const needle = typeof query === "string" ? query.toLowerCase() : "";
    const matches: string[] = [];
    let files = 0,
      partial = false;
    for (const entry of walk(locate(args.path === undefined ? "." : args.path))) {
      if (!search) {
        if (matches.length === 500) {
          partial = true;
          break;
        }
        matches.push(entry.name + (entry.directory ? "/" : ""));
        continue;
      }
      if (entry.directory) continue;
      if (++files > 200 || matches.length === 100) {
        partial = true;
        break;
      }
      let file: ReturnType<typeof text>;
      try {
        file = text(entry.path);
      } catch {
        partial = true;
        continue;
      }
      partial ||= file.truncated;
      const lines = file.value.split(/\r?\n/);
      for (const [index, line] of lines.entries()) {
        const pos = line.toLowerCase().indexOf(needle);
        if (pos < 0) continue;
        const start = Math.max(0, pos - 100);
        matches.push(`${entry.name}:${index + 1}: ${line.slice(start, start + 512)}`);
        if (matches.length === 100) {
          partial = true;
          break;
        }
      }
    }
    return matches.join("\n") + (partial ? "\n[truncated or unreadable entries skipped]" : "");
  };
}
