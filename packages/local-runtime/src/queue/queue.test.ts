import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { Frame } from "../transport/protocol.js";
import { command, event, header, identity, live } from "./fixtures.js";
import { Queue } from "./store.js";

it("consumes only a locally pending, exact approval and forgets it on stop", () => {
  const q = new Queue(":memory:");
  try {
    q.accept(command(), live, identity);
    q.claim("r");
    const request: Frame<"approval"> = {
      ...header,
      kind: "approval",
      lease: live,
      commandId: "c",
      approvalId: "one",
      rpcId: "1",
      decision: "pending",
      effect: {
        approvalId: "one",
        target: command().spec,
        operationId: "op",
        action: "file",
        bytes: 1,
        count: 1,
        reversible: false,
        contentDigest: "a".repeat(64),
      },
    };
    const answer = { ...request, decision: "allow" };
    expect(() => q.control(answer, live, identity)).toThrow();
    q.expectApproval(request);
    expect(() => q.control({ ...answer, rpcId: "2" }, live, identity)).toThrow();
    expect(() => q.control(answer, live, identity)).toThrow();
    q.expectApproval(request);
    expect(q.control(answer, live, identity)).toEqual(answer);
    expect(() => q.control(answer, live, identity)).toThrow();
    q.expectApproval(request);
    q.stop("r");
    expect(() => q.control(answer, live, identity)).toThrow();
  } finally {
    q.close();
  }
});
it("recovers a committed WAL after abrupt process exit without second execution", () => {
  const dir = mkdtempSync(join(tmpdir(), "a5b-wal-")),
    path = join(dir, "queue.db");
  const child = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      `
 import {Queue} from './packages/local-runtime/src/queue/store.ts';
 import {command,live,identity,event} from './packages/local-runtime/src/queue/fixtures.ts';
 const q=new Queue(process.argv[1]); q.accept(command(),live,identity);q.claim("r");
 for(let i=1;i<=3;i++)q.append(event(i));process.exit(79)`,
      path,
    ],
    { windowsHide: true, encoding: "utf8" },
  );
  expect(child.status, child.stderr).toBe(79);
  const q = new Queue(path);
  try {
    expect(q.accept(command(), live, identity).replay).toBe(true);
    expect(q.claim("r")).toBe(false);
    expect(q.replay({ ...header, kind: "gap", fromSeq: "2" })).toEqual([event(2), event(3)]);
    expect(() => q.replay({ ...header, kind: "ack", throughSeq: "4" })).toThrow();
    for (const seq of ["1", "3", "2"]) q.replay({ ...header, kind: "ack", throughSeq: seq });
    expect(q.cursors()).toEqual([{ runId: "r", ack: "3" }]);
  } finally {
    q.close();
    rmSync(dir, { recursive: true });
  }
});
it("PG15 persists 1,3,2 with ACK 1,1,3 and freezes an altered receipt", () => {
  const child = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "scripts/stage-a/runtime/a5b-postgres.mjs",
      process.env.A5B_PG_BIN ?? "D:/Program Files/pg15/bin",
    ],
    {
      encoding: "utf8",
      windowsHide: true,
      timeout: 50000,
      env: {
        SystemRoot: process.env.SystemRoot,
        Path: process.env.Path,
        ComSpec: process.env.ComSpec,
        TEMP: tmpdir(),
        TMP: tmpdir(),
        PATHEXT: process.env.PATHEXT,
        USERNAME: process.env.USERNAME,
        USERDOMAIN: process.env.USERDOMAIN,
      },
    },
  );
  expect(child.status, child.stderr).toBe(0);
  expect(child.stdout).toContain('"acks":["1","1","3"]');
  expect(child.stdout).toContain("Cluster removed true");
}, 60000);
