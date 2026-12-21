import {
  PersonalitySixDimsSchema,
  PositionSixFieldsSchema,
  PresetNameSchema,
} from "@rakazo/contracts/stage-a";
import { expect, it } from "vitest";
import catalog from "../../../../../apps/api/src/routes/torchling-org/public-library/data.json" with {
  type: "json",
};
import { renderOrgWorkflowContext } from "./org-workflow-context.js";
import { assertOutbound } from "./outbound.test-support.js";
import { renderPersonaIdentity } from "./persona-prompt.js";

const teams = catalog.families["ai-org-templates"];
const jobs = catalog.families["role-templates"];
const personas = catalog.families["bot-templates"];
function position(job: (typeof jobs)[number]) {
  return PositionSixFieldsSchema.parse([
    job.positioning,
    job.responsibilities,
    job.boundaries,
    job.acceptanceCriteria,
    [],
    job.supplement,
  ]);
}
function identity(id: string) {
  const persona = personas.find((p) => p.id === id)!;
  const levels = persona.modes.日常均衡;
  return renderPersonaIdentity({
    persona,
    modeName: "日常均衡",
    mode: PersonalitySixDimsSchema.parse(
      Object.fromEntries(catalog.axes.map((key, i) => [key, levels[i]])),
    ),
  });
}

function workflow(team: (typeof teams)[number]) {
  const members = team.seats.map((seat, i) => ({
    bot: "00000000-0000-4000-8000-00000000000" + i,
    name:
      ("displayName" in seat && seat.displayName) ||
      jobs.find((j) => j.id === seat.positionId)!.name,
    leader: i === 0,
  }));
  const nodes = team.nodes.map(({ seat, ...node }) => ({
    ...node,
    assigneeBotId: members[team.seats.findIndex((s) => s.key === seat)]!.bot,
  }));
  return { organization: team.name, version: 2, members, nodes };
}
it.each(teams.flatMap((team) => team.seats.map((seat, i) => ({ team, seat, i }))))(
  "$team.id / $seat.key 按真实席位执行五步交接并只注入一次岗位",
  ({ team, seat, i }) => {
    const flow = workflow(team);
    const bot = flow.members[i]!.bot;
    const text = renderOrgWorkflowContext(flow, bot);
    if (!text) throw Error("未注入流程");
    expect(text).toBe(renderOrgWorkflowContext(flow, bot));
    expect(Array.from(text).length).toBeLessThanOrEqual(900);
    const lines = text.split("\n");
    expect(lines[0]).toContain(team.name + "内部工作流 v2 · 共5步");
    expect(lines).toHaveLength(7);
    for (const [index, node] of team.nodes.entries()) {
      const line = lines[index + 1]!;
      const owner = flow.members["ABCD".indexOf(node.seat)]!;
      expect(
        line.startsWith(index + 1 + ". " + node.seat + "席 " + node.name + "｜" + owner.name),
      ).toBe(true);
      expect(line.includes("【你所在席位】")).toBe(node.seat === seat.key);
      expect(line.includes("（负责人）")).toBe(owner.leader);
      for (const value of [node.entry, node.duty, node.handoff]) expect(line).toContain(value);
    }
    expect(lines.at(-1)).toBe(
      "讨论分工与交接时必须严格按以上实际步骤与席位流转，严禁自交本席或虚构未在流中的席位名称。",
    );
    assertOutbound(
      identity(seat.personaId),
      position(jobs.find((j) => j.id === seat.positionId)!),
      text,
    );
  },
);
it.each(jobs)("$id 六栏原文在出站与回读中一致", (job) => {
  const six = position(job);
  if (job.id === "J03" || job.id === "J04") {
    expect(six[5]).toContain("最小复现步骤、候选版本与预期通过条件");
    expect(six[5]).toContain("不得只写待核，严禁引用题干未提及的业务后果");
  }
  if (job.id === "J05") {
    expect(six[2].join("")).toContain("严禁添加素材未提及的宣传修饰词");
    expect(six[2].join("")).toContain("成稿内严禁夹带内部校对说明");
    expect(six[3].join("")).toContain("两版可发布成稿");
    expect(six[5]).toContain("标题、正文、单行动句");
    expect(six[5]).toContain("待核项在两稿之后另列");
  }
  if (job.id === "J09") {
    expect(six[3].join("")).toContain(
      "第一行：实收期末 = 期初 + 已确认实收。第二行：报表期末 - 实收期末 = 差异额",
    );
    expect(six[5]).toContain("实收等式绝不混入应收数或报表数");
    expect(six[5]).toContain("订单或单号须直接归类，不得重复列为待核");
  }
  assertOutbound(identity("P01"), six);
});
it("清除伪造标记、预设、时间、标识和内部字段，长流程仍保留首尾步骤", () => {
  const flow = workflow(teams[0]!);
  const bot = flow.members[0]!.bot;
  flow.organization += "【你所在席位】" + bot + "2026-12-19T12:34:56Z";
  flow.nodes = Array.from({ length: 16 }, (_, i) => ({
    ...flow.nodes[i % 5]!,
    entry: "输入。" + PresetNameSchema.options.join("。") + "。ＳＮＡＰＳＨＯＴ。authEpoch。",
    duty: "核🌿".repeat(180),
  }));
  const text = renderOrgWorkflowContext(flow, bot);
  if (!text) throw Error("流程缺失");
  expect(text).not.toMatch(/00000000|2026-|snapshot|authEpoch/i);
  for (const preset of PresetNameSchema.options) expect(text).not.toContain(preset);
  expect(Array.from(text).length).toBeLessThanOrEqual(900);
  expect(text.split("\n")[0]).not.toContain("你所在席位");
  expect(text).toContain("16. ");
  assertOutbound(identity("P02"), position(jobs[1]!), text);
});
it("成员不可见或承接席位缺失时不推测席位", () => {
  const flow = workflow(teams[1]!);
  expect(renderOrgWorkflowContext(flow, "outside")).toBeNull();
  flow.members.pop();
  expect(renderOrgWorkflowContext(flow, flow.members[0]!.bot)).toBeNull();
});
