// Disposable CLI child only. Never installed in the Windows payload.
const { syncBuiltinESMExports } = require("node:module");
const child = require("node:child_process");
const env = process.env;
const skew = Number(env.CLOCK_SKEW);
const mode = env.CLOCK_CASE;
const Wall = Date;
global.Date = class extends Wall {
  constructor(...args) {
    if (args.length) super(...args);
    else super(Wall.now() + skew);
  }
  static now() {
    return Wall.now() + skew;
  }
};
if (mode === "slow") {
  const run = child.execFile;
  child.execFile = (file, args, opts, callback) => {
    if (file === env.TORCHLING_CODEX && args[0] === "--version") {
      return run(file, args, opts, (...result) => setTimeout(callback, 50000, ...result));
    }
    return run(file, args, opts, callback);
  };
  syncBuiltinESMExports();
}
global.WebSocket = class extends WebSocket {
  constructor(...args) {
    super(...args);
    this.addEventListener("message", ({ data }) => {
      const f = JSON.parse(data);
      if (f.kind === "inventory_rejected" && /^inventory_[a-z_]+$/.test(f.reason))
        process.stdout.write("wire=" + f.reason + "\n");
      if (["ready", "inventory_challenge", "dispatch"].includes(f.kind))
        process.stdout.write("wire=" + f.kind + "\n");
    });
  }
  send(text) {
    const f = JSON.parse(text);
    if (f.kind === "inventory") {
      process.stdout.write("probeMs=" + (f.probeMs ?? 0) + "\n");
      if (mode === "tamper")
        return super.send(JSON.stringify({ ...f, capabilitiesDigest: "0".repeat(64) }));
    }
    return super.send(text);
  }
};
