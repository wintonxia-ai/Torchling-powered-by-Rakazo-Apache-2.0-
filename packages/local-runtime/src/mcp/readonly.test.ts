import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { snapshotTools } from "./files.js";
import { readonlySession } from "./stdio.js";

let dir: string, root: string;
beforeEach(() => {
  dir = mkdtempSync(join(realpathSync.native(tmpdir()), "snapshot-"));
  root = join(dir, "work");
  mkdirSync(root);
  writeFileSync(join(root, "inventory.txt"), "Lot 1\nLOT 2");
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

it("requires initialization and exposes only the annotated snapshot tools", () => {
  const handle = readonlySession(root);
  const request = (method: string, params: object = {}) =>
    handle(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }));
  expect(request("tools/list")).toHaveProperty("error");
  expect(request("initialize", { protocolVersion: "2025-06-18" })).toMatchObject({
    result: { protocolVersion: "2025-06-18" },
  });
  expect(handle('{"jsonrpc":"2.0","method":"notifications/initialized"}')).toBeUndefined();
  expect(request("tools/list")).toMatchObject({
    result: {
      tools: ["list_files", "read_file", "search_text"].map((name) => ({
        name,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      })),
    },
  });
  expect(
    request("tools/call", { name: "read_file", arguments: { path: "inventory.txt" } }),
  ).toMatchObject({ result: { content: [{ type: "text", text: "Lot 1\nLOT 2" }] } });
  expect(request("tools/call", { name: "write_file" })).toHaveProperty("error");
  expect(
    request("tools/call", { name: "read_file", arguments: { path: "../private" } }),
  ).toMatchObject({ result: { isError: true } });
});

it("rejects aliases and traversal even when the final path is inside the snapshot", () => {
  const call = snapshotTools(root);
  mkdirSync(join(root, "nested"));
  for (const path of [
    "nested/../inventory.txt",
    join(root, "inventory.txt"),
    "D:inventory.txt",
    "\\\\host\\share",
    "inventory.txt:stream",
    "NUL",
    "inventory.txt.",
  ]) {
    expect(() => call("read_file", { path })).toThrow();
  }
});

it("skips metadata and linked entries on enumeration, search and direct access", () => {
  const call = snapshotTools(root);
  mkdirSync(join(root, ".git"));
  writeFileSync(join(root, ".git", "config"), "private");
  writeFileSync(join(dir, "secret"), "private");
  linkSync(join(dir, "secret"), join(root, "linked"));
  const outsideLink = join(root, "outsideLink");
  symlinkSync(dir, outsideLink, process.platform === "win32" ? "junction" : "dir");
  try {
    expect(call("list_files", {})).toBe("inventory.txt");
    expect(call("search_text", { query: "private" })).toBe("");
    for (const path of ["outsideLink/secret", "linked", ".git/config"])
      expect(() => call("read_file", { path })).toThrow();
    expect(() => call("list_files", { path: "outsideLink" })).toThrow();
  } finally {
    unlinkSync(outsideLink);
  }
});

it("pins the original root across calls", () => {
  const call = snapshotTools(root);
  renameSync(root, join(dir, "old"));
  mkdirSync(root);
  writeFileSync(join(root, "inventory.txt"), "other");
  expect(() => call("read_file", { path: "inventory.txt" })).toThrow();
});

it("rejects binary input, truncates on a UTF-8 boundary and limits literal matching lines", () => {
  const call = snapshotTools(root);
  const path = "data.txt";
  writeFileSync(join(root, path), "a\0b");
  expect(() => call("read_file", { path })).toThrow();
  writeFileSync(join(root, path), `${"x".repeat(256 * 1024 - 1)}中`);
  expect(call("read_file", { path })).toBe(`${"x".repeat(256 * 1024 - 1)}\n[truncated at 256 KiB]`);
  writeFileSync(join(root, path), "a[.*\n".repeat(101));
  const result = call("search_text", { query: "A[.*" });
  expect(result.split("\n")).toHaveLength(101);
  expect(result).toContain("data.txt:100: a[.*\n[truncated");
});
