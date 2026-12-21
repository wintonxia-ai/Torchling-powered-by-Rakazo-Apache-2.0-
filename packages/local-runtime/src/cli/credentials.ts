import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export class ClientError extends Error {}
const unavailable = "系统受管凭据库不可用，请解锁或启用系统凭据库后重新配对。";
export type Vault = {
  check(): void;
  put(key: string, token: string): void;
  get(key: string): string;
  remove(key: string): void;
};
export function slot({
  origin,
  userId,
  spaceId,
  deviceId,
}: {
  origin: string;
  userId: string;
  spaceId: string;
  deviceId: string;
}) {
  return createHash("sha256")
    .update(JSON.stringify([origin, userId, spaceId, deviceId]))
    .digest("hex");
}
export function atomic(path: string, data: string) {
  const tmp = path + "." + randomUUID();
  try {
    writeFileSync(tmp, data, { mode: 0o600, flag: "wx", flush: true });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}
export function privateText(file: string) {
  const st = lstatSync(file);
  if (
    !st.isFile() ||
    st.nlink !== 1 ||
    st.size > 4096 ||
    (process.platform !== "win32" && ((st.mode & 0o777) !== 0o600 || st.uid !== process.getuid?.()))
  )
    throw new ClientError("本地档案权限或格式异常，请先核对设备。");
  return readFileSync(file, "utf8");
}
const ps = join(
  process.env.SystemRoot ?? "C:\\Windows",
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
);
function invoke(file: string, args: string[], input = "", env: NodeJS.ProcessEnv = {}) {
  try {
    return execFileSync(file, args, {
      input,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      timeout: 10000,
      maxBuffer: 8192,
      env: {
        SystemRoot: process.env.SystemRoot,
        HOME: process.env.HOME,
        DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
        XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR,
        ...env,
      },
    }).trim();
  } catch {
    throw new ClientError(unavailable);
  }
}
function dpapi(operation: "Protect" | "Unprotect", key: string, input: string) {
  const script = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Security",
    "$entropy=[Text.Encoding]::ASCII.GetBytes($env:TL_SLOT)",
    "$bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())",
    "$result=[Security.Cryptography.ProtectedData]::" +
      operation +
      "($bytes,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)",
    "[Console]::Out.Write([Convert]::ToBase64String($result))",
  ].join("\n");
  return invoke(ps, ["-NoProfile", "-NonInteractive", "-Command", script], input, { TL_SLOT: key });
}
export function credentials(dir: string): Vault {
  const file = (key: string) => join(dir, key + ".dpapi");
  const keychain = "/usr/bin/security",
    secret = "/usr/bin/secret-tool";
  const account = (key: string) => ["-s", "Torchling.Runtime", "-a", key];
  const attributes = (key: string) => ["application", "Torchling.Runtime", "slot", key];
  return {
    check() {
      // Require a complete round trip before consuming a short-lived code.
      const key = randomBytes(32).toString("hex"),
        sample = randomBytes(32).toString("hex");
      try {
        this.put(key, sample);
        if (this.get(key) !== sample) throw new ClientError(unavailable);
      } catch {
        throw new ClientError(unavailable);
      } finally {
        this.remove(key);
      }
    },
    put(key, token) {
      if (!/^[a-f0-9]{64}$/.test(key) || !/^[a-f0-9]{64}$/.test(token))
        throw new ClientError(unavailable);
      if (process.platform === "win32") {
        const cipher = dpapi("Protect", key, Buffer.from(token, "hex").toString("base64"));
        if (Buffer.from(cipher, "base64").length <= 32) throw new ClientError(unavailable);
        atomic(file(key), cipher);
      } else if (process.platform === "darwin") {
        // Interactive command parser receives only fixed literals and hex over stdin.
        invoke(
          keychain,
          ["-i"],
          "add-generic-password " + account(key).join(" ") + " -w " + token + "\n",
        );
      } else if (process.platform === "linux") {
        invoke(secret, ["store", "--label=Torchling Runtime", ...attributes(key)], token);
      } else throw new ClientError(unavailable);
    },
    get(key) {
      if (!/^[a-f0-9]{64}$/.test(key)) throw new ClientError(unavailable);
      let value: string;
      if (process.platform === "win32")
        value = Buffer.from(dpapi("Unprotect", key, privateText(file(key))), "base64").toString(
          "hex",
        );
      else if (process.platform === "darwin")
        value = invoke(keychain, ["find-generic-password", ...account(key), "-w"]);
      else if (process.platform === "linux") value = invoke(secret, ["lookup", ...attributes(key)]);
      else throw new ClientError(unavailable);
      if (!/^[a-f0-9]{64}$/.test(value)) throw new ClientError(unavailable);
      return value;
    },
    remove(key) {
      if (!/^[a-f0-9]{64}$/.test(key)) throw new ClientError(unavailable);
      if (process.platform === "win32") rmSync(file(key), { force: true });
      else if (process.platform === "darwin")
        invoke(keychain, ["delete-generic-password", ...account(key)]);
      else if (process.platform === "linux") invoke(secret, ["clear", ...attributes(key)]);
      else throw new ClientError(unavailable);
    },
  };
}
