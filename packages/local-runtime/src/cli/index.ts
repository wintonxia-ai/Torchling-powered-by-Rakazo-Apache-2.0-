#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { InventoryRejectionSchema } from "@rakazo/contracts/stage-a";
import { fullAccessHost, readonlyHost } from "../bootstrap/host.js";
import type { RuntimePorts } from "../bootstrap/index.js";
import { boot, probeLocalAgents } from "../bootstrap/index.js";
import { scanLocal } from "../discovery/probe-agents.js";
import { serveReadonly } from "../mcp/stdio.js";
import { scanNative } from "../platform/win32/full-access.js";

import { queuePath } from "../queue/store.js";
import { ClientError } from "./credentials.js";
import { doctor, saveState, status, version } from "./doctor.js";
import { Busy } from "./lock.js";
import { enroll, loadDevice, logout, recordPath, runtimeDir, select } from "./pair-store.js";

export { importMonthly, monthlyDirectory } from "./monthly-import.js";

// Standalone enrollment supplies discovery only. An execution host must separately
// prove the worktree, lease, command and approval authority for each work order.
const unavailable = async (): Promise<never> => {
  throw Error("work authorization unavailable");
};
const enrollment: RuntimePorts = {
  preflight() {},
  resolve: unavailable,
  proof: unavailable,
  start: unavailable,
  interrupt: unavailable,
  decide: unavailable,
};
export function start(ports: RuntimePorts = enrollment, server?: string, dir = runtimeDir()) {
  const p = select(dir, server);
  const { origin, deviceId, token, spaceId } = loadDevice(dir, p);
  const profile = recordPath(dir, p);
  const sqlite = queuePath(dir, origin, deviceId);
  const stop = () => {
    void runtime.disconnect();
  };
  let check: NodeJS.Timeout | undefined;
  const runtime = boot(
    sqlite,
    origin.replace(/^http/, "ws"),
    { connectionId: randomUUID(), deviceId, installationId: deviceId },
    Object.assign(Object.create(ports) as RuntimePorts, {
      discover:
        ports.discover?.bind(ports) ?? ((signal: AbortSignal) => probeLocalAgents({ signal })),
    }),
    (url, id, previous) => {
      if (!existsSync(profile) || process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
        throw new ClientError("无法验证安全连接。");
      const init: WebSocketInit = {
        headers: {
          Authorization: `Bearer ${token}`,
          "x-runtime-space": spaceId,
          "x-runtime-connection": id,
          "x-runtime-version": version.runtimeVersion,
          "x-runtime-protocol": String(version.protocolVersion),
          ...(previous ? { "x-runtime-replaces": previous } : {}),
        },
      };
      return new WebSocket(url, init);
    },
    (phase, error, delay) => {
      const reason = error?.reason;
      const rejected = InventoryRejectionSchema.safeParse(reason).data;
      const revoked = reason === "device_revoked" || reason === "unauthorized";
      const upgrade =
        reason === "protocol_incompatible" ||
        reason === "client_too_old" ||
        reason === "client_withdrawn";
      const tls = reason === "tls_error";
      if (phase === "stopped") {
        clearInterval(check);
        process.off("SIGINT", stop);
        process.off("SIGTERM", stop);
        if (reason !== "stopped") {
          process.exitCode = 1;
          process.stderr.write(
            `${
              rejected
                ? "能力上报被拒（" + rejected + "），请核对服务端记录。"
                : revoked
                  ? "设备已撤权或登录失效，请核对后重新配对。"
                  : upgrade
                    ? "客户端版本不兼容或已撤回，请升级炬灵终端。"
                    : tls
                      ? "TLS 证书验证失败，已停止连接。"
                      : "设备已有连接，请先停止其他实例。"
            }\n`,
          );
        }
      } else if (phase === "retrying")
        process.stderr.write(
          (reason === "limited"
            ? "服务限流"
            : error?.phase
              ? "连接超时（" + error.phase + "）"
              : "连接中断") +
            "，将在 " +
            Math.ceil((delay ?? 0) / 1000) +
            " 秒后重连。\n",
        );
      else process.stdout.write("已连接并完成对账。\n");
      try {
        if (existsSync(profile))
          saveState(
            dir,
            p,
            phase === "online"
              ? "已对账"
              : phase === "retrying"
                ? "等待重连"
                : rejected
                  ? "能力上报被拒"
                  : revoked
                    ? "已撤权"
                    : upgrade
                      ? "版本不兼容"
                      : tls
                        ? "证书错误"
                        : "已停止",
            rejected,
          );
      } catch {
        process.stderr.write("本地状态记录失败。\n");
      }
    },
  );
  if (!process.exitCode) {
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    check = setInterval(() => {
      if (!existsSync(profile)) stop();
    }, 1000);
    check.unref();
  }
  return runtime;
}
export async function readCode(stdin: boolean, input = process.stdin) {
  if (!input.isTTY && !stdin)
    throw new ClientError("请在交互终端输入配对码，或使用 --code-stdin。");
  if (input.isTTY) {
    input.setRawMode(true);
    process.stderr.write("请粘贴一次性配对码并按回车（输入隐藏）：");
  }
  let value = "";
  try {
    for await (const chunk of input.iterator({ destroyOnReturn: false })) {
      for (const c of String(chunk)) {
        if (c === "\n" || c === "\r") return value.trim();
        if (c === "\u0003" || c === "\u0004" || value.length > 128)
          throw new ClientError("配对已取消或输入过长。");
        if (c === "\b" || c === "\u007f") value = value.slice(0, -1);
        else value += c;
      }
    }
    return value.trim();
  } finally {
    input.pause();
    if (input.isTTY) {
      input.setRawMode(false);
      process.stderr.write("\n");
    }
  }
}
export async function main(args: string[], ports?: RuntimePorts) {
  if (!args.length || (args.length === 1 && ["-h", "--help", "help"].includes(args[0] ?? ""))) {
    process.stdout.write(
      [
        "炬灵 CLI " + version.runtimeVersion + " · Windows x64",
        "Codex / 小米 MiMo / DeepSeek Harness / Cursor Agent",
        "torchling-runtime.cmd inspect                              检查程序",
        "torchling-runtime.cmd doctor --json                        查看本机引擎",
        'torchling-runtime.cmd doctor --allow-readonly-root "目录"   检查只读隔离',
        'torchling-runtime.cmd doctor --allow-full-access-root "目录" --json   核验原生账号和程序',
        'torchling-runtime.cmd start --allow-full-access-root "目录"    完全访问，允许按当前用户权限读写与执行命令',
        "torchling-runtime.cmd pair --server https://torchling.example   按提示配对",
        'torchling-runtime.cmd start --allow-readonly-root "目录"    开启只读连接',
        "torchling-runtime.cmd start                                仅连接并发现",
        "torchling-runtime.cmd status / version / logout             查看状态、版本或解除配对",
        "",
      ].join("\n"),
    );
    return;
  }
  if (args.length === 1 && args[0] === "inspect") {
    const host = process.env.TORCHLING_JOB_HOST ?? "";
    const digest = process.env.TORCHLING_JOB_HOST_SHA256 ?? "";
    if (
      process.platform !== "win32" ||
      process.arch !== "x64" ||
      createHash("sha256").update(readFileSync(host)).digest("hex") !== digest
    )
      throw new ClientError("请核对隔离程序或重新完整解压。");
    execFileSync(host, ["inspect"], {
      cwd: dirname(host),
      input: ".\n",
      stdio: ["pipe", "ignore", "ignore"],
      timeout: 8000,
      windowsHide: true,
      env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.SystemRoot },
    });
    process.stdout.write(
      JSON.stringify({
        ...version,
        platform: process.platform,
        arch: process.arch,
        jobHost: "ok",
        jobHostSha256: digest,
      }) + "\n",
    );
    return;
  }
  if (args[0] === "--readonly-fs-mcp") {
    if (args.length !== 3 || args[1] !== "--root" || !args[2]) throw Error("invalid options");
    return serveReadonly(args[2]);
  }
  if (args.some((arg) => arg === "--code" || arg.startsWith("--code="))) {
    if (args[0] === "doctor" || args[0] === "version") throw Error("invalid options");
    throw new ClientError(
      "出于安全原因禁止命令行传配对码，请改用交互输入或 --code-stdin，并清理误录的历史记录。",
    );
  }
  const { values, positionals, tokens } = parseArgs({
    tokens: true,
    args,
    allowPositionals: true,
    options: {
      json: { type: "boolean" },
      server: { type: "string" },
      name: { type: "string" },
      "code-stdin": { type: "boolean" },
      "allow-readonly-root": { type: "string" },
      "allow-full-access-root": { type: "string" },
      "no-start": { type: "boolean" },
      replace: { type: "boolean" },
    },
  });
  const command = positionals[0];
  const options = tokens.flatMap((t) => (t.kind === "option" ? [t.name] : []));
  const native = values["allow-full-access-root"];
  const read = values["allow-readonly-root"];
  if (
    new Set(options).size !== options.length ||
    (native !== undefined && read !== undefined) ||
    ((native ?? read) !== undefined &&
      (!(native ?? read)?.trim() ||
        (native !== undefined && !["start", "doctor"].includes(command ?? ""))))
  )
    throw new ClientError("仅可在 doctor 或 start 指定一个非空授权目录，参数不得重复。");
  if (
    positionals.length !== 1 ||
    (command !== "doctor" && values.json !== undefined) ||
    (command !== "pair" &&
      Object.keys(values).some(
        (k) =>
          k !== "server" &&
          !(
            (command === "start" || command === "doctor") &&
            (k === "allow-readonly-root" || k === "allow-full-access-root")
          ) &&
          !(command === "doctor" && k === "json"),
      ))
  )
    throw Error("invalid options");
  if (command === "version" || command === "doctor") {
    if (values.server) throw Error("invalid options");
    process.stdout.write(
      `${JSON.stringify(command === "version" ? version : await doctor(read, native))}\n`,
    );
    return;
  }
  if (command === "status") {
    const report =
      process.platform === "win32" && !process.env.LOCALAPPDATA
        ? { ...version, devices: [] }
        : status(runtimeDir(), values.server);
    process.stdout.write(`${JSON.stringify(report)}\n`);
    return;
  }
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
    throw new ClientError("禁止关闭 TLS 证书验证。");
  const dir = runtimeDir();
  if (command === "logout") {
    const confirmed = await logout(dir, select(dir, values.server));
    process.stdout.write(
      confirmed
        ? "远端已撤销，本地凭据已清理。\n"
        : "本地凭据已清理，远端撤销未确认，请在网页手动撤销设备。\n",
    );
    return;
  }
  if (command === "pair" && values.server) {
    await enroll(
      dir,
      values.server,
      () => readCode(!!values["code-stdin"]),
      values.replace,
      values.name,
    );
    process.stdout.write("已配对。重启后请运行 torchling-runtime start 恢复连接。\n");
    if (values["no-start"]) return;
  } else if (command !== "start")
    throw new ClientError(
      "请使用 pair --server 指定 HTTPS 服务地址，或运行 start、status、logout、version、doctor。",
    );
  const root = values["allow-readonly-root"];
  let announced = false;
  if (native) {
    const paired = select(dir, values.server);
    process.stdout.write(
      "完全访问已开启。引擎可使用当前 Windows 用户权限读写文件和执行命令，影响可能超出授权目录。按 Ctrl+C 停止。\n",
    );
    ports = fullAccessHost(
      undefined,
      async (signal) => {
        const initial = await scanNative(native, signal);
        if (announced) return initial;
        announced = true;
        for (const entry of initial.details) process.stdout.write(JSON.stringify(entry) + "\n");
        if (!initial.engines.size)
          process.stderr.write("本机尚无通过完全访问核验的引擎，暂不接受派发。\n");
        return initial;
      },
      paired,
    );
  }
  if (root && !ports) {
    ports = readonlyHost({
      initial: undefined,
      async refresh(signal) {
        const initial = await scanLocal(root, { signal });
        if (announced) return initial;
        announced = true;
        for (const { agent, runtimeVersion, isolationLevel } of initial.sandboxes.values()) {
          process.stdout.write(
            JSON.stringify({
              agentId: agent.agentId,
              protocolVersion: agent.protocolVersion,
              version: runtimeVersion,
              isolationLevel,
              ...agent.admission,
            }) + "\n",
          );
        }
        if (!initial.sandboxes.size) process.stderr.write("未核实只读隔离，仅提供发现。\n");
        return initial;
      },
    });
  }
  return start(ports, values.server, dir);
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(
      `${
        error instanceof ClientError || error instanceof Busy
          ? error.message
          : "操作未完成。请核对电脑列表和配对状态后再重试。"
      }\n`,
    );
    process.exitCode = 1;
  });
}
