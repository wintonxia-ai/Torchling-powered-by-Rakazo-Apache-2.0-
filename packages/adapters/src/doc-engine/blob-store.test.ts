import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunContext } from "../runs/assembly/run-context.js";
import type { ToolCall } from "../runs/tools/run-tool-gate.js";
import { toolHandler } from "../runs/tools/run-tools.js";
import {
  collectOrphans,
  legacyPgBytea,
  localManaged,
  publish,
  publishThenCommit,
  verifyBackendReadabilityAndRollback,
} from "./blob-store.js";
import { fileMime, inspectContent, safeHeaders } from "./content-inspector.js";
import { documentTools } from "./doc-tools.tool-definition.js";
import { docTools, registerDocRunService } from "./run-doc-tools.js";
import { runSandbox, sandboxArgs } from "./sandbox-runner.js";

const input = {
  org: "test",
  docId: randomUUID(),
  namespace: "torchling-attachments" as const,
  name: "a.md",
  bytes: Buffer.from("# Title"),
};
const dirs: string[] = [];
async function store() {
  const dir = await mkdtemp(join(tmpdir(), "doc-p1-"));
  dirs.push(dir);
  return localManaged(dir);
}
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});
it("publishes final immutable bytes before commit and cleans up a rejected save", async () => {
  const s = await store();
  let key = "";
  await expect(
    publishThenCommit(
      s,
      input,
      async (p) => {
        key = p.key;
        expect(await s.read(key)).toEqual(input.bytes);
        await expect(s.put(key, Buffer.from("overwrite"))).rejects.toMatchObject({
          code: "EEXIST",
        });
        throw new Error("conflict");
      },
      async () => false,
    ),
  ).rejects.toThrow("conflict");
  await expect(s.read(key)).rejects.toThrow();
  expect(
    (await readdir(dirs[0] ?? "", { recursive: true })).filter((p) => p.endsWith(".tmp")),
  ).toEqual([]);
});
it("collects only old unreferenced objects after ambiguous commit", async () => {
  const s = await store(),
    live = await publish(s, input);
  await expect(
    publishThenCommit(
      s,
      input,
      async () => {
        throw Error("disconnect");
      },
      async () => {
        throw Error("offline");
      },
    ),
  ).rejects.toThrow("disconnect");
  const exists = async (k: string) => k === live.key;
  expect(await collectOrphans(s, input.org, exists)).toBe(0);
  expect(await collectOrphans(s, input.org, exists, Date.now() + 3700000)).toBe(1);
  expect(await s.read(live.key, 2, 2)).toEqual(Buffer.from("Ti"));
});
it("rolls back a backend switch when any hash differs", async () => {
  const s = await store(),
    live = await publish(s, input);
  const legacy = legacyPgBytea(async () => Buffer.from("bad"));
  await expect(legacy.put(live.key, input.bytes)).rejects.toThrow("LEGACY_READ_ONLY");
  expect((await verifyBackendReadabilityAndRollback(s, legacy, [live])).store).toBe(s);
  expect((await verifyBackendReadabilityAndRollback(legacy, s, [live])).rolledBack).toBe(false);
});
describe("content boundary", () => {
  describe("binary glTF 2.0", () => {
    const json = Buffer.from('{"asset":{"version":"2.0"}} ');
    function glb(first = json, tail = Buffer.alloc(0)) {
      const b = Buffer.concat([Buffer.alloc(20), first, tail]);
      b.write("glTF");
      b.writeUInt32LE(2, 4);
      b.writeUInt32LE(b.length, 8);
      b.writeUInt32LE(first.length, 12);
      b.write("JSON", 16);
      return b;
    }
    function field(offset: number, value: number) {
      const b = glb();
      b.writeUInt32LE(value, offset);
      return b;
    }
    const bin = Buffer.from("0400000042494e0001020304", "hex");
    const mime = "model/gltf-binary";
    it("recognizes a minimal JSON-only model", () => {
      expect(fileMime("scene.GLB")).toBe(mime);
      expect(inspectContent("scene.glb", glb())).toMatchObject({ ext: "glb", mime });
    });
    it("publishes a model with a BIN chunk without changing its bytes", async () => {
      const bytes = glb(
        Buffer.from('{"asset":{"version":"2.0"},"buffers":[{"byteLength":4}]}'),
        bin,
      );
      const s = await store();
      const result = await publish(s, { ...input, name: "scene.GLB", bytes });
      expect(result.mime).toBe(mime);
      expect(await s.read(result.key)).toEqual(bytes);
    });
    it.each([
      ["plain text", Buffer.from("a text file with a .glb extension")],
      ["script", Buffer.from("<script>alert(1)</script>")],
      ["executable", Buffer.from("MZpayload")],
      ["ZIP", field(0, 0x04034b50)],
      ["incomplete first header", field(8, 19).subarray(0, 19)],
      ["version 1", field(4, 1)],
      ["incorrect total size", field(8, glb().length + 4)],
      ["BIN first", field(16, 0x004e4942)],
      ["truncated JSON", field(12, json.length + 4)],
      ["unaligned JSON", glb(json.subarray(0, -1))],
      ["empty JSON", glb(Buffer.alloc(0))],
      ["script in JSON chunk", glb(Buffer.from("alert(1)"))],
      ["unrelated JSON", glb(Buffer.from("{}  "))],
      ["wrong asset version", glb(Buffer.from('{"asset":{"version":"1.0"}} '))],
      ["invalid UTF-8", glb(Buffer.from('{"asset":{"version":"2.0"},"x":"\xff"} ', "latin1"))],
      ["partial chunk header", glb(json, bin.subarray(0, 4))],
      ["truncated BIN", glb(json, bin.subarray(0, 8))],
      ["unaligned BIN", glb(json, Buffer.from("0100000042494e0001", "hex"))],
      ["trailing bytes after BIN", glb(json, Buffer.concat([bin, Buffer.alloc(4)]))],
    ] as const)("rejects %s with HTTP 415", (_, bytes) => {
      expect(() => inspectContent("scene.glb", bytes)).toThrow(
        expect.objectContaining({ status: 415, code: "MAGIC_MISMATCH" }),
      );
    });
  });
  it.each([
    "docx",
    "xlsx",
    "pptx",
    "doc",
    "xls",
    "ppt",
    "pdf",
    "png",
    "jpeg",
    "gif",
    "webp",
    "mp4",
    "mov",
    "webm",
    "ogg",
    "mp3",
    "wav",
    "zip",
    "ofd",
    "xmind",
    "drawio",
    "svg",
    "tif",
    "tiff",
    "heic",
    "heif",
    "3mf",
    "md",
    "csv",
    "txt",
    "json",
    "yaml",
    "ts",
    "js",
    "sql",
  ])("refuses an executable disguised as %s", (ext) => {
    expect(() => inspectContent(`test.${ext}`, Buffer.from("MZpayload"))).toThrow();
  });
  it("rejects active payloads, NUL and invalid UTF-8", () => {
    for (const b of [
      Buffer.from("x<script>alert(1)</script>"),
      Buffer.from("<svg onload=x>"),
      Buffer.from([0]),
      Buffer.from([0xff]),
      Buffer.from("#!/bin/sh"),
    ])
      expect(() => inspectContent("a.txt", b)).toThrow();
    expect(safeHeaders()["Content-Security-Policy"]).toContain("sandbox");
    expect(safeHeaders()["Referrer-Policy"]).toBe("no-referrer");
  });
  it("examines compressed XML and archive entries before accepting Office input", () => {
    const zip = (files: Record<string, Uint8Array>) =>
      Buffer.from(
        zipSync({
          "[Content_Types].xml": Buffer.from("<Types/>"),
          "word/document.xml": Buffer.from("<document/>"),
          ...files,
        }),
      );
    expect(inspectContent("a.docx", zip({})).ext).toBe("docx");
    expect(() =>
      inspectContent("a.docx", zip({ "word/vbaProject.bin": Buffer.from("x") })),
    ).toThrow("MACRO_BLOCKED");
    expect(() =>
      inspectContent("a.docx", zip({ "word/evil.xml": Buffer.from("<!DOCTYPE foo>") })),
    ).toThrow("ZIP_BOMB_OR_XXE");
  });
  it("requires a pinned local image, a networkless read-only root and bounded scratch", async () => {
    const args = sandboxArgs(`sha256:${"1".repeat(64)}`, "job", "inspect", "png");
    expect(args).toEqual(
      expect.arrayContaining([
        "--network=none",
        "--pull=never",
        "--read-only",
        "--memory=512m",
        "--memory-swap=512m",
        "--cap-drop=ALL",
        expect.stringContaining("size=256m"),
      ]),
    );
    await expect(runSandbox("convert", "pdf", Buffer.alloc(0), "")).rejects.toMatchObject({
      status: 503,
      code: "SANDBOX_UNAVAILABLE",
    });
  });
});
it("routes five distinct builtin names through the live handler map with the original RunContext", async () => {
  const ctx = { runId: randomUUID() } as RunContext;
  const dispatch = vi.fn(async () => ({ ok: true }));
  const release = registerDocRunService(dispatch);
  try {
    const base = { baseRevisionId: randomUUID(), baseEtag: "revision-1" };
    const anchor = { kind: "text_lines", startLine: 1, endLine: 1 };
    const changes = {
      ...base,
      rationale: "spelling",
      ops: [{ op: "replace_lines", anchor, beforeText: "A", afterText: "B" }],
    };
    const args = {
      doc_outline: {},
      doc_read_range: { anchor },
      doc_propose_patch: changes,
      doc_apply_patch: {
        ...changes,
        mode: "bot_direct",
        botId: "b",
        workId: randomUUID(),
        attemptId: randomUUID(),
      },
      doc_diff_revisions: { fromRevisionId: randomUUID(), toRevisionId: randomUUID() },
    };
    const id = randomUUID();
    expect(documentTools.map((t) => t.name)).toEqual(Object.keys(args));
    for (const [name, v] of Object.entries(args)) {
      const handler = toolHandler(name);
      expect(handler).toBe(docTools[name as keyof typeof docTools]);
      expect(
        await handler(ctx, {
          args: { docId: id, ...v },
          finish: (v: unknown) => v,
        } as unknown as ToolCall),
      ).toEqual({ ok: true });
      expect(dispatch).toHaveBeenLastCalledWith(ctx, name, id, v);
    }
    expect(dispatch).toHaveBeenCalledTimes(5);
    expect(
      await toolHandler("doc_apply_patch")(ctx, {
        args: { docId: id, mode: "human_accept" },
        finish: (v: unknown) => v,
      } as unknown as ToolCall),
    ).toMatchObject({ status: 403, code: "HUMAN_ONLY_ACTION" });
  } finally {
    release();
  }
});

it("keeps snapshots and review objects through ambiguous publication and orphan collection", async () => {
  const s = await store();
  const retained = new Set<string>();
  await expect(
    publishThenCommit(
      s,
      input,
      async (p) => {
        retained.add(p.key);
        throw Error("uncertain commit");
      },
      async (key) => retained.has(key),
    ),
  ).rejects.toThrow("uncertain commit");
  expect(
    await collectOrphans(s, input.org, async (key) => retained.has(key), Date.now() + 7200000),
  ).toBe(0);
  for (const key of retained) expect(await s.read(key)).toEqual(input.bytes);
});
