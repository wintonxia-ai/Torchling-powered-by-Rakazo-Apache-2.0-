import { randomUUID } from "node:crypto";
import { check, org } from "../rehearsal/clone.mjs";
import { appointments } from "./appointments.mjs";
import { members, usage } from "./members.mjs";
import { botFixture, profile, scope } from "./scope.mjs";
import { bind, catalog, native } from "./skills.mjs";
import { unauthorized, verifyRow } from "./verify.mjs";

const api = "/api/v1/torchling/";
function flow(bot, role, complex) {
  const kinds =
    complex === "pair"
      ? ["START", "END"]
      : complex
        ? [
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
          ]
        : ["START", "BOT_TASK", "END"];
  const nodes = kinds.map((kind, i) => ({
    kind,
    id: randomUUID(),
    name: kind,
    x: i * 150,
    y: 100,
    botId: "",
    role: "",
    input: "",
    output: "",
    criteria: "",
    ...(kind === "BOT_TASK"
      ? {
          botId: bot,
          role: role?.name ?? "fixture",
          input: "count",
          output: "sum",
          criteria: "numeric",
        }
      : {}),
  }));
  return {
    id: randomUUID(),
    revision: 0,
    definition: {
      name: "R13 draft",
      category: "fixture",
      schemaVersion: 1,
      nodes,
      edges: nodes
        .slice(1)
        .map((n, i) => ({ from: nodes[i].id, to: n.id, condition: "", maxReturns: 0 })),
    },
  };
}
export async function cases(ctx, hit, rows, phase, probe) {
  const { leader, one, home, uid } = ctx;
  ctx.useSpace(home);
  const menu = await ctx.http(`${api}workspaces?view=navigation`);
  const publicBot = menu.publicBots[0]?.id;
  check(publicBot, "public bot");
  const skill = await native(ctx, hit);
  const shared = menu.spaces.find((s) => s.kind === "shared");
  ctx.shared = shared?.id;
  ctx.menu = menu;
  ctx.publicBot = publicBot;
  await usage(ctx, hit, phase);
  const apps = await hit("appointments-home", `${api}governance/appointments`);
  if (shared) {
    ctx.useSpace(shared.id);
    const pub = await hit("appointments-shared", `${api}governance/appointments`);
    for (const res of [apps, pub])
      if (res.value)
        Object.assign(res.row, {
          subjects: res.value.subjects.length,
          positions: res.value.positions.length,
          unassigned: res.value.subjects.filter((s) => !s.positionId).length,
        });
    ctx.useSpace(home);
  }
  let role;
  for (const r of rows) {
    if (probe && r.group !== "main") continue;
    const { action, line } = r;
    const name = `R13-${randomUUID().slice(0, 8)}`;
    let path = r.route.replace(":bot", encodeURIComponent(publicBot)),
      body;
    if (["rename", "profile"].includes(action)) {
      const got = await profile(
        ctx,
        hit,
        `${r.group}-${line}-${action}`,
        leader,
        action === "rename" ? "name" : "description",
      );
      r[phase] = got;
      continue;
    }
    switch (action) {
      case "personal":
        if (skill) path += `?skill=${encodeURIComponent(skill)}`;
        break;
      case "role":
        path += `?bot=${encodeURIComponent(leader)}`;
        break;
      case "flow":
        path += `?bot=${encodeURIComponent(leader)}`;
        break;
      case "saveFlow":
        body = flow(leader, role, line === 564 ? "pair" : line !== 870 && line !== 544);
        break;
      case "post":
        body = {
          action: "bot",
          bot: await botFixture(ctx),
          reason: name,
          brief: name,
          skillIds: [],
        };
        break;
      case "project":
        body = { action: "project", name, members: [], reason: name };
        break;
      case "publicModel":
      case "model":
        body = {
          action: "chatModel",
          bot: action === "model" ? leader : publicBot,
          connection: null,
        };
        break;
      case "spec":
        body = { action: "publish", title: name, data: { fixture: name } };
        break;
      case "org": {
        if (line === 612) {
          const team =
            ctx.createdTeam ??
            (await one(
              "SELECT id,revision FROM torchling_governance.ai_organizations WHERE org=$1 AND owner_id=$2 AND is_default",
              [org, uid],
            ));
          body = { action: "propose", id: team.id, revision: team.revision, charter: name };
        } else {
          const size = { 598: 3, 599: 2, 82: 1, 83: 4, 138: 2 }[line];
          body = {
            action: "create",
            requestId: randomUUID(),
            kind: line === 599 || line === 138 ? "evolution" : line === 83 ? "coding" : "custom",
            name,
            charter: "synthetic verification",
            members: (line === 599 || line === 138
              ? ["BOT-E01", "BOT-E02"]
              : ["BOT-002", "BOT-005", "BOT-003", "BOT-004"]
            )
              .slice(0, size)
              .map((template) => ({ template })),
          };
        }
        break;
      }
    }
    if (line === 564) {
      const preview = await hit("pair-preview", `${path}?validate=1`, body);
      preview.row.valid = preview.value?.issues?.length === 0;
    }
    const { row, value } = await hit(`${r.group}-${line}-${action}`, path, body);
    await verifyRow(ctx, hit, r, row, value, path, body);
    if (action === "flow") role = value?.roles?.[0];
    r[phase] = row;
  }
  await hit("skills-catalog", `${api}skill-roles?skill=SK-001`);
  await hit("specs-read", `${api}company-bots/${encodeURIComponent(publicBot)}/private-chat/specs`);
  if (skill) await bind(ctx, hit, skill);
  if (phase === "revised") {
    await catalog(ctx, hit);
    await unauthorized(ctx, hit);
    if (ctx.createdTeam) await members(ctx, hit, ctx.createdTeam.id);
  }
  await scope(ctx, hit, phase);
  await appointments(ctx, hit, phase);
}
