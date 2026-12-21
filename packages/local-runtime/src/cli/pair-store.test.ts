import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { queuePath } from "../queue/store.js";
import type { Vault } from "./credentials.js";
import { slot } from "./credentials.js";
import { status } from "./doctor.js";
import { main, readCode } from "./index.js";
import { enroll, loadDevice, logout, profiles, select, trustedOrigin } from "./pair-store.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const code = "TLP-ABCDEFG-HJKMNPQ-RSTVWX-YZ0123";
it("never accepts the old code option or echoes TTY input, including cancellation", async () => {
  const output = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  await expect(main(["pair", "--code", code])).rejects.toThrow(/禁止命令行/);
  await expect(main(["pair", `--code=${code}`])).rejects.toThrow(/交互输入/);
  for (const cancel of [true, false]) {
    const setRawMode = vi.fn();
    const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode });
    input.end(code + (cancel ? "\u0003" : "\r"));
    const read = readCode(false, input as unknown as typeof process.stdin);
    if (cancel) await expect(read).rejects.toThrow(/取消/);
    else expect((await read) === code).toBe(true);
    expect(setRawMode.mock.calls).toEqual([[true], [false]]);
  }
  expect(JSON.stringify(output.mock.calls).includes(code)).toBe(false);
});
it("isolates two origins sharing a device ID, protects replacement and retains the other account", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pair-store-"));
  const saved = new Map<string, string>(),
    revoked: string[] = [];
  const vault: Vault = {
    check() {},
    put(k, v) {
      saved.set(k, v);
    },
    get(k) {
      return saved.get(k) ?? "";
    },
    remove(k) {
      saved.delete(k);
    },
  };
  const first = "https://one.invalid",
    second = "https://two.invalid";
  const read = async () => code;
  const deviceId = randomUUID();
  let n = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: URL, init: RequestInit) => {
      expect(url.protocol).toBe("https:");
      expect(init.redirect).toBe("error");
      if (init.method === "DELETE") {
        revoked.push(url.origin);
        return new Response(null, { status: 204 });
      }
      return Response.json(
        {
          userId: "user",
          spaceId: "space",
          deviceId: n++ < 2 ? deviceId : randomUUID(),
          token: randomBytes(32).toString("hex"),
        },
        { status: 201 },
      );
    }),
  );
  try {
    const a = await enroll(dir, first, read, false, "Test", vault);
    const b = await enroll(dir, second, read, false, "Test", vault);
    expect(profiles(dir)).toHaveLength(2);
    expect(() => select(dir)).toThrow("--server");
    expect(slot(a)).not.toBe(slot(b));
    expect(slot(a)).not.toBe(slot({ ...a, userId: "other" }));
    expect(slot(a)).not.toBe(slot({ ...a, spaceId: "other" }));
    expect(queuePath(dir, first, deviceId)).not.toBe(queuePath(dir, second, deviceId));
    await expect(enroll(dir, first, read, false, "Test", vault)).rejects.toThrow("--replace");
    await expect(
      enroll(dir, first, read, true, "Test", {
        ...vault,
        put() {
          throw Error("full");
        },
      }),
    ).rejects.toThrow("新设备已撤销");
    expect(select(dir, first)).toEqual(a);
    const replacement = await enroll(dir, first, read, true, "Test", vault);
    expect(saved.size).toBe(2);
    expect(loadDevice(dir, b, vault).deviceId).toBe(deviceId);
    const diagnostic = JSON.stringify(status(dir));
    expect(diagnostic).not.toContain(dir);
    const contents = readdirSync(dir)
      .map((f) => readFileSync(join(dir, f), "utf8"))
      .join("");
    for (const secret of [code, ...saved.values()])
      expect((contents + diagnostic).includes(secret)).toBe(false);
    expect(await logout(dir, replacement, vault)).toBe(true);
    expect(profiles(dir)).toEqual([b]);
    expect(revoked).toEqual([first, first, first]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("blocks plaintext, path and URL credentials before any request", () => {
  for (const url of [
    "http://127.0.0.1",
    "https://a.invalid?x=1",
    "https://user@a.invalid",
    "https://a.invalid/a",
    "https://a.invalid/#x",
  ])
    expect(() => trustedOrigin(url)).toThrow();
});

it("requires a literal, port-scoped developer loopback opt-in", () => {
  const local = "http://127.0.0.1:53134";
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("TORCHLING_RUNTIME_LOOPBACK", "0");
  expect(() => trustedOrigin(local)).toThrow();
  vi.stubEnv("TORCHLING_RUNTIME_LOOPBACK", "1");
  expect(trustedOrigin(local)).toBe(local);
  for (const origin of [
    "http://127.1:53134",
    "http://localhost:53134",
    "http://127.0.0.1:80",
    "http://127.0.0.1:65536",
    `${local}/path`,
    `${local}@example.invalid`,
  ])
    expect(() => trustedOrigin(origin)).toThrow();
  vi.stubEnv("NODE_ENV", "production");
  expect(() => trustedOrigin(local)).toThrow();
});
