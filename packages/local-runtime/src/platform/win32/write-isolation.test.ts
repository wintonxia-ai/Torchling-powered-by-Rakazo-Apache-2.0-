import { generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { isolationEvidence } from "../../../../../scripts/stage-a/runtime/isolation-evidence.mjs";
import type { WriteAuthorityV1 } from "../../harness/inspection.js";
import { decisionPreimage, inspectWrites } from "../../harness/inspection.js";
import { command, header, live } from "../../queue/fixtures.js";
import type { Dispatch, Frame } from "../../transport/protocol.js";
import { digest } from "../../transport/protocol.js";
import { writeEnvironment } from "./write-isolation.js";

it.runIf(process.platform === "win32")(
  "binds one signed file approval to the attested job, bytes, target and current contents",
  async () => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    vi.stubEnv(
      "TORCHLING_HARNESS_SPKI",
      publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    );
    try {
      await isolationEvidence("revoked", async (isolation, renew) => {
        const { tree, isolationDigest } = isolation;
        const mode = "approve_writes",
          policyDigest = digest("policy");
        const frame = {
          ...command(),
          grant: {
            mode,
            writeVersion: 1,
            baseCommit: tree.baseCommit,
            rootRef: tree.rootRef,
            workId: "w",
            runtimeVersion: "3.0.9",
            policyDigest,
            admissionDigest: digest("admission"),
          },
          profile: { agentId: "codex", permissionMode: mode },
        } as unknown as Dispatch;
        let epoch = policyDigest;
        let signature = "";
        const bind = vi.fn();
        const service: WriteAuthorityV1 = {
          version: 1,
          git: "fixture",
          origins: [],
          trustedRules: new Map(),
          bind,
          current: () => epoch,
          signature: () => signature,
          recover() {},
          deliver() {},
        };
        const gate = inspectWrites(frame, isolation, service, () => {});
        expect(bind).toHaveBeenCalledWith(
          "r",
          isolation.evidence,
          isolationDigest,
          tree.policy,
          expect.any(Function),
        );
        const target = join(tree.work, "original.txt");
        async function proposal(rpcId: string) {
          renew();
          const p = {
            itemId: "i",
            rpcId,
            requestDigest: digest(rpcId),
            path: "original.txt",
            text: "写入",
          };
          gate.stage(p);
          expect(await gate.inspect("i", p.requestDigest, "command")).toBeNull();
          const details = await gate.inspect("i", p.requestDigest, "file");
          if (!details) throw Error("missing inspection");
          expect(details.bytes).toBe(6);
          const { count, bytes, contentDigest, target } = details;
          const request: Frame<"approval"> = {
            ...header,
            kind: "approval",
            commandId: "c",
            rpcId,
            lease: live,
            approvalId: rpcId,
            decision: "pending",
            effect: {
              count,
              bytes,
              contentDigest,
              target,
              operationId: rpcId,
              approvalId: rpcId,
              action: "file",
              reversible: false,
            },
          };
          gate.request(request);
          return { ...request, decision: "allow" as const };
        }
        const allow = await proposal("one");
        expect(() => gate.decide(allow)).toThrow();
        signature = sign(null, decisionPreimage(allow, isolationDigest), privateKey).toString(
          "base64url",
        );
        expect(() => gate.decide({ ...allow, effect: { ...allow.effect, bytes: 2 } })).toThrow();
        gate.decide(allow);
        renew();
        gate.revalidate();
        gate.respond("one", true);
        expect(readFileSync(target, "utf8")).toBe("写入");
        expect(() => gate.respond("one", true)).toThrow();
        const changed = await proposal("two");
        signature = sign(null, decisionPreimage(changed, isolationDigest), privateKey).toString(
          "base64url",
        );
        writeFileSync(target, "changed");
        expect(() => gate.decide(changed)).toThrow();
        epoch = digest("revoked");
        expect(gate.check).toThrow();
        gate.revoke();
        expect(() => gate.respond("two", true)).toThrow();
      });
    } finally {
      vi.unstubAllEnvs();
    }
  },
  45000,
);
it("creates only new tool homes and forwards no caller credentials or proxy settings", () => {
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), "tl-env-")),
    state = join(dir, "state");
  try {
    mkdirSync(state);
    const env = writeEnvironment(state);
    expect(Object.keys(env).sort()).toEqual(
      [
        "SystemRoot",
        "WINDIR",
        "HOME",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "TMP",
        "TEMP",
        "CODEX_HOME",
        "DSH_HOME",
        "GEMINI_CLI_HOME",
        "XDG_CONFIG_HOME",
        "XDG_CACHE_HOME",
        "CLAUDE_CONFIG_DIR",
        "MIMO_HOME",
        "TL_INTERNET_CLIENT",
      ].sort(),
    );
    expect(env.TL_INTERNET_CLIENT).toBe("0");
    for (const key of [
      "HOME",
      "USERPROFILE",
      "TEMP",
      "LOCALAPPDATA",
      "GEMINI_CLI_HOME",
      "CODEX_HOME",
    ])
      expect(env[key]?.startsWith(state)).toBe(true);
    expect(() => writeEnvironment(state)).toThrow();
  } finally {
    rmSync(dir, { recursive: true });
  }
});
it.runIf(process.platform === "win32")(
  "attests SID, Deny ACE and zero active processes on proxy failure",
  async () => {
    expect(await isolationEvidence("proxy")).toMatchObject({
      active: 0,
      blockedTargets: 5,
      outsideSampleWrites: 0,
    });
  },
  45000,
);
