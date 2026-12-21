import { randomUUID } from "node:crypto";
import { check } from "./clone.mjs";
import { ref } from "./prepare.mjs";

const api = "/api/v1/torchling/";
export async function r13(ctx, stage) {
  const { http, one, leader, team, publicBot } = ctx;
  const endpoint = api + "workspaces",
    drafts = api + "workflow-drafts";
  stage.reselect = [];
  for (const bot of [leader, publicBot]) {
    const read = () => http(endpoint + "?view=models&bot=" + encodeURIComponent(bot));
    const before = await read();
    check(before.selected === null && before.models.length === 2, "smart routing choices");
    const selected = await http(endpoint, { action: "chatModel", bot, connection: null });
    const again = await http(endpoint, { action: "chatModel", bot, connection: null });
    const verified = await read();
    check(
      [selected, again, verified].every((x) => x.selected === null && x.models.length === 2),
      "smart routing idempotence",
    );
    stage.reselect.push({ bot: ref(bot), writes: 2, smart: true });
  }
  const lookup = async (bot) => {
    const { roles } = await http(drafts + "?bot=" + encodeURIComponent(bot));
    check(roles.length > 0, "R13 role lookup");
    return roles;
  };
  const roles = await lookup(leader);
  const gateway = await http(drafts + "?gateway=1");
  check(gateway.options.length === 0, "isolated engineering settings");
  ctx.useSpace(team.space);
  await lookup(team.leader);
  await lookup(ctx.state.executor);
  ctx.useSpace(ctx.home);
  await lookup(leader);
  const name = "R13件数核对";
  const mk = (kind, i) => ({
    id: randomUUID(),
    kind,
    name: kind,
    x: i * 120,
    y: 150,
    botId: "",
    role: "",
    input: "",
    output: "",
    criteria: "",
    ...(kind === "BOT_TASK"
      ? {
          botId: leader,
          input: "计算两批件数",
          output: "合计件数",
          criteria: "核对准确",
          role: roles[0].name,
          assignmentRoleId: roles[0].id,
        }
      : {}),
  });
  const edges = (nodes) =>
    nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id, condition: "", maxReturns: 0 }));
  const id = randomUUID();
  const save = async (revision, nodes) => {
    const entry = {
      id,
      revision,
      definition: { name, category: "测试", schemaVersion: 1, nodes, edges: edges(nodes) },
    };
    const preview = await http(drafts + "?validate=1", entry);
    const saved = await http(drafts, entry);
    check(
      saved.revision === revision + 1 &&
        Array.isArray(preview.issues) &&
        preview.issues.length === saved.issues.length,
      "workflow issue count",
    );
    const read = await http(drafts + "?id=" + id);
    check(
      read.revision === saved.revision && read.definition.nodes.length === nodes.length,
      "workflow reopen",
    );
    check(
      (await http(drafts)).items.some((x) => x.id === id && x.revision === saved.revision),
      "workflow list",
    );
    await http(drafts, entry, { status: 409 });
    return {
      revision: read.revision,
      nodes: nodes.length,
      issues: preview.issues.length,
      stale: 409,
    };
  };
  const simple = ["START", "BOT_TASK", "END"].map(mk);
  delete simple[1].assignmentRoleId;
  stage.draft = ref(id);
  stage.simple = await save(0, simple);
  const complex = [
    "START",
    "BOT_TASK",
    "ENGINEERING_TASK",
    "CONDITION",
    "PARALLEL_SPLIT",
    "JOIN",
    "HUMAN_APPROVAL",
    "QUALITY_CHECK",
    "DELIVERABLE",
    "END",
  ].map(mk);
  stage.complex = await save(1, complex);
  check(
    stage.simple.issues > 0 && stage.complex.issues > 0,
    "invalid drafts keep validation issues",
  );
  const current = await http(drafts + "?id=" + id);
  await http(drafts + "?publish=1", { id, ...current }, { status: 422 });
  await ctx.asMember(async () => {
    await http(api + "router", undefined, { status: 403 });
    await http(drafts + "?id=" + id, undefined, { status: 404 });
  });
  stage.persisted = await one(
    `select (select count(*)::int from torchling_governance.workflow_draft_revisions where draft_id=$1) revisions,
 (select count(*)::int from torchling_governance.workflow_releases where draft_id=$1) releases,
 (select count(*)::int from torchling_governance.workflow_instances where draft_id=$1) instances`,
    [id],
  );
  check(
    stage.persisted.revisions === 2 && !stage.persisted.releases && !stage.persisted.instances,
    "unfinished workflow did not run",
  );
}
