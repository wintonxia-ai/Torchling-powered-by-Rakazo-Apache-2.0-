import { randomUUID } from "node:crypto";
import { env } from "node:process";
import { crossWorkflowCommand } from "@rakazo/contracts/stage-a";
import { deferred } from "@rakazo/core/test-async";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../../database/client.js";
import { crossSpaceCommunicationAllowed } from "../../spaces/cross-space-communication.js";
import { compatible, handoff, projectPayload, validateGraph } from "./graph.js";
import {
  commandCrossWorkflow,
  crossArtifact,
  readCrossAudit,
  readCrossWorkflows,
} from "./index.js";

const g1 = {
  nodes: [
    {
      nodeId: "n_intake",
      title: "需求立项与拆分",
      spaceId: "spc_product_01",
      spaceKind: "ai_org",
      partyKey: "ai/11111111-1111-4111-8111-111111111101",
      assigneeBotId: "bot_pm_lead",
      assigneeUserId: null,
      duty: "明确客户需求、范围与验收标准",
      joinMode: "all",
      initiatorPolicy: { mode: "start_space_members", principalIds: [] },
      x: 64,
      y: 176,
    },
    {
      nodeId: "n_dev",
      title: "研发方案与实现",
      spaceId: "spc_dev_02",
      spaceKind: "ai_org",
      partyKey: "ai/11111111-1111-4111-8111-111111111102",
      assigneeBotId: "bot_dev_lead",
      assigneeUserId: null,
      duty: "完成架构设计、编码与自测交付",
      joinMode: "all",
      initiatorPolicy: null,
      x: 368,
      y: 80,
    },
    {
      nodeId: "n_legal",
      title: "法务合规审查",
      spaceId: "spc_legal_03",
      spaceKind: "ai_org",
      partyKey: "ai/11111111-1111-4111-8111-111111111103",
      assigneeBotId: "bot_legal_lead",
      assigneeUserId: null,
      duty: "核查隐私条款与对外交付合规性",
      joinMode: "all",
      initiatorPolicy: null,
      x: 368,
      y: 272,
    },
    {
      nodeId: "n_accept",
      title: "联合交付验收",
      spaceId: "spc_ops_04",
      spaceKind: "ai_org",
      partyKey: "ai/11111111-1111-4111-8111-111111111104",
      assigneeBotId: "bot_ops_lead",
      assigneeUserId: null,
      duty: "汇总研发与法务结论并完成最终交付",
      joinMode: "all",
      initiatorPolicy: null,
      x: 672,
      y: 176,
    },
  ],
  edges: [
    {
      edgeId: "e_intake_dev",
      fromNodeId: "n_intake",
      toNodeId: "n_dev",
      contract: "交付经确认的需求说明书与验收口径",
      allowedFields: ["artifact_ref", "objective", "title"],
      requireReview: false,
      conditionLabel: "技术实现分支",
    },
    {
      edgeId: "e_intake_legal",
      fromNodeId: "n_intake",
      toNodeId: "n_legal",
      contract: "提交涉外与隐私合规审查摘要",
      allowedFields: ["summary", "title"],
      requireReview: false,
      conditionLabel: "合规复核分支",
    },
    {
      edgeId: "e_dev_accept",
      fromNodeId: "n_dev",
      toNodeId: "n_accept",
      contract: "交付构建产物与测试结论",
      allowedFields: ["artifact_ref", "summary", "title"],
      requireReview: true,
      conditionLabel: "",
    },
    {
      edgeId: "e_legal_accept",
      fromNodeId: "n_legal",
      toNodeId: "n_accept",
      contract: "提交合规放行意见",
      allowedFields: ["summary", "title"],
      requireReview: false,
      conditionLabel: "",
    },
  ],
};
const g2 = {
  nodes: [
    {
      nodeId: "n_sales",
      title: "售前需求提报",
      spaceId: "spc_sales_05",
      spaceKind: "ai_org",
      partyKey: "ai/22222222-2222-4222-8222-222222222205",
      assigneeBotId: "bot_sales_lead",
      assigneeUserId: null,
      duty: "整理客户背景与报价范围",
      joinMode: "all",
      initiatorPolicy: { mode: "designated_principals", principalIds: ["user_alice"] },
      x: 80,
      y: 160,
    },
    {
      nodeId: "n_solution",
      title: "技术方案评审",
      spaceId: "spc_solution_06",
      spaceKind: "ai_org",
      partyKey: "ai/22222222-2222-4222-8222-222222222206",
      assigneeBotId: "bot_solution_lead",
      assigneeUserId: null,
      duty: "输出可行性评估与工期报价",
      joinMode: "all",
      initiatorPolicy: null,
      x: 400,
      y: 160,
    },
  ],
  edges: [
    {
      edgeId: "e_sales_solution",
      fromNodeId: "n_sales",
      toNodeId: "n_solution",
      contract: "提交脱敏后的客户需求与交付目标",
      allowedFields: ["objective", "title"],
      requireReview: true,
      conditionLabel: "",
    },
  ],
};
it("matches both locked digests independently of layout, order and duplicate fields", () => {
  const moved = structuredClone(g1);
  moved.nodes.reverse();
  moved.edges.reverse();
  moved.nodes[0]!.x += 55;
  moved.edges[0]!.allowedFields.push("title");
  expect(validateGraph(moved).digest).toBe(
    "00ae4bc1da4bf073c564fc0eea8b9eb5c6047827ba128255d51c8ec378a2e055",
  );
  expect(validateGraph(g2).digest).toBe(
    "6dd225ac5dace841b05ec3118ec5c24e15b75d36b1595629f1a7ccaa4cdd5941",
  );
});
it("rejects an all merge unreachable from a single selected start", () => {
  const g = structuredClone(g1);
  g.edges.splice(1, 1);
  expect(() => validateGraph(g)).toThrow(/任一到达/);
  g.nodes[3]!.joinMode = "any";
  expect(validateGraph(g).graph.nodes).toHaveLength(4);
});
it("rejects cycles, same-space edges and changed snapshot endpoints", () => {
  const g = structuredClone(g1);
  g.edges.push({ ...g.edges[0]!, edgeId: "last", fromNodeId: "n_accept", toNodeId: "n_intake" });
  expect(() => validateGraph(g)).toThrow(/循环/);
  g.edges.pop();
  g.nodes[1]!.spaceId = g.nodes[0]!.spaceId;
  expect(() => validateGraph(g)).toThrow(/不同空间/);
  g.nodes[1]!.spaceId = "new";
  expect(compatible(validateGraph(g1).graph, validateGraph(g).graph)).toBe(false);
});
it("enforces field projection, unique artifactRef and forward-only hops", () => {
  const edge = validateGraph(g1).graph.edges.find((e) => e.edgeId === "e_intake_legal")!;
  expect(
    projectPayload({ title: "ok", objective: "private", artifactRef: "private" }, edge),
  ).toEqual({ title: "ok" });
  expect(() =>
    projectPayload({ title: "x", artifactRef: "ok", artifact_ref: "no" }, edge),
  ).toThrow();
  expect(() => handoff([], "a", "a")).toThrow();
  expect(() => handoff(["a"], "b", "a")).toThrow();
  expect(() => handoff(["a", "b", "c"], "d", "e")).toThrow();
  expect(handoff(["a"], "b", "a", true)).toEqual(["a"]);
});
const port = Number(env.CWF_TEST_PORT);
describe.runIf(port >= 58000 && port <= 65535)(
  "isolated PG15 / real rakazo_app transactions",
  () => {
    const fixture = new Client({
      host: "127.0.0.1",
      port,
      database: "test_cwf",
      user: "cwf_fixture",
    });
    const { prisma, pool } = createDb(`postgresql://rakazo_app@127.0.0.1:${port}/test_cwf`, {
      encryptContent: false,
    });
    const actor = (userId = "boss") => ({
      org: "cwfo",
      userId,
      spaceId: userId === "boss" ? "sd" : "sa",
    });
    const send = async (input: object, uid = "boss") =>
      commandCrossWorkflow(prisma, actor(uid), crossWorkflowCommand.parse(input));
    const create = async (graph: unknown, uid = "boss") => {
      const result = await send(
        { action: "create", name: "test", graph, publishImmediately: true },
        uid,
      );
      if (!("flowId" in result)) throw Error();
      return result.flowId;
    };
    const start = async (
      flowId: string,
      startNodeId = "n_intake",
      uid = "boss",
      starterBotId?: string,
    ) => {
      const result = await send(
        {
          action: "start",
          flowId,
          startNodeId,
          payload: { title: "test", objective: "private", summary: "public" },
          starterBotId,
        },
        uid,
      );
      if (!("runId" in result)) throw Error();
      return result.runId;
    };
    const bind = (g: typeof g1 | typeof g2) => {
      const graph = structuredClone(g);
      graph.nodes.forEach((n, i) => {
        const key = "abcd"[i]!;
        n.spaceId = `s${key}`;
        n.partyKey = i === 3 ? "space/sd" : `ai/aa000000-0000-4000-8000-00000000000${key}`;
        n.spaceKind = i === 3 ? "space" : "ai_org";
        Object.assign(n, { assigneeBotId: i === 3 ? null : `bot-${key}` });
      });
      return graph;
    };
    const version = { authVersion: 1, layoutRevision: 1 };
    const read = async (id: string) =>
      (await readCrossWorkflows(prisma, actor())).flows.find((f) => f.w.id === id)!;
    beforeAll(async () => {
      await fixture.connect();
      expect((await fixture.query("SELECT current_database() db")).rows[0].db).toBe("test_cwf");
    });
    afterAll(async () => {
      await fixture.end();
      await prisma.$disconnect();
      await pool.end();
    });

    it("returns the original start receipt and rejects changed parameters without duplicate writes", async () => {
      const flowId = await create(bind(g1));
      const cmd = {
        action: "start",
        flowId,
        startNodeId: "n_intake",
        payload: { title: "one start" },
        idempotencyKey: randomUUID(),
      };
      const counts = async () =>
        (
          await fixture.query(
            `SELECT
          (SELECT count(*)::int FROM torchling_governance.a_cross_org_workflow_runs WHERE workflow_id=$1) AS runs,
          (SELECT count(*)::int FROM torchling_governance.a_cross_org_run_master_payloads p JOIN torchling_governance.a_cross_org_workflow_runs r ON r.id=p.run_id WHERE r.workflow_id=$1) AS masters,
          (SELECT count(*)::int FROM torchling_governance.a_cross_org_audit_events WHERE workflow_id=$1 AND action='run_started') AS audits,
          (SELECT count(*)::int FROM torchling_governance.a_cross_org_run_idempotency WHERE target_ref=$1::uuid::text AND action='start') AS receipts`,
            [flowId],
          )
        ).rows[0];
      const once = { runs: 1, masters: 1, audits: 1, receipts: 1 };
      expect(await counts()).toEqual({ runs: 0, masters: 0, audits: 0, receipts: 0 });
      const first = await send(cmd, "uu");
      expect(first).toMatchObject({ status: 200, runId: expect.any(String) });
      expect(await counts()).toEqual(once);
      expect(await send(cmd, "uu")).toEqual(first);
      expect(await counts()).toEqual(once);
      await expect(send({ ...cmd, payload: { title: "changed" } }, "uu")).rejects.toMatchObject({
        status: 409,
        reason: "IDEMPOTENCY_CONFLICT",
      });
      expect(await counts()).toEqual(once);
      const parallel = { ...cmd, idempotencyKey: randomUUID() };
      const [a, b] = await Promise.all([send(parallel, "uu"), send(parallel, "uu")]);
      expect(a).toEqual(b);
      expect(await counts()).toEqual({ runs: 2, masters: 2, audits: 2, receipts: 2 });
    }, 30000);
    it("version rollover discards pending approvals and pins reissued deliveries", async () => {
      const graph = bind(g2),
        flowId = await create(graph),
        runId = await start(flowId, "n_sales");
      const edgeId = "e_sales_solution";
      const action = (runRevision: number, kind: string) => ({
        flowId,
        runId,
        runRevision,
        action: kind,
        idempotencyKey: randomUUID(),
      });
      await send({ ...action(1, "advance"), edgeId, fromNodeId: "n_sales" });
      const old = (await read(flowId)).runs[0]!.deliveries[0]!.id;
      graph.nodes[0]!.duty = "revised";
      await send({
        flowId,
        action: "update",
        name: "rollover",
        graph,
        publishImmediately: true,
        ...version,
      });
      await send(action(3, "resume_run"));
      const resumed = (await read(flowId)).runs[0]!;
      expect(resumed.r.effective_auth_version).toBe(2);
      expect(resumed.deliveries[0]?.delivery_state).toBe("cancelled");
      await send({ ...action(4, "advance"), edgeId });
      await expect(send({ ...action(5, "approve"), deliveryId: old })).rejects.toMatchObject({
        status: 409,
      });
      const replacement = (await read(flowId)).runs[0]!.deliveries[1]!.id;
      const cmd = { ...action(5, "approve"), deliveryId: replacement };
      expect(await send(cmd)).toEqual(await send(cmd));
      expect((await read(flowId)).runs[0]?.r.active_node_ids).toEqual(["n_solution"]);
    }, 30000);
    it("does not reuse a frozen edge for another space", async () => {
      const graph = bind(g2),
        flowId = await create(graph),
        runId = await start(flowId, "n_sales");
      Object.assign(graph.nodes[1]!, {
        spaceId: "sc",
        partyKey: "ai/aa000000-0000-4000-8000-00000000000c",
        assigneeBotId: "bot-c",
      });
      await send({
        flowId,
        action: "update",
        name: "rerouted",
        graph,
        publishImmediately: true,
        ...version,
      });
      await expect(
        send({ flowId, runId, runRevision: 2, action: "resume_run", idempotencyKey: randomUUID() }),
      ).rejects.toMatchObject({ reason: "RUN_SNAPSHOT_INCOMPATIBLE" });
      expect((await read(flowId)).runs[0]?.r.state).toBe("paused_by_revoke");
    }, 30000);
    it("binds the exact file and refuses confirmation after revocation", async () => {
      const ref = randomUUID(),
        hash = "c".repeat(64);
      await fixture.query(
        `INSERT INTO public.artifacts(id,"spaceId","userId",name,"mimeType",size,hash,"storageKey",version) VALUES($1,'sa','aa','doc','text/plain',10,$2,'test',1)`,
        [ref, hash],
      );
      const flowId = await create(bind(g1));
      const receipt = await send(
        {
          flowId,
          action: "start",
          startNodeId: "n_intake",
          payload: { title: "test", artifactRef: ref },
          artifactVersion: 1,
          idempotencyKey: randomUUID(),
        },
        "aa",
      );
      if (!("runId" in receipt)) throw Error();
      const { runId } = receipt;
      const edgeId = "e_intake_dev";
      await send(
        {
          flowId,
          runId,
          edgeId,
          action: "advance",
          fromNodeId: "n_intake",
          runRevision: 1,
          idempotencyKey: randomUUID(),
          payload: { title: "handover" },
        },
        "aa",
      );
      const q = { runId, flowId, nodeId: "n_dev", edgeId, artifactVersion: 1 };
      expect((await crossArtifact(prisma, actor("bb"), q)).hash).toBe(hash);
      await expect(crossArtifact(prisma, actor("cc"), q)).rejects.toMatchObject({ status: 403 });
      await expect(
        crossArtifact(prisma, actor("bb"), { ...q, artifactVersion: 2 }),
      ).rejects.toMatchObject({ status: 403 });
      await send(
        { flowId, runId, action: "revoke_artifact", runRevision: 2, idempotencyKey: randomUUID() },
        "aa",
      );
      await expect(crossArtifact(prisma, actor("bb"), q, hash)).rejects.toMatchObject({
        status: 403,
      });
    }, 30000);
    it("disconnecting the final edge never borrows another flow's grant", async () => {
      const graph = bind(g2),
        flowId = await create(graph),
        runId = await start(flowId, "n_sales");
      const result = await send({
        ...version,
        action: "disconnect_and_pause",
        flowId,
        edgeId: "e_sales_solution",
      });
      expect(result).toMatchObject({
        workflowStatus: "paused",
        authVersion: 2,
        activeGrantCount: 0,
        pausedRunIds: [runId],
      });
      await expect(
        send({
          action: "advance",
          flowId,
          runId,
          runRevision: 2,
          edgeId: "e_sales_solution",
          idempotencyKey: randomUUID(),
        }),
      ).rejects.toMatchObject({ status: 403 });
    }, 30000);
    it.each([true, false])(
      "G1 review first %s and terminal receipt replay",
      async (first) => {
        const flowId = await create(bind(g1)),
          runId = await start(flowId);
        let revision = 1;
        const step = (edgeId: string, action = "advance") =>
          send(
            {
              flowId,
              runId,
              edgeId,
              action,
              runRevision: revision++,
              idempotencyKey: randomUUID(),
            },
            action === "approve"
              ? "boss"
              : edgeId === "e_dev_accept"
                ? "vv"
                : edgeId === "e_legal_accept"
                  ? "ww"
                  : "boss",
          );
        await step("e_intake_dev");
        await step("e_intake_legal");
        const branches = (await read(flowId)).runs[0]!;
        expect(branches.r.active_node_ids.sort()).toEqual(["n_dev", "n_legal"]);
        expect(
          branches.deliveries.find((d) => d.edge_id === "e_intake_legal")?.delivered_payload_json,
        ).toEqual({ title: "test", summary: "public" });
        if (!first) await step("e_legal_accept");
        await step("e_dev_accept");
        if (first) await step("e_dev_accept", "approve");
        expect((await read(flowId)).runs[0]!.r.active_node_ids).not.toContain("n_accept");
        if (first) await step("e_legal_accept");
        else await step("e_dev_accept", "approve");
        expect((await read(flowId)).runs[0]!.r.active_node_ids).toEqual(["n_accept"]);
        const command = {
          action: "complete_node",
          flowId,
          runId,
          nodeId: "n_accept",
          runRevision: revision,
          idempotencyKey: randomUUID(),
        };
        const receipt = await send(command);
        expect(await send(command)).toEqual(receipt);
        await expect(send({ ...command, runRevision: 999 })).rejects.toMatchObject({
          status: 409,
          reason: "IDEMPOTENCY_CONFLICT",
        });
        await expect(send(command, "xx")).rejects.toMatchObject({ status: 403 });
      },
      30000,
    );
    it("independent signatures, layout, representatives, pause and pending review restoration", async () => {
      const graph = bind(g2);
      Object.assign(graph.nodes[0]!.initiatorPolicy!, { principalIds: ["bot-a", "uu"] });
      const flowId = await create(graph, "aa");
      expect((await read(flowId)).grants).toHaveLength(0);
      await send(
        {
          action: "confirm_peer",
          flowId,
          authVersion: 1,
          graphDigest: validateGraph(graph).digest,
          spaceIds: ["sb"],
        },
        "bb",
      );
      const enabled = async () =>
        (
          await fixture.query(
            "SELECT enabled_by,enabled_at FROM torchling_governance.a_cross_org_workflows WHERE id=$1",
            [flowId],
          )
        ).rows;
      const saved = await enabled();
      await send(
        { ...version, action: "save_layout", flowId, layout: validateGraph(graph).layout },
        "aa",
      );
      expect(await enabled()).toEqual(saved);
      await expect(start(flowId, "n_sales", "uu", "bot-a")).rejects.toMatchObject({ status: 403 });
      await start(flowId, "n_sales", "aa", "bot-a");
      const runId = await start(flowId, "n_sales", "uu");
      const step = { flowId, runId, idempotencyKey: randomUUID(), edgeId: "e_sales_solution" };
      await send({ ...step, runRevision: 1, action: "advance" }, "uu");
      await send({ flowId, action: "pause", authVersion: 1, layoutRevision: 2 }, "aa");
      await expect(
        send({ ...step, runRevision: 3, action: "approve" }, "bb"),
      ).rejects.toMatchObject({ status: 403 });
      await send({ flowId, action: "resume", authVersion: 1 }, "aa");
      await send(
        { flowId, runId, action: "resume_run", runRevision: 3, idempotencyKey: randomUUID() },
        "aa",
      );
      await send({ ...step, runRevision: 4, action: "approve" }, "bb");
      const stop = {
        flowId,
        runId,
        action: "cancel_run",
        runRevision: 5,
        idempotencyKey: randomUUID(),
      };
      expect(await send(stop, "bb")).toEqual(await send(stop, "bb"));
    }, 30000);
    it("starts a new signature round after rejection", async () => {
      const g = bind(g2),
        flowId = await create(g, "aa");
      const cmd = {
        flowId,
        authVersion: 1,
        graphDigest: validateGraph(g).digest,
        spaceIds: ["sb"],
      };
      await send({ ...cmd, action: "reject_peer", reason: "review" }, "bb");
      expect((await read(flowId)).w.status).toBe("draft");
      await send({ flowId, action: "enable", authVersion: 1 }, "aa");
      expect((await read(flowId)).w.auth_version).toBe(2);
      await expect(send({ ...cmd, action: "confirm_peer" }, "bb")).rejects.toMatchObject({
        status: 409,
      });
    }, 30000);
    it("uses two independent sequences with keyset paging at one timestamp", async () => {
      const id = await create(bind(g1));
      const seq = Date.now();
      await fixture.query(
        `INSERT INTO torchling_governance.a_cross_org_audit_events(seq,event_id,org,workflow_id,actor_user_id,action,summary_zh,created_at)
 OVERRIDING SYSTEM VALUE VALUES($1,gen_random_uuid(),'cwfo',$2,'boss','flow_created','test','2099-01-01')`,
        [seq, id],
      );
      await fixture.query(
        `INSERT INTO torchling_governance.a_cross_space_block_events(seq,event_id,org,workflow_id,actor_user_id,entry_point,reason_code,summary_zh,dedupe_key,created_at)
 OVERRIDING SYSTEM VALUE VALUES($1,gen_random_uuid(),'cwfo',$2,'boss','workflow_api','test','test',gen_random_uuid()::text,'2099-01-01')`,
        [seq, id],
      );
      const all = await readCrossAudit(prisma, actor(), id, 50);
      expect(all.items.slice(0, 2).map((x) => x.sourceKind)).toEqual(["audit", "block"]);
      let cursor: string | undefined;
      const rows = [];
      do {
        const page = await readCrossAudit(prisma, actor(), id, 1, cursor);
        rows.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor && rows.length <= all.items.length);
      expect(rows).toEqual(all.items);
      await expect(readCrossAudit(prisma, actor("uu"), id, 1)).rejects.toMatchObject({
        status: 403,
      });
    }, 30000);
    it("keeps a different flow intact; a timeout cannot masquerade as pause", async () => {
      const flowId = await create(bind(g2)),
        other = await create(bind(g2));
      const cmd = { ...version, flowId, action: "pause" };
      await fixture.query("BEGIN");
      try {
        await fixture.query(
          "SELECT pg_advisory_xact_lock(hashtextextended('cwf:pair:cwfo:sa->sb',0))",
        );
        await expect(send(cmd)).rejects.toMatchObject({
          status: 503,
          reason: "LOCK_TIMEOUT_RETRY",
        });
      } finally {
        await fixture.query("ROLLBACK");
      }
      expect((await read(flowId)).grants).toHaveLength(1);
      await send(cmd);
      expect((await read(flowId)).grants).toHaveLength(0);
      expect((await read(other)).grants).toHaveLength(1);
    }, 30000);
    it("rechecks direction, third space and assigned bots after a synchronized revocation", async () => {
      const db = createDb(`postgresql://cwf_fixture@127.0.0.1:${port}/test_cwf`, {
        encryptContent: false,
      });
      const g = bind(g1);
      g.edges.forEach((e) => {
        const from = e.fromNodeId;
        e.fromNodeId = e.toNodeId;
        e.toNodeId = from;
      });
      g.nodes[0]!.initiatorPolicy = null;
      const flowId = await create(g);
      const check = () =>
        db.prisma.$transaction((tx) => crossSpaceCommunicationAllowed(tx, "bot-b", "bot-a"));
      await fixture.query(
        `UPDATE public.bots SET "crossSpaceCommunication"=true WHERE id IN ('bot-a','bot-b')`,
      );
      try {
        expect(await check()).toBe(true);
        await fixture.query(`UPDATE public.spaces SET "deletingAt"=now() WHERE id='sc'`);
        expect(await check()).toBe(false);
        await fixture.query(`UPDATE public.spaces SET "deletingAt"=null WHERE id='sc'`);
        await fixture.query(`UPDATE public.bots SET "spaceId"='sd' WHERE id='bot-c'`);
        expect(await check()).toBe(false);
        await fixture.query(`UPDATE public.bots SET "spaceId"='sc' WHERE id='bot-c'`);
        await fixture.query(`UPDATE public.spaces SET "pausedAt"=now() WHERE id='sc'`);
        expect(await check()).toBe(false);
        await fixture.query(`UPDATE public.spaces SET "pausedAt"=null WHERE id='sc'`);
        await fixture.query(`UPDATE public.bots SET "archivedAt"=now() WHERE id='bot-c'`);
        expect(await check()).toBe(false);
        await fixture.query(`UPDATE public.bots SET "archivedAt"=null WHERE id='bot-c'`);
        const gate = deferred<void>();
        const deliveries: string[] = [];
        const sendAfter = async () => {
          await gate.promise;
          if (await check()) deliveries.push("sent");
        };
        const waiting = sendAfter();
        await send({ ...version, flowId, action: "pause" });
        gate.resolve();
        await waiting;
        expect(deliveries).toEqual([]);
      } finally {
        await fixture.query(`UPDATE public.bots SET "archivedAt"=null WHERE id='bot-c'`);
        await fixture.query(
          `UPDATE public.spaces SET "pausedAt"=null,"deletingAt"=null WHERE id='sc'`,
        );
        await fixture.query(`UPDATE public.bots SET "spaceId"='sc' WHERE id='bot-c'`);
        await db.prisma.$disconnect();
        await db.pool.end();
      }
    }, 30000);
  },
);
