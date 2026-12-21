import { expect, it } from "vitest";
import { evolutionDigest, proposalInputs } from "./proposal-store.js";

const node = {
  nodeId: "review",
  name: "复核",
  assigneeBotId: "reviewer",
  duty: "核对交付物",
  entry: "收到交付物",
  handoff: "归档",
};
const workflow = {
  mode: "create",
  name: "验收",
  purpose: "验收交付物",
  routeSource: "order",
  summary: "长".repeat(400),
  nodes: Array.from({ length: 16 }, (_, index) => ({ ...node, nodeId: `n${index}` })),
};

it("keeps all sixteen nodes and the entire summary, rejecting overflow instead of trimming", () => {
  const schema = proposalInputs.workflow;
  const parsed = schema.parse(workflow);
  expect(parsed.nodes).toEqual(workflow.nodes);
  expect(parsed.summary).toEqual(workflow.summary);
  expect(schema.safeParse({ ...workflow, nodes: [...workflow.nodes, node] }).success).toBe(false);
  expect(schema.safeParse({ ...workflow, summary: `${workflow.summary}溢` }).success).toBe(false);
});

it("includes every skill recipient and the last workflow node in the draft digest", () => {
  const skill = proposalInputs.skill.parse({
    mode: "create",
    name: "复核",
    description: "复核交付物",
    body: "核对每项验收标准",
    summary: "同时挂载",
    targetBotIds: ["reviewer", "lead"],
  });
  expect(skill.targetBotIds).toEqual(["reviewer", "lead"]);
  expect(evolutionDigest(skill)).not.toEqual(evolutionDigest({ ...skill, targetBotIds: ["lead"] }));
  const nodes = [...workflow.nodes.slice(0, 15), { ...node, nodeId: "n15", duty: "重新验收" }];
  expect(evolutionDigest(workflow)).not.toEqual(evolutionDigest({ ...workflow, nodes }));
});
