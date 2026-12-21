import { createHash } from "node:crypto";
import { DebugRecordSchema } from "@rakazo/contracts/stage-a";
import { multiPositionAfterTool as ex } from "@rakazo/contracts/stage-a/fixtures";
import type { Pool } from "@rakazo/db";
import { Hono } from "hono";
import { expect, it } from "vitest";
import { observer } from "../../../../../packages/adapters/src/stage-a/composition/evidence.js";
import {
  freezePersona,
  personaModeName,
} from "../../../../../packages/adapters/src/stage-a/composition/persona-prompt.js";
import type { Mount } from "./status.js";
import { mountViews } from "./views.js";

it("同一 Bot 切换模式后按实发记录回读两轮人格，旧记录不补造快照", async () => {
  const { orgId, spaceId, userId, botId, threadId } = ex.before.scope;
  const rows = new Map<string, Record<string, unknown>>();
  const query = async (sql: string, args: unknown[] = []) => {
    const result = (...rows: object[]) => ({ rows, rowCount: rows.length });
    if (sql.includes("current_user as role")) return result({ role: "rakazo_app", zone: "UTC" });
    if (sql.includes("visible_workspaces")) return result({ id: spaceId, kind: "private" });
    if (sql.includes("from public.member")) return result({ role: "owner" });
    if (sql.includes("from public.runs"))
      return result({ id: threadId, bot: botId, space: spaceId, run: args[2] });
    if (sql.includes("from torchling_governance.a_event")) return result();
    if (sql.includes("INSERT INTO torchling_governance.a_inference_trace")) {
      const fields = sql.split("(")[1]!.split(")")[0]!.split(",");
      const row = Object.fromEntries(fields.map((k, i) => [k, structuredClone(args[i])]));
      rows.set(String(row.run_id), row);
      return result({});
    }
    if (sql.includes("a_inference_trace")) {
      const row = rows.get(String(args[5]));
      if (
        !row ||
        (!sql.includes("distinct") &&
          (args[7] !== row.inference_id || !sql.includes("snapshot_ref")))
      )
        return result();
      return result(row);
    }
    if (sql.includes("a_bot_mode") || sql.includes("public_library_bindings"))
      throw Error("历史查询不可读取当前模式或人格");
    return result({});
  };
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
  const app = new Hono();
  const live = { key: "fixture", signal: new AbortController().signal };
  mountViews(app, {
    org: orgId,
    pool,
    live,
    session: async () => ({ sessionId: "session", actor: { userId, spaceId } }),
  } as unknown as Mount);
  const first = { ...ex.snapshot.personality, caution: 50 as const };
  const second = { ...first, caution: 100 as const };
  const presets = [
    { name: "日常均衡", dims: first },
    { name: "严谨复核", dims: second },
  ];
  async function send(rev: string, mode: typeof first | typeof second) {
    const { text, snapshot } = freezePersona(
      { mode, modeName: personaModeName(mode, null, presets) },
      rev,
    );
    const ctx = {
      ...ex.before,
      position: null,
      trace: {
        ...ex.before.trace,
        runId: "run" + rev,
        turnId: "run" + rev,
        inferenceId: "inf" + rev,
      },
    };
    await observer({ org: orgId, pool, ...live }, ctx, snapshot, text).sent(
      JSON.stringify({ system: text }),
    );
    expect(rows.get("run" + rev)?.snapshot_ref).toMatchObject({
      id: "run" + rev,
      rev: "1",
      digest: expect.any(String),
      persona: snapshot,
    });
    return createHash("sha256").update(text).digest("hex");
  }
  const oldDigest = await send("1", first);
  const newDigest = await send("2", second);
  expect(newDigest).not.toBe(oldDigest);
  async function read(rev: string) {
    const response = await app.request(
      "/api/v1/torchling/stage-a/debug/turns/run" +
        rev +
        "/inferences/inf" +
        rev +
        "?entry=management&replyId=run" +
        rev,
    );
    expect(response.status).toBe(200);
    return DebugRecordSchema.parse(await response.json());
  }
  expect(await read("1")).toMatchObject({
    runId: "run1",
    inferenceId: "inf1",
    persona: {
      modeRevision: "1",
      modeName: "日常均衡",
      dims: first,
      digest: oldDigest,
      layer1Injected: true,
    },
  });
  expect(await read("2")).toMatchObject({
    runId: "run2",
    inferenceId: "inf2",
    persona: { modeRevision: "2", modeName: "严谨复核", dims: second, digest: newDigest },
  });
  rows.get("run1")!.snapshot_ref = ex.before.identity;
  expect((await read("1")).persona).toBeNull();
});
