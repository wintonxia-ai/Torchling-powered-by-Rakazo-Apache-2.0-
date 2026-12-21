// Local verification only. Vitest's own loopback fixtures use ephemeral ports.
const net = require("node:net");
// A Windows pipe substitutes for the Unix socket in the ingress fixture.
const pipeName = (name) =>
  typeof name === "string" &&
  name.startsWith(require("node:os").tmpdir()) &&
  /ingress-conformance-[^/\\]+[/\\]local\.sock$/.test(name)
    ? "\\\\.\\pipe\\torchling-qa-" +
      require("node:crypto").createHash("sha256").update(name).digest("hex")
    : name;
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (name, ...args) {
  return listen.call(this, pipeName(name), ...args);
};
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const {
    host = "localhost",
    port,
    path,
  } = typeof first === "object"
    ? first
    : typeof first === "number"
      ? { port: first, host: typeof args[1] === "string" ? args[1] : undefined }
      : { path: first };
  if (path && pipeName(path) !== path) {
    if (typeof first === "object") first.path = pipeName(path);
    else args[0] = pipeName(path);
  }
  const local = (ip) => ["localhost", "::1", "127.0.0.1", "::ffff:127.0.0.1"].includes(ip);
  const blocked = () => new Error("Offline verification refused connection");
  if ([53134, 54134, 55434].includes(Number(port))) throw blocked();
  if (!path && !local(host)) {
    // Some in-process fixtures supply an explicit mock lookup for a synthetic
    // host. Accept only its loopback result, never resolve via the system.
    const lookup = first.lookup;
    if (typeof lookup !== "function" || lookup === require("node:dns").lookup || net.isIP(host))
      throw blocked();
    const safe = {
      ...first,
      lookup(name, options, cb) {
        return lookup(name, options, (err, result, family) => {
          if (err) return cb(err);
          if (Array.isArray(result) ? result.every((r) => local(r.address)) : local(result))
            return cb(null, result, family);
          return cb(blocked());
        });
      },
    };
    if (Array.isArray(args[0])) args[0][0] = safe;
    else args[0] = safe;
  }
  return connect.apply(this, args);
};
const cp = require("node:child_process");
for (const name of ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync"]) {
  const original = cp[name];
  const checked = (fn) => {
    return function (command, ...args) {
      if (/(^|[/\\\s])git(?:\.exe)?(?:\s|$)/i.test(command))
        throw new Error("Index-free verification");
      // The only executable fixtures translated are the three checked-in JS
      // stand-ins. No shell fallback, native CLI, or real package manager.
      if (
        name === "execFileSync" &&
        typeof command === "string" &&
        process.platform === "win32" &&
        /^rakazo-mcp-installer-\w+\/packages\/[a-f0-9]+\/node_modules\/server\/bin\/server\.js$/.test(
          path.relative(require("node:os").tmpdir(), command).split(path.sep).join("/"),
        )
      ) {
        guard(command);
        if (
          fs.readFileSync(command, "utf8") !== "#!/usr/bin/env node\nconsole.log('ran server');\n"
        )
          throw new Error("Unknown test executable");
        return fn.call(this, process.execPath, ["--require", __filename, command], ...args);
      }
      if (
        process.platform === "win32" &&
        (name === "spawn" || name === "execFile" || name === "spawnSync") &&
        typeof command === "string" &&
        Array.isArray(args[0]) &&
        /^rakazo-(?:mcp-installer-[a-zA-Z0-9]+[\\/]fake-npm|(?:fake-container|exec-pressure)-[a-zA-Z0-9]+[\\/]container)$/.test(
          path.relative(require("node:os").tmpdir(), command),
        )
      ) {
        guard(command);
        const source = fs.readFileSync(command, "utf8");
        if (
          !source.startsWith("#!/usr/bin/env node\n") ||
          !/NPM_CONFIG_FAKE_MODE|countPath|statePath/.test(source)
        )
          throw new Error("Unknown fixture");
        const script = command + ".cjs";
        if (!fs.existsSync(script)) fs.writeFileSync(script, source, { flag: "wx" });
        if (fs.readFileSync(script, "utf8") !== source) throw new Error("Unexpected test script");
        args[0] = ["--require", __filename, script, ...args[0]];
        command = process.execPath;
      }
      return fn.call(this, command, ...args);
    };
  };
  cp[name] = checked(original);
  const custom = require("node:util").promisify.custom;
  if (original[custom]) cp[name][custom] = checked(original[custom]);
}
// Node's --permission also blocks process.binding used by the embedded
// PostgreSQL WASM. Keep all file mutations within this run's temporary space.
const fs = require("node:fs"),
  path = require("node:path"),
  url = require("node:url");
const root = path.resolve(__dirname);
function guard(file) {
  if (typeof file === "number" || typeof file?.fd === "number") return;
  const name = file instanceof URL ? url.fileURLToPath(file) : String(file);
  const full = path.resolve(name);
  function inside(p) {
    const rel = path.relative(root, p);
    if (rel.startsWith("..") || path.isAbsolute(rel) || rel.split(path.sep).includes(".git"))
      throw Object.assign(new Error("outside isolated output directory"), { code: "EPERM" });
  }
  inside(full);
  let p = full;
  // A fixture can remove a path between existence and realpath during cleanup.
  // Recheck the nearest surviving ancestor without accepting an outside path.
  for (;;) {
    try {
      inside(fs.realpathSync.native(p));
      return;
    } catch (error) {
      if (error.code !== "ENOENT" || p === root) throw error;
      p = path.dirname(p);
    }
  }
}
for (const group of [fs, fs.promises]) {
  for (const verb of [
    "appendFile",
    "chmod",
    "chown",
    "copyFile",
    "cp",
    "createWriteStream",
    "lchmod",
    "lchown",
    "link",
    "lutimes",
    "mkdir",
    "mkdtemp",
    "open",
    "rename",
    "rm",
    "rmdir",
    "symlink",
    "truncate",
    "unlink",
    "utimes",
    "writeFile",
  ]) {
    for (const suffix of ["", "Sync"]) {
      const key = verb + suffix,
        fn = group[key];
      if (typeof fn !== "function") continue;
      group[key] = function (file, ...args) {
        if (
          verb === "open" &&
          !(typeof args[0] === "number"
            ? args[0] &
              (fs.constants.O_APPEND |
                fs.constants.O_CREAT |
                fs.constants.O_WRONLY |
                fs.constants.O_RDWR |
                fs.constants.O_TRUNC)
            : /[wa+]/.test(args[0] ?? "r"))
        )
          return fn.call(this, file, ...args);
        if (!["copyFile", "cp", "symlink"].includes(verb)) guard(file);
        if (["copyFile", "cp", "link", "rename", "symlink"].includes(verb)) guard(args[0]);
        return fn.call(this, file, ...args);
      };
    }
  }
}
require("node:module").syncBuiltinESMExports();
