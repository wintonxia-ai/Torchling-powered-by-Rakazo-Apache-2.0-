import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  ApprovalBridge,
  approvalSigner,
} from "../../../apps/api/src/torchling/stage-a-gateway/approval-bridge.js";
import type { Peer } from "../../../apps/api/src/torchling/stage-a-gateway/authority.js";
import { registration } from "../../../apps/api/src/torchling/stage-a-gateway/chat.js";
import { Delivery } from "../../../apps/api/src/torchling/stage-a-gateway/delivery.js";
import { Gateway } from "../../../apps/api/src/torchling/stage-a-gateway/gateway.js";
import { signingKey } from "../../../apps/api/src/torchling/stage-a-gateway/harness-envelope.js";
import {
  executionConfig,
  ReadonlyOperations,
} from "../../../apps/api/src/torchling/stage-a-gateway/operations.js";
import type { StageAPorts } from "../../../packages/contracts/src/stage-a/index.js";
import { runtimePolicy } from "../../../packages/contracts/src/stage-a/index.js";
import {
  runtimeDigest as digest,
  releaseAfterReceipt,
  saveWorktreeReceipt,
  transitionApproval,
} from "../../../packages/db/src/stage-a/runtime/index.js";
import { readonlyHost } from "../../../packages/local-runtime/src/bootstrap/host.js";
import { boot } from "../../../packages/local-runtime/src/bootstrap/index.js";
import type { WriteAuthorityV1 } from "../../../packages/local-runtime/src/harness/inspection.js";
import { verifyIsolation } from "../../../packages/local-runtime/src/platform/win32/isolation.js";
import type { Dispatch, Frame } from "../../../packages/local-runtime/src/transport/protocol.js";
import { readonlyRoot } from "../../../packages/local-runtime/src/workspace/readonly.js";
import { recoverWriteWorktree } from "../../../packages/local-runtime/src/workspace/write-worktree.js";

// A fixed stdio peer. It only proposes a replacement, and has no write access to the worktree.
const engine = `using System;
using System.Web.Script.Serialization;
using System.Collections.Generic;
class Peer {
 static JavaScriptSerializer json = new JavaScriptSerializer();
 static void Send(object msg){Console.WriteLine(json.Serialize(msg));Console.Out.Flush();}
 static int Main(){
  string line, instructions=null, proof=null;
  while((line=Console.ReadLine())!=null){
   dynamic msg=json.Deserialize<Dictionary<string,object>>(line);
   if(!msg.ContainsKey("id")) continue;
   if(!msg.ContainsKey("method")){
    if(msg["result"]["decision"]!="applied_by_host")return 7;
    Send(new{method="turn/completed",@params=new{threadId="thread",turn=new{id="turn",status="completed"}}});
    continue;
   }
   string method=msg["method"]; dynamic p=msg["params"]; object result;
   if(method=="initialize")result=new{userAgent="fixture 1.2.3"};
   else if(method=="account/read")result=new{account=new{type="fixture"}};
   else if(method=="model/list")result=new{data=new[]{new{id="model",supportedReasoningEfforts=new[]{"default"},defaultReasoningEffort="default"}}};
   else if(method=="config/batchWrite"){
     instructions=p["edits"][0]["value"];result=new{status="ok",filePath=p["filePath"]};
   } else if(method=="config/read")result=new{config=new{developer_instructions=instructions,project_doc_max_bytes=2400}};
   else if(method=="thread/start"){
    proof=p["torchlingWriteV1"]["isolationDigest"];
    result=new{thread=new{id="thread"},model="model",cwd=Environment.CurrentDirectory,approvalPolicy="never",
     sandbox=new{type="readOnly",networkAccess=false},torchlingWriteV1=p["torchlingWriteV1"]};
   } else if(method=="turn/start")result=new{turn=new{id="turn"}};
   else return 8;
   Send(new{id=msg["id"],result});
   if(method=="turn/start")Send(new{id=888,method="item/fileChange/requestApproval",
    @params=new{threadId="thread",turnId="turn",itemId="item",operation="replace_file_v1",
    isolationDigest=proof,path="local-only.txt",text="private replacement"}});
  }
  return 0;
 }
}`;

describe.runIf(process.platform === "win32" && process.arch === "x64")(
  "offline signed write",
  () => {
    const home = realpathSync.native(tmpdir());
    const { ProgramFiles, SystemRoot } = process.env;
    const git = join(ProgramFiles ?? "C:/Program Files", "Git/cmd/git.exe");
    const hash = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
    let dir: string, baseCommit: string, proofDigest: string, worktreeRef: string;
    let sandbox: NonNullable<Awaited<ReturnType<typeof verifyIsolation>>>;
    const current = { policyEpoch: "7", policyDigest: digest("policy") };
    const service: WriteAuthorityV1 = {
      version: 1,
      git,
      origins: ["https://engine.example"],
      trustedRules: new Map(),
      current: () => current.policyDigest,
      recover() {},
      bind() {},
      deliver() {
        return false;
      },
    };
    beforeAll(async () => {
      dir = mkdtempSync(join(home, "write-joint-"));
      const root = join(dir, "repo"),
        host = join(dir, "JobHost.exe"),
        binary = join(dir, "peer.exe");
      mkdirSync(root);
      const run = (...args: string[]) =>
        execFileSync(git, args, {
          cwd: root,
          windowsHide: true,
          encoding: "utf8",
          env: {
            SystemRoot,
            GIT_CONFIG_GLOBAL: "NUL",
            GIT_CONFIG_NOSYSTEM: "1",
          },
        }).trim();
      run("init", "-q", "--template=");
      writeFileSync(join(root, "local-only.txt"), "baseline");
      run("add", ".");
      run(
        "-c",
        "user.name=fixture",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "-qm",
        "base",
      );
      baseCommit = run("rev-parse", "HEAD");
      writeFileSync(join(dir, "peer.cs"), engine);
      for (const [src, out] of [
        [
          join(
            import.meta.dirname,
            "../../../packages/local-runtime/src/platform/win32/JobHost.cs",
          ),
          host,
        ],
        [join(dir, "peer.cs"), binary],
      ] as const)
        execFileSync(
          join(SystemRoot ?? "C:/Windows", "Microsoft.NET/Framework64/v4.0.30319/csc.exe"),
          ["/nologo", "/platform:x64", "/r:System.Web.Extensions.dll", "/out:" + out, src],
          { windowsHide: true, timeout: 15000 },
        );
      const binaryDigest = hash(binary);
      const verified = await verifyIsolation({
        root,
        host,
        hostDigest: hash(host),
        binary,
        binaryDigest,
        version: "1.2.3",
        installation: { binary, binaryDigest, pinned: true, kind: "native", source: "explicit" },
      });
      if (!verified?.canWrite) throw Error("missing fixture");
      sandbox = verified;
      const abort = new AbortController();
      const probe = await sandbox.launchWrite({
        runId: randomUUID(),
        baseCommit,
        service,
        signal: abort.signal,
        revoke: () => abort.abort(),
        until: () => Date.now() + 3800,
        expiresAt: Date.now() + 20000,
      });
      try {
        probe.isolation.check();
        proofDigest = probe.isolation.isolationDigest;
        worktreeRef = probe.isolation.tree.tree.ref;
      } finally {
        await probe.task.terminate();
        probe.snapshot.release();
        probe.isolation.tree.release(probe.isolation.tree.cleanupId);
      }
    }, 45000);
    afterAll(() => {
      if (dir) rmSync(dir, { recursive: true, maxRetries: 3 });
    });
    it.each(["approved", "epoch changed"] as const)(
      "joins Gateway and Win32 when %s",
      async (scenario) => {
        const keys = generateKeyPairSync("ed25519");
        const env = {
          STAGE_A_RUNTIME_HARNESS_KID: "fixture",
          STAGE_A_RUNTIME_HARNESS_PKCS8: keys.privateKey
            .export({ format: "der", type: "pkcs8" })
            .toString("base64"),
        };
        vi.stubEnv("TORCHLING_HARNESS_KID", "fixture");
        vi.stubEnv(
          "TORCHLING_HARNESS_SPKI",
          keys.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
        );
        const rootRef = sandbox.root.ref,
          runId = randomUUID(),
          workId = randomUUID(),
          expiresAt = new Date(Date.now() + 90000).toISOString();
        const scope = {
          orgId: "o",
          spaceId: "s",
          userId: "u",
          botId: "b",
          threadId: "t",
          channel: "native" as const,
        };
        const peer: Peer = {
          v: 1,
          userId: "u",
          deviceId: "d",
          installationId: "d",
          connectionId: "cx",
          scope,
          name: "local",
          sessionId: "session",
          wss: true,
          clientVersion: "3.0.9",
          policy: runtimePolicy(),
          capabilities: ["runtime.v1"],
        };
        const profile = {
          deviceId: "d",
          agentId: "codex",
          permissionMode: "approve_writes",
          modelId: "model",
          reasoningEffort: "default",
        } as const;
        const isolation = {
          sourceRootRef: rootRef,
          worktreeRef,
          proofDigest,
          baseCommit,
          expiresAt,
          mode: profile.permissionMode,
          agentId: "codex",
          binaryVersion: "1.2.3",
          protocolVersion: "app-server/stdio",
          deviceId: "d",
          runtimeVersion: "3.0.9",
          jobVerified: true,
          sandboxVerified: true,
          sourceReadOnly: true,
        } as const;
        const pin = {
          ...sandbox.agent.admission,
          deviceId: "d",
          agentId: profile.agentId,
          version: "3.0.9",
          protocolVersion: isolation.protocolVersion,
          write: {
            orgId: "o",
            spaceId: "s",
            userId: "u",
            botId: "b",
            mode: isolation.mode,
            workId,
            expiresAt,
            budget: { maxCount: 2, maxBytes: 100 },
            binaryVersion: "1.2.3",
            evidenceDigest: digest(isolation),
          },
        };
        expect(executionConfig({})).toBeUndefined();
        const config = executionConfig({
          STAGE_A_RUNTIME_WRITE_DISPATCH: "1",
          STAGE_A_RUNTIME_WRITE_HOSTS: JSON.stringify([pin]),
        });
        const trace: string[] = [];
        let recovery: Parameters<WriteAuthorityV1["recover"]>[1] | undefined,
          local: Parameters<WriteAuthorityV1["deliver"]>[1] | undefined;
        let job = "",
          phase = "reserved",
          policy = current;
        let pid = 0,
          renewedWithNewEpoch = false;
        const ports = readonlyHost(
          sandbox,
          (_, stage, value) => {
            trace.push(stage);
            if (stage === "started") pid = value;
          },
          false,
          {
            ...service,
            isolation,
            recover(_, ids) {
              recovery = ids;
              trace.push("recover");
            },
            bind(_, e, d) {
              expect(d).toBe(digest(e));
              expect(d).not.toBe(proofDigest);
              job = d;
              trace.push("bind");
            },
            deliver(_, r) {
              local = r;
              trace.push("deliver");
              return true;
            },
          },
        );
        let f: Dispatch,
          terminal: Frame<"event"> | undefined,
          answer: Frame<"approval"> | undefined;
        const failures: unknown[] = [];
        const db = {
          release() {},
          async query(sql: string) {
            const rows = sql.includes("SELECT * FROM torchling_governance.a_local_run")
              ? [
                  {
                    checkpoint_ref: JSON.stringify({ ...f, threadId: scope.threadId }),
                    run_id: runId,
                    work_id: workId,
                    engine_ref: "codex",
                    session_ref: f.operationId,
                    command_id: f.commandId,
                    workspace_ref: rootRef,
                    account_ref: "u",
                    installation_id: "d",
                    binding_id: "binding",
                    binding_revision: "1",
                    dispatch_id: f.dispatchId,
                    state: phase === "reserved" ? "queued" : "running",
                    turn_ref: phase,
                  },
                ]
              : sql.includes("AS epoch")
                ? [{ epoch: policy.policyEpoch }]
                : sql.includes("SELECT target_digest")
                  ? [{ target_digest: answer?.effect.target.id }]
                  : [];
            return { rows, rowCount: 1 };
          },
        };
        const pool = { connect: async () => db } as never;
        const signer = approvalSigner(env),
          controller = new AbortController();
        const bridge = new ApprovalBridge(
          pool,
          signer,
          async () => ({ decision: "pass", model: "offline" }),
          () => {},
        );
        const find = () => ({ gateway, peer });
        const delivery = new Delivery(pool, find, controller.signal);
        const ops = new ReadonlyOperations(
          pool,
          pool,
          config!.hosts,
          find,
          delivery,
          [],
          false,
          bridge,
        );
        vi.spyOn(ops, "policy").mockImplementation(async () => policy);
        vi.spyOn(ops.replies, "active").mockResolvedValue(true);
        ops.install({ receiveFrame: ops.receive.bind(ops) } as StageAPorts, controller.signal);
        const outbound: string[] = [];
        let server = Promise.resolve();
        const socket = {
          readyState: 1,
          onopen() {},
          onmessage(_event: { data: string }) {},
          close() {},
          send(data: string) {
            outbound.push(data);
            server = server
              .then(() => gateway.receive(JSON.parse(data)))
              .catch((e) => {
                failures.push(e);
              });
          },
        };
        const gateway: Gateway = new Gateway(
          peer,
          {
            authenticate: async () => true,
            reconcile: async () => true,
            observe: async () => true,
            current: async () => f.lease,
            reserve: async () => {
              throw Error("unused");
            },
            async transmit(frame, send) {
              if (frame.kind === "renew" && policy.policyEpoch === "8") renewedWithNewEpoch = true;
              await ops.verify(db as never, peer, frame);
              if (frame.kind === "dispatch") phase = "sent";
              if (frame.kind === "approval") {
                await transitionApproval(db as never, scope, frame, true);
                signer.verify(frame);
                answer = frame;
              }
              send();
            },
            async receipt(client, frame) {
              await ops.receipt(client, frame);
              if (frame.kind === "accepted") phase = "accepted";
            },
            async commit(_, frame) {
              await ops.verify(db as never, peer, frame);
              if (frame.seq === "2") {
                terminal = frame;
                delivery.finish(runId);
              }
              return { conflict: false, throughSeq: frame.seq, gap: false };
            },
          },
          (frame) => {
            trace.push(frame.kind);
            socket.onmessage({ data: JSON.stringify(frame) });
          },
          Date.now,
          () => true,
        );
        const rt = boot(
          ":memory:",
          "wss://runtime.invalid",
          { deviceId: "d", installationId: "d", connectionId: "cx" },
          ports,
          () => socket as unknown as WebSocket,
        );
        try {
          socket.onopen();
          await vi.waitFor(() => expect(rt.online()).toBe(true));
          const route = ops.writeRoute(scope, profile);
          if (!route) throw Error("unavailable writer");
          const input = registration(
            {
              ...route,
              scope,
              profile,
              bindingId: "binding",
              bindingRevision: "1",
              connectionId: "cx",
              policy,
              signing: {
                sign: signingKey(env),
                history: [],
                protocolVersion: isolation.protocolVersion,
                admissionDigest: route.write.admissionDigest,
                dimensions: {
                  d1: "guard",
                  d2: "role",
                  d3: "style",
                  d4: "",
                  basisDigest: digest("basis"),
                },
              },
            },
            runId,
            "update",
            expiresAt,
          );
          f = input.dispatch;
          expect(await delivery.committed(input)).toBe(true);
          await vi.waitFor(
            () =>
              expect(
                bridge.list(scope).length || terminal || failures.length,
                trace.join(" "),
              ).toBeTruthy(),
            { timeout: 12000 },
          );
          expect(failures).toEqual([]);
          const card = bridge.list(scope)[0];
          expect(card?.isolationDigest, trace.join(" ")).toBe(job);
          if (!card) throw Error("approval missing");
          expect(card.worktreeRef).toBe(worktreeRef);
          if (scenario === "approved") {
            await ops.decide(scope, card.approvalId, digest(card), "allow");
            expect(answer?.authorization).toBeDefined();
          } else {
            policy = { ...current, policyEpoch: "8" };
            await vi.waitFor(() => expect(trace).toContain("revoked"), { timeout: 4000 });
            expect(renewedWithNewEpoch).toBe(true);
            expect(bridge.list(scope)).toEqual([]);
            await expect(
              ops.decide(scope, card.approvalId, digest(card), "allow"),
            ).rejects.toThrow();
          }
          await vi.waitFor(
            () => expect(terminal || failures.length, trace.join(" ")).toBeTruthy(),
            { timeout: 9000 },
          );
          expect(failures).toEqual([]);
          if (!terminal || !local || !recovery) throw Error("no local evidence");
          expect(pid).toBeGreaterThan(0);
          expect(() => process.kill(pid, 0)).toThrow();
          expect(readFileSync(join(sandbox.root.path, "local-only.txt"), "utf8")).toBe("baseline");
          expect(outbound.join("")).not.toContain(recovery.recoveryId);
          expect(outbound.join("")).not.toMatch(/local-only\.txt|private replacement|[a-z]:\\\\/i);
          if (scenario === "approved") {
            expect(terminal.code, trace.join(" ")).toBe("completed");
            const receipt = terminal.receipt!;
            expect(receipt).toEqual({
              baseCommit,
              worktreeRef,
              changedFiles: [digest([rootRef, "local-only.txt"])],
              patchDigest: local.patchDigest,
              cleanupRef: recovery.cleanupId,
              verification: "passed",
            });
            expect(trace.indexOf("recover")).toBeLessThan(trace.indexOf("bind"));
            expect(local.changes[0]?.after).toBe(
              createHash("sha256").update("private replacement").digest("hex"),
            );
            expect(existsSync(join(home, "tl-" + recovery.recoveryId))).toBe(false);
            await saveWorktreeReceipt(
              db as never,
              scope,
              runId,
              f.commandId,
              f.lease.fence,
              receipt,
            );
            expect(
              await releaseAfterReceipt(
                db as never,
                runId,
                f.digest,
                "completed",
                terminal.payload.digest,
                digest(receipt),
              ),
            ).toBe(true);
            await expect(
              ops.verify(db as never, peer, {
                ...terminal,
                receipt: { ...receipt, patchDigest: digest("changed") },
              }),
            ).rejects.toThrow("unverified worktree");
          } else {
            expect(trace).toContain("frozen");
            expect(terminal.code).toBe("stopped");
            expect(terminal.receipt).toBeUndefined();
            expect(local.changes).toEqual([]);
          }
        } finally {
          controller.abort();
          await rt.disconnect();
          rt.queue.close();
          if (recovery && existsSync(join(home, "tl-" + recovery.recoveryId))) {
            const tree = recoverWriteWorktree(sandbox.root, readonlyRoot(home), recovery);
            tree.release(recovery.cleanupId);
          }
        }
      },
      45000,
    );
  },
);
