import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { homedir, release } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { IdSchema, localRuntimeLoopback, PairExchangeSchema } from "@rakazo/contracts/stage-a";
import { runtimeVersion } from "../discovery/probe-agents.js";
import { queuePath } from "../queue/store.js";
import type { Vault } from "./credentials.js";
import { atomic, ClientError, credentials, privateText, slot } from "./credentials.js";
import { acquire, Busy } from "./lock.js";
export type Device = {
  deviceId: string;
  userId: string;
  spaceId: string;
  token: string;
  origin: string;
};
export function trustedOrigin(value: string) {
  const url = new URL(value);
  if (
    localRuntimeLoopback(
      value,
      "http",
      process.env.TORCHLING_RUNTIME_LOOPBACK === "1" && process.env.NODE_ENV !== "production",
    )
  )
    return url.origin;
  if (
    url.protocol !== "https:" ||
    url.origin !== value.replace(/\/$/, "") ||
    !/^https:\/\/[a-zA-Z0-9.:[\]-]+\/?$/.test(value)
  )
    throw new ClientError("请使用不含路径、参数和凭据的 HTTPS 服务地址。");
  return url.origin;
}
function device(raw: unknown, origin?: string): Device {
  if (!raw || typeof raw !== "object") throw Error("missing device");
  const data = raw as Partial<Device>;
  if (typeof data.token !== "string" || !/^[a-f0-9]{64}$/.test(data.token))
    throw Error("invalid device");
  return {
    deviceId: IdSchema.parse(data.deviceId),
    spaceId: IdSchema.parse(data.spaceId),
    userId: IdSchema.parse(data.userId),
    token: data.token,
    origin: trustedOrigin(origin ?? data.origin ?? ""),
  };
}
export function runtimeDir() {
  const win = process.platform === "win32";
  if (win && !process.env.LOCALAPPDATA) throw Error("user profile unavailable");
  const dir = win
    ? join(process.env.LOCALAPPDATA ?? "", "Torchling", "runtime")
    : join(homedir(), ".torchling", "runtime");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory() || realpathSync.native(dir) !== resolve(dir))
    throw Error("unsafe device directory");
  if (win) {
    // The directory is closed to every other SID before a credential is created.
    const ps = join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    execFileSync(
      ps,
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `
 $ErrorActionPreference='Stop'
 $sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User
 $acl=New-Object System.Security.AccessControl.DirectorySecurity
 $acl.SetOwner($sid)
 $acl.SetAccessRuleProtection($true,$false)
 $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
 [System.IO.Directory]::SetAccessControl($env:TL_PRIVATE_DIR,$acl)
 $actual=Get-Acl -LiteralPath $env:TL_PRIVATE_DIR
 if(!$actual.AreAccessRulesProtected -or $actual.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]).Count -ne 1){throw 'Unsafe ACL'}
 `,
      ],
      {
        windowsHide: true,
        stdio: "ignore",
        env: { SystemRoot: process.env.SystemRoot, TL_PRIVATE_DIR: dir },
      },
    );
  } else {
    if (lstatSync(dir).uid !== process.getuid?.()) throw Error("wrong owner");
    chmodSync(dir, 0o700);
  }
  return dir;
}
export type Profile = Omit<Device, "token">;
function profile(data: Profile): Profile {
  return {
    deviceId: IdSchema.regex(/^[\w-]+$/).parse(data.deviceId),
    userId: IdSchema.parse(data.userId),
    spaceId: IdSchema.parse(data.spaceId),
    origin: trustedOrigin(data.origin),
  };
}
export function recordPath(dir: string, p: Profile) {
  return join(dir, `${slot(p)}.profile`);
}
export function profiles(dir: string, server?: string) {
  const origin = server ? trustedOrigin(server) : undefined;
  if (existsSync(join(dir, "device.json")))
    throw new ClientError("发现旧版明文档案。请先在网页撤销旧设备并安全移除旧档案后重新配对。");
  return readdirSync(dir)
    .filter((f) => /^[a-f0-9]{64}\.profile$/.test(f))
    .map((f) => {
      const p = profile(JSON.parse(privateText(join(dir, f))));
      if (recordPath(dir, p) !== join(dir, f)) throw Error("invalid profile");
      return p;
    })
    .filter((p) => !origin || p.origin === origin);
}
export function select(dir: string, server?: string) {
  const all = profiles(dir, server);
  if (!all.length) throw new ClientError("尚未配对，请先在网页生成配对码。");
  if (all.length !== 1 || !all[0])
    throw new ClientError("存在多个档案，请用 --server 指定已配对服务。");
  return all[0];
}
export function loadDevice(dir: string, p: Profile, vault = credentials(dir)) {
  try {
    return device({ ...p, token: vault.get(slot(p)) });
  } catch {
    throw new ClientError("无法读取系统受管凭据库，请解锁或在网页撤销后重新配对。");
  }
}
async function revoke(origin: string, token: string) {
  try {
    const response = await fetch(new URL("/api/devices/self", trustedOrigin(origin)), {
      method: "DELETE",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${token}` },
    });
    return response.status === 204;
  } catch {
    return false;
  }
}
async function erase(dir: string, p: Profile, vault: Vault) {
  vault.remove(slot(p));
  rmSync(recordPath(dir, p), { force: true });
  // Removing the profile also tells a disconnected daemon to stop locally.
  // Wait for its final status publication without ever unlinking a live lock.
  const path = `${queuePath(dir, p.origin, p.deviceId)}.lock`;
  if (existsSync(path)) {
    for (let i = 0; ; i++) {
      try {
        acquire(path)();
        break;
      } catch (error) {
        if (!(error instanceof Busy) || i >= 50) throw error;
        await delay(100);
      }
    }
  }
  rmSync(join(dir, `${slot(p)}.state`), { force: true });
}
function mutate(dir: string, origin: string) {
  return acquire(join(dir, `${createHash("sha256").update(origin).digest("hex")}.pair.lock`));
}
export async function logout(dir: string, p: Profile, vault = credentials(dir)) {
  const unlock = mutate(dir, p.origin);
  try {
    const remote = await revoke(p.origin, loadDevice(dir, p, vault).token);
    try {
      await erase(dir, p, vault);
    } catch {
      throw new ClientError(
        `${remote ? "远端已撤销。" : "请在网页手动撤销。"}本地凭据清理失败，请检查系统凭据库。`,
      );
    }
    return remote;
  } finally {
    unlock();
  }
}
export async function enroll(
  dir: string,
  server: string,
  read: () => Promise<string>,
  replace = false,
  name = "炬灵终端",
  vault = credentials(dir),
) {
  const origin = trustedOrigin(server);
  const unlock = mutate(dir, origin);
  try {
    const existing = profiles(dir, origin);
    if (existing.length && !replace)
      throw new ClientError("此服务已有配对，确认替换时请使用 pair --replace。");
    if (existing.length > 1) throw new ClientError("存在多个绑定，请先核对设备列表。");
    try {
      vault.check();
    } catch {
      throw new ClientError("系统受管凭据库不可用，请解锁或启用后再配对。");
    }
    const code = await read();
    const body = PairExchangeSchema.safeParse({
      code,
      name,
      platform: process.platform,
      osVersion: release(),
      runtimeVersion,
    });
    if (!body.success) throw new ClientError("配对码或设备名称格式不正确，请重新核对。");
    let raw: Partial<Device> | undefined;
    try {
      const response = await fetch(new URL("/api/devices/pair-exchange", origin), {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body.data),
      });
      if (response.status !== 201)
        throw new ClientError("配对被拒绝，请在网页核对设备状态并重新配对。");
      raw = (await response.json()) as Partial<Device>;
    } catch (error) {
      if (error instanceof ClientError) throw error;
      throw new ClientError("兑换结果未知，请先在网页核对并撤销新设备，再重新配对。");
    }
    let saved: Profile | undefined;
    try {
      const next = device(raw, origin);
      const p = profile(next);
      if (existsSync(recordPath(dir, p))) throw Error("existing device");
      saved = p;
      vault.put(slot(p), next.token);
      if (vault.get(slot(p)) !== next.token) throw Error("credential verification");
      atomic(recordPath(dir, p), JSON.stringify(p));
    } catch {
      const revoked =
        typeof raw?.token === "string" &&
        /^[a-f0-9]{64}$/.test(raw.token) &&
        (await revoke(origin, raw.token));
      const advice = revoked ? "新设备已撤销。" : "请先在网页撤销新设备。";
      if (saved) {
        try {
          await erase(dir, saved, vault);
        } catch {
          throw new ClientError(`${advice}请核对系统凭据库并重新配对。`);
        }
      }
      throw new ClientError(`本地凭据保存失败。${advice}请重新配对。`);
    }
    const old = existing[0];
    if (old) {
      let revoked = false;
      try {
        revoked = await revoke(origin, loadDevice(dir, old, vault).token);
        await erase(dir, old, vault);
      } catch {
        throw new ClientError("新设备已保存，旧档案清理失败。请核对系统凭据库及网页设备列表。");
      }
      if (!revoked)
        throw new ClientError("新设备已保存。旧设备远端撤销未确认，请在网页手动撤销旧设备。");
    }
    return saved;
  } finally {
    unlock();
  }
}
