import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { expect, it } from "vitest";
import { accountModels, dshAccount, dshAcpArgs } from "./dsh-account.js";

const route = "deepseek-account";
const [flash, pro] = accountModels;
function choice(model: string, provider = route) {
  return { value: JSON.stringify([provider, model]) };
}
async function probe(
  choices: unknown[],
  options: {
    state?: string;
    live?: string[];
    protocol?: number;
    init?: boolean;
    session?: boolean;
  } = {},
) {
  const stdin = new PassThrough(),
    stdout = new PassThrough();
  const exit = new Promise<{ code: number; signal: null }>((resolve) => {
    stdin.once("finish", () => resolve({ code: 0, signal: null }));
  });
  const send = (frame: object) => stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...frame })}\n`);
  const secret = "unreportable-canary";
  stdin.on("data", (chunk) => {
    const { method, id } = JSON.parse(chunk.toString());
    const result =
      method === "initialize"
        ? { protocolVersion: options.protocol ?? 1, loggedIn: options.init }
        : {
            sessionId: secret,
            loggedIn: options.session,
            configOptions: [
              { id: "model", options: [{ group: "deepseek-official", options: [choice(pro)] }] },
              { id: "model", type: "select", options: [{ group: route, options: choices }] },
            ],
          };
    queueMicrotask(() => send({ id, result }));
  });
  const result = dshAccount({ stdin, stdout, exit }, "work", flash, route);
  send({
    method: "torchling/dsh",
    params: {
      route,
      state: options.state ?? "verified",
      models: options.live ?? [flash, pro],
      private: secret,
    },
  });
  const parsed = await result;
  expect(JSON.stringify(parsed)).not.toContain(secret);
  return parsed;
}

it("does not accept ACP current, duplicate, malformed or cross-provider options as a catalog", async () => {
  expect(
    await probe([
      choice(flash),
      choice(flash),
      null,
      { value: "[" },
      choice(pro, "deepseek-official"),
    ]),
  ).toMatchObject({
    loggedIn: false,
    models: [],
    detail: { reason: "placeholder_only", acpModelCount: 1 },
  });
});
it("distinguishes a missing account group from a model missing in the fresh listing", async () => {
  expect((await probe([])).detail.reason).toBe("no_model_group");
  expect((await probe([choice(flash), choice(pro)], { live: [pro] })).detail.reason).toBe(
    "selected_missing",
  );
});
it.each([
  [{ init: false }, "signed_out"],
  [{ session: false }, "signed_out"],
  [{ protocol: 7 }, "protocol_mismatch"],
  [{ state: "unauthorized", init: true }, "unauthorized"],
  [{ state: "unverified" }, "unverified"],
  [{ state: "unreportable-canary" }, "protocol_mismatch"],
] as const)("rejects contradictory or unrecognized authentication %j", async (status, reason) => {
  expect(await probe([choice(flash), choice(pro)], status)).toMatchObject({
    loggedIn: false,
    models: [],
    detail: { reason },
  });
});
it("limits account discovery to the intersection of approved, freshly listed and ACP models", async () => {
  const other = "other-model";
  expect(
    await probe([choice(flash), choice(pro), choice(other)], { live: [flash, pro, other] }),
  ).toMatchObject({
    loggedIn: true,
    models: [flash, pro],
    detail: { acpModelCount: 3 },
  });
});

it("boots the same ACP patch and needs a ready profile and a fresh event for the correct route", () => {
  const dir = mkdtempSync(join(tmpdir(), "tl-dsh-bridge-"));
  try {
    for (const name of ["dsh/lib", "dsh-app-boot/lib"])
      mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
    writeFileSync(
      join(dir, "dsh-app-boot/lib/index.js"),
      `
      export const loadLayeredEnv = () => ({}), getDshRuntimeVersion = () => "0.3.0-rc.4";
    `,
    );
    writeFileSync(
      join(dir, "dsh/lib/profile-boot.js"),
      `
      export function runProfile({profile,patchFiles}) {
        if (profile !== 'acp' || patchFiles.length !== 1 || patchFiles[0] !== 'test.yml') throw Error();
        let changed;
        const scenario = process.env.SCENARIO;
        return {ctx:{
          on(name, handler) {if (name === 'llm/models-updated') changed = handler},
          get(name) {
            if (name === 'deepseekAccount') return {
              getState: async()=>({status:'credential-stored'}),
              getProfile: async()=>scenario === 'revoked' ? null : {status:scenario === 'offline' ? 'failed':'ready',value:'private-profile'}
            };
            if (name === 'llm') return {
              listModels: async route=>{
                if(scenario !== 'fallback') changed(scenario === 'wrong' ? 'deepseek-official' : route);
                return [{id:'deepseek-flash',name:'private-label'},{id:'deepseek-v4-pro'}];
              }
            };
          }
        }};
      }
    `,
    );
    const cli = join(dir, "dsh-desktop-host/lib/cli.js");
    const args = dshAcpArgs(["--expose-internals", cli], ["acp", "--patch", "test.yml"]);
    function state(scenario: string) {
      const output = execFileSync(process.execPath, args, {
        cwd: dir,
        windowsHide: true,
        timeout: 5000,
        encoding: "utf8",
        env: { SystemRoot: process.env.SystemRoot, SCENARIO: scenario },
      });
      expect(output).not.toMatch(/private|sessionId/);
      return JSON.parse(output).params;
    }
    expect(state("revoked").state).toBe("expired");
    expect(state("offline").state).toBe("unverified");
    expect(state("fallback").state).toBe("local_catalog");
    expect(state("wrong").state).toBe("local_catalog");
    expect(state("live")).toEqual({ route, state: "verified", models: [flash, pro] });
  } finally {
    rmSync(dir, { recursive: true, maxRetries: 3 });
  }
});
