// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import { act } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../../lib/query/query";
import { createQueryRoot } from "../../../../lib/query/query-root.test-support";
import { CrossOrgWorkflowStudio } from "./CrossOrgWorkflowStudio";
import {
  arrangeXY,
  autoLayout,
  canConnect,
  fitZoom,
  geometry,
  manualZoom,
  topology,
  validateGraph,
} from "./layout";
import type { Graph } from "./schemas";
import { centerSchema, commandSchema, decodeCenter, exampleSchema } from "./schemas";
import { key, setupGeometry } from "./xyflow/xyflow.test-support";

// V1.4 §5.3. One complete JSON value per example. No dependency on a local checkout of the specification.
const samples: unknown[] = [
  JSON.parse(
    `{"canCreate":true,"isEnterpriseAdmin":true,"spaces":[{"spaceId":"spc_product_01","spaceKind":"ai_org","partyKey":"ai/11111111-1111-4111-8111-111111111101","name":"产品规划中心","ownerId":"user_admin","ownerName":"夏总","ownedByMe":true,"assignees":[{"kind":"bot","id":"bot_pm_lead","name":"产品主 Bot","isLeader":true}]},{"spaceId":"spc_dev_02","spaceKind":"ai_org","partyKey":"ai/11111111-1111-4111-8111-111111111102","name":"研发交付中心","ownerId":"user_admin","ownerName":"夏总","ownedByMe":true,"assignees":[{"kind":"bot","id":"bot_dev_lead","name":"架构主 Bot","isLeader":true}]},{"spaceId":"spc_legal_03","spaceKind":"ai_org","partyKey":"ai/11111111-1111-4111-8111-111111111103","name":"法务合规中心","ownerId":"user_admin","ownerName":"夏总","ownedByMe":true,"assignees":[{"kind":"bot","id":"bot_legal_lead","name":"合规主 Bot","isLeader":true}]},{"spaceId":"spc_ops_04","spaceKind":"ai_org","partyKey":"ai/11111111-1111-4111-8111-111111111104","name":"交付验收中心","ownerId":"user_admin","ownerName":"夏总","ownedByMe":true,"assignees":[{"kind":"bot","id":"bot_ops_lead","name":"验收主 Bot","isLeader":true}]}],"flows":[{"id":"aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1","name":"产品需求到联合交付跨组织流","description":"产品规划拆分后并行进入研发与法务，双路汇聚完成最终验收","status":"active","authVersion":1,"layoutRevision":1,"graphDigest":"00ae4bc1da4bf073c564fc0eea8b9eb5c6047827ba128255d51c8ec378a2e055","involvedSpaceIds":["spc_dev_02","spc_legal_03","spc_ops_04","spc_product_01"],"consents":[{"spaceId":"spc_product_01","decision":"approved","signerName":"夏总","signerAuthority":"enterprise_admin","signedAt":"2026-12-18T05:50:00.000Z"},{"spaceId":"spc_dev_02","decision":"approved","signerName":"夏总","signerAuthority":"enterprise_admin","signedAt":"2026-12-18T05:50:00.000Z"},{"spaceId":"spc_legal_03","decision":"approved","signerName":"夏总","signerAuthority":"enterprise_admin","signedAt":"2026-12-18T05:50:00.000Z"},{"spaceId":"spc_ops_04","decision":"approved","signerName":"夏总","signerAuthority":"enterprise_admin","signedAt":"2026-12-18T05:50:00.000Z"}],"pendingSpaces":[],"myPendingSpaces":[],"activeGrantCount":4,"permissions":{"canEdit":true,"canEnable":true,"canConfirmPeer":false,"canRejectPeer":false,"canPause":true,"canStart":true,"canViewAudit":true},"graph":{"nodes":[{"nodeId":"n_intake","title":"需求立项与拆分","spaceId":"spc_product_01","spaceKind":"ai_org","spaceName":"产品规划中心","partyKey":"ai/11111111-1111-4111-8111-111111111101","assigneeBotId":"bot_pm_lead","assigneeUserId":null,"assigneeLabel":"产品主 Bot","duty":"明确客户需求、范围与验收标准","joinMode":"all","initiatorPolicy":{"mode":"start_space_members","principalIds":[]},"x":64,"y":176},{"nodeId":"n_dev","title":"研发方案与实现","spaceId":"spc_dev_02","spaceKind":"ai_org","spaceName":"研发交付中心","partyKey":"ai/11111111-1111-4111-8111-111111111102","assigneeBotId":"bot_dev_lead","assigneeUserId":null,"assigneeLabel":"架构主 Bot","duty":"完成架构设计、编码与自测交付","joinMode":"all","initiatorPolicy":null,"x":368,"y":80},{"nodeId":"n_legal","title":"法务合规审查","spaceId":"spc_legal_03","spaceKind":"ai_org","spaceName":"法务合规中心","partyKey":"ai/11111111-1111-4111-8111-111111111103","assigneeBotId":"bot_legal_lead","assigneeUserId":null,"assigneeLabel":"合规主 Bot","duty":"核查隐私条款与对外交付合规性","joinMode":"all","initiatorPolicy":null,"x":368,"y":272},{"nodeId":"n_accept","title":"联合交付验收","spaceId":"spc_ops_04","spaceKind":"ai_org","spaceName":"交付验收中心","partyKey":"ai/11111111-1111-4111-8111-111111111104","assigneeBotId":"bot_ops_lead","assigneeUserId":null,"assigneeLabel":"验收主 Bot","duty":"汇总研发与法务结论并完成最终交付","joinMode":"all","initiatorPolicy":null,"x":672,"y":176}],"edges":[{"edgeId":"e_intake_dev","fromNodeId":"n_intake","toNodeId":"n_dev","contract":"交付经确认的需求说明书与验收口径","allowedFields":["artifact_ref","objective","title"],"requireReview":false,"conditionLabel":"技术实现分支","grantActive":true},{"edgeId":"e_intake_legal","fromNodeId":"n_intake","toNodeId":"n_legal","contract":"提交涉外与隐私合规审查摘要","allowedFields":["summary","title"],"requireReview":false,"conditionLabel":"合规复核分支","grantActive":true},{"edgeId":"e_dev_accept","fromNodeId":"n_dev","toNodeId":"n_accept","contract":"交付构建产物与测试结论","allowedFields":["artifact_ref","summary","title"],"requireReview":true,"conditionLabel":"","grantActive":true},{"edgeId":"e_legal_accept","fromNodeId":"n_legal","toNodeId":"n_accept","contract":"提交合规放行意见","allowedFields":["summary","title"],"requireReview":false,"conditionLabel":"","grantActive":true}]},"activeRuns":[{"id":"cccccccc-1111-4111-8111-ccccccccccc1","title":"炬灵 3.0 官网改版联合交付","state":"running","pauseReason":null,"workflowAuthVersion":1,"activeNodeIds":["n_dev","n_legal"],"completedNodeIds":["n_intake"],"startedByName":"夏总","startedAt":"2026-12-18T06:00:00.000Z","revision":2,"artifactVersion":1,"canRevokeArtifact":true,"deliveries":[{"deliveryId":"eeeeeeee-1111-4111-8111-eeeeeeeeeee1","edgeId":"e_intake_dev","fromNodeId":"n_intake","toNodeId":"n_dev","targetSpaceId":"spc_dev_02","deliveryState":"delivered","approvalState":"not_required","deliveredPayload":{"title":"炬灵 3.0 官网改版联合交付","objective":"完成桌面与移动端首屏改版并达标对比度","artifactRef":"art_spec_v1"}},{"deliveryId":"eeeeeeee-1111-4111-8111-eeeeeeeeeee2","edgeId":"e_intake_legal","fromNodeId":"n_intake","toNodeId":"n_legal","targetSpaceId":"spc_legal_03","deliveryState":"delivered","approvalState":"not_required","deliveredPayload":{"title":"炬灵 3.0 官网改版联合交付","summary":"涉及官网隐私政策与用户协议更新摘要"}}],"availableActions":[{"kind":"advance","edgeId":"e_dev_accept","fromNodeId":"n_dev","toNodeId":"n_accept","toNodeTitle":"联合交付验收","requiresReview":true},{"kind":"advance","edgeId":"e_legal_accept","fromNodeId":"n_legal","toNodeId":"n_accept","toNodeTitle":"联合交付验收","requiresReview":false}]}],"updatedAt":"2026-12-18T05:50:00.000Z"}]}`,
  ),
  JSON.parse(
    `{"request":{"action":"create","name":"售前方案到技术评审流","description":"售前提交脱敏客户背景，技术方案团队完成可行性评估","publishImmediately":true,"graph":{"nodes":[{"nodeId":"n_sales","title":"售前需求提报","spaceId":"spc_sales_05","spaceKind":"ai_org","partyKey":"ai/22222222-2222-4222-8222-222222222205","assigneeBotId":"bot_sales_lead","assigneeUserId":null,"duty":"整理客户背景与报价范围","joinMode":"all","initiatorPolicy":{"mode":"designated_principals","principalIds":["user_alice"]},"x":80,"y":160},{"nodeId":"n_solution","title":"技术方案评审","spaceId":"spc_solution_06","spaceKind":"ai_org","partyKey":"ai/22222222-2222-4222-8222-222222222206","assigneeBotId":"bot_solution_lead","assigneeUserId":null,"duty":"输出可行性评估与工期报价","joinMode":"all","initiatorPolicy":null,"x":400,"y":160}],"edges":[{"edgeId":"e_sales_solution","fromNodeId":"n_sales","toNodeId":"n_solution","contract":"提交脱敏后的客户需求与交付目标","allowedFields":["objective","title"],"requireReview":true,"conditionLabel":""}]}},"response":{"status":200,"flowId":"bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2","workflowStatus":"pending_peer","authVersion":1,"layoutRevision":1,"graphDigest":"6dd225ac5dace841b05ec3118ec5c24e15b75d36b1595629f1a7ccaa4cdd5941","activeGrantCount":0,"pendingSpaceIds":["spc_solution_06"],"peerExpiresAt":"2026-12-25T06:00:00.000Z","message":"流程已提交，待「技术方案中心」负责人一键确认后自动启用并生效跨空间授权"}}`,
  ),
  JSON.parse(
    `{"request":{"action":"confirm_peer","flowId":"bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2","authVersion":1,"graphDigest":"6dd225ac5dace841b05ec3118ec5c24e15b75d36b1595629f1a7ccaa4cdd5941","spaceIds":["spc_solution_06"]},"response":{"status":200,"flowId":"bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2","workflowStatus":"active","authVersion":1,"layoutRevision":1,"graphDigest":"6dd225ac5dace841b05ec3118ec5c24e15b75d36b1595629f1a7ccaa4cdd5941","activeGrantCount":1,"pendingSpaceIds":[],"message":"已确认启用流程，对应 1 条跨空间协作连线授权已生效"}}`,
  ),
  JSON.parse(
    `{"request":{"action":"pause","flowId":"aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1","authVersion":1,"layoutRevision":1},"response":{"status":200,"flowId":"aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1","workflowStatus":"paused","authVersion":1,"layoutRevision":1,"activeGrantCount":0,"pausedRunCount":1,"pausedRunIds":["cccccccc-1111-4111-8111-ccccccccccc1"],"message":"流程已暂停，4 条跨空间协作授权已立即收回，1 项在途任务已安全暂停"}}`,
  ),
  JSON.parse(
    `{"status":400,"code":"SAME_SPACE_EDGE_FORBIDDEN","message":"跨组织连线起点与终点必须属于不同空间或组织，同组织内部步骤请在对应 AI 组织内部工作流中配置","invalidEdgeIds":["e_self_loop_01"]}`,
  ),
  JSON.parse(
    `{"status":403,"code":"CROSS_SPACE_FLOW_REQUIRED","message":"两个空间之间尚未启用跨组织工作流连线，禁止跨空间对话与数据流转"}`,
  ),
  JSON.parse(
    `{"status":410,"code":"LEGACY_ACTION_RETIRED","message":"已升级为可视化流程图「建流即授权」模式，请直接在画布中编辑节点连线并启用或暂停流程"}`,
  ),
  JSON.parse(
    `{"flowId":"aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1","items":[{"sourceKind":"block","seq":88,"eventId":"dddddddd-3333-4333-8333-ddddddddddd3","action":"cross_space_blocked","allowed":false,"actorName":"系统投递守卫","summaryZh":"已拦截暂停后的跨空间消息投递请求，未发出任何数据","createdAt":"2026-12-18T06:15:02.000Z","detail":{"entryPoint":"agent_message","reasonCode":"CROSS_SPACE_AUTH_REVOKED"}},{"sourceKind":"audit","seq":1042,"eventId":"dddddddd-3333-4333-8333-ddddddddddd2","action":"flow_paused","allowed":true,"actorName":"夏总","summaryZh":"暂停了「产品需求到联合交付跨组织流」，收回 4 条跨空间连线授权并安全暂停 1 项在途任务","createdAt":"2026-12-18T06:15:00.000Z","detail":{"revokedEdgeCount":4,"pausedRunCount":1,"authVersion":1,"graphDigest":"00ae4bc1da4bf073c564fc0eea8b9eb5c6047827ba128255d51c8ec378a2e055"}}],"nextCursor":"MjAyNi0xMi0xOFQwNjoxNTowMC4wMDBafGF1ZGl0fDEwNDI"}`,
  ),
  JSON.parse(
    `{"canCreate":true,"isEnterpriseAdmin":false,"spaces":[{"spaceId":"spc_solution_06","spaceKind":"ai_org","partyKey":"ai/22222222-2222-4222-8222-222222222206","name":"技术方案中心","ownerId":"user_bob","ownerName":"陈默","ownedByMe":true,"assignees":[{"kind":"bot","id":"bot_solution_lead","name":"方案主 Bot","isLeader":true}]}],"flows":[{"id":"bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2","name":"售前方案到技术评审流","description":"售前提交脱敏客户背景，技术方案团队完成可行性评估","status":"pending_peer","authVersion":1,"layoutRevision":1,"graphDigest":"6dd225ac5dace841b05ec3118ec5c24e15b75d36b1595629f1a7ccaa4cdd5941","involvedSpaceIds":["spc_sales_05","spc_solution_06"],"consents":[{"spaceId":"spc_sales_05","decision":"approved","signerName":"林清","signerAuthority":"space_owner","signedAt":"2026-12-18T06:00:00.000Z"}],"pendingSpaces":[{"spaceId":"spc_solution_06","spaceName":"技术方案中心","ownerName":"陈默"}],"myPendingSpaces":["spc_solution_06"],"activeGrantCount":0,"permissions":{"canEdit":true,"canEnable":false,"canConfirmPeer":true,"canRejectPeer":true,"canPause":false,"canStart":false,"canViewAudit":true},"graph":{"nodes":[{"nodeId":"n_sales","title":"售前需求提报","spaceId":"spc_sales_05","spaceKind":"ai_org","spaceName":"售前方案中心","partyKey":"ai/22222222-2222-4222-8222-222222222205","assigneeBotId":"bot_sales_lead","assigneeUserId":null,"assigneeLabel":"售前主 Bot","duty":"整理客户背景与报价范围","joinMode":"all","initiatorPolicy":{"mode":"designated_principals","principalIds":["user_alice"]},"x":80,"y":160},{"nodeId":"n_solution","title":"技术方案评审","spaceId":"spc_solution_06","spaceKind":"ai_org","spaceName":"技术方案中心","partyKey":"ai/22222222-2222-4222-8222-222222222206","assigneeBotId":"bot_solution_lead","assigneeUserId":null,"assigneeLabel":"方案主 Bot","duty":"输出可行性评估与工期报价","joinMode":"all","initiatorPolicy":null,"x":400,"y":160}],"edges":[{"edgeId":"e_sales_solution","fromNodeId":"n_sales","toNodeId":"n_solution","contract":"提交脱敏后的客户需求与交付目标","allowedFields":["objective","title"],"requireReview":true,"conditionLabel":"","grantActive":false}]},"activeRuns":[],"updatedAt":"2026-12-18T06:00:00.000Z"}]}`,
  ),
  JSON.parse(
    `{"rejectPeer":{"request":{"action":"reject_peer","flowId":"bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2","authVersion":1,"graphDigest":"6dd225ac5dace841b05ec3118ec5c24e15b75d36b1595629f1a7ccaa4cdd5941","spaceIds":["spc_solution_06"],"reason":"请收窄为仅传递任务标题与脱敏摘要"},"response":{"status":200,"flowId":"bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2","workflowStatus":"draft","authVersion":1,"layoutRevision":1,"activeGrantCount":0,"message":"已退回草稿，本版确认已作废且未生效任何跨空间授权"}},"disconnectLastEdge":{"request":{"action":"disconnect_and_pause","flowId":"bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2","edgeId":"e_sales_solution","authVersion":1,"layoutRevision":1},"response":{"status":200,"flowId":"bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2","workflowStatus":"paused","authVersion":2,"layoutRevision":1,"activeGrantCount":0,"removedEdgeIds":["e_sales_solution"],"pausedRunCount":1,"pausedRunIds":["cccccccc-2222-4222-8222-ccccccccccc2"],"message":"已断开最后一条跨组织连线并自动停用流程，授权已立即收回，1 项在途任务已安全暂停"}}}`,
  ),
  JSON.parse(
    `{"canCreate":false,"isEnterpriseAdmin":false,"spaces":[{"spaceId":"spc_legal_03","spaceKind":"ai_org","partyKey":"ai/11111111-1111-4111-8111-111111111103","name":"法务合规中心","ownerId":"user_admin","ownerName":"夏总","ownedByMe":false,"assignees":[{"kind":"bot","id":"bot_legal_lead","name":"合规主 Bot","isLeader":true}]}],"flows":[{"id":"aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1","name":"产品需求到联合交付跨组织流","description":"产品规划拆分后并行进入研发与法务，双路汇聚完成最终验收","status":"active","authVersion":1,"layoutRevision":1,"graphDigest":"00ae4bc1da4bf073c564fc0eea8b9eb5c6047827ba128255d51c8ec378a2e055","viewScope":"participant_subgraph","consents":[],"pendingSpaces":[],"myPendingSpaces":[],"activeGrantCount":2,"permissions":{"canEdit":false,"canEnable":false,"canConfirmPeer":false,"canRejectPeer":false,"canPause":false,"canStart":false,"canViewAudit":false},"readonlySubgraph":{"nodes":[{"nodeId":"n_intake","title":"上游交接节点","spaceLabel":"上游发起空间（脱敏）","assigneeLabel":"授权发起方","duty":"按连线白名单提交合规审查摘要","isAuthorizedMemberNode":false,"x":64,"y":176},{"nodeId":"n_legal","title":"法务合规审查","spaceId":"spc_legal_03","spaceLabel":"法务合规中心","assigneeLabel":"合规主 Bot","duty":"核查隐私条款与对外交付合规性","isAuthorizedMemberNode":true,"x":368,"y":176},{"nodeId":"n_accept","title":"下游验收节点","spaceLabel":"下游接收空间（脱敏）","assigneeLabel":"授权验收方","duty":"接收合规放行意见","isAuthorizedMemberNode":false,"x":672,"y":176}],"edges":[{"edgeId":"e_intake_legal","fromNodeId":"n_intake","toNodeId":"n_legal","contract":"提交涉外与隐私合规审查摘要","allowedFields":["summary","title"],"requireReview":false,"grantActive":true},{"edgeId":"e_legal_accept","fromNodeId":"n_legal","toNodeId":"n_accept","contract":"提交合规放行意见","allowedFields":["summary","title"],"requireReview":false,"grantActive":true}]},"activeRuns":[{"id":"cccccccc-1111-4111-8111-ccccccccccc1","title":"炬灵 3.0 官网改版联合交付","state":"running","pauseReason":null,"workflowAuthVersion":1,"activeNodeIds":["n_legal"],"completedNodeIds":[],"startedByName":"授权发起人","startedAt":"2026-12-18T06:00:00.000Z","revision":2,"artifactVersion":null,"canRevokeArtifact":false,"deliveries":[{"deliveryId":"eeeeeeee-1111-4111-8111-eeeeeeeeeee2","edgeId":"e_intake_legal","fromNodeId":"n_intake","toNodeId":"n_legal","targetSpaceId":"spc_legal_03","deliveryState":"delivered","approvalState":"not_required","deliveredPayload":{"title":"炬灵 3.0 官网改版联合交付","summary":"涉及官网隐私政策与用户协议更新摘要"}}],"availableActions":[{"kind":"advance","edgeId":"e_legal_accept","fromNodeId":"n_legal","toNodeId":"n_accept","toNodeTitle":"下游验收节点","requiresReview":false}]}],"updatedAt":"2026-12-18T05:50:00.000Z"}]}`,
  ),
];
const active = centerSchema.parse(samples[0]);
const peer = centerSchema.parse(samples[8]);
const member = centerSchema.parse(samples[10]);
const first = active.flows[0]!;
const g = first.graph!;
const firstEdge = g.edges[0]!;
const api = vi.fn<typeof fetch>();
const raw = (i: number) => samples[i - 1];
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
const identity = { orgId: "company", userId: "member", spaceId: "space" };
const text = () => document.body.textContent ?? "";
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const find = (name: string) =>
  buttons()
    .reverse()
    .find((b) => b.getAttribute("aria-label") === name || b.textContent?.trim() === name);
async function click(name: string | HTMLElement) {
  const el = typeof name === "string" ? find(name) : name;
  expect(el, typeof name === "string" ? name : "control").toBeTruthy();
  await act(async () => {
    el?.click();
    await flush();
  });
}
async function choose(name: string, option: string) {
  await click(document.querySelector<HTMLElement>(`[aria-label="${name}"]`)!);
  const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  await click(options.find((el) => el.textContent?.includes(option))!);
}
async function input(name: string, value: string) {
  const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `[aria-label="${name}"]`,
  );
  if (!field) throw Error(name);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
  });
}
async function render(
  next: { orgId: string; userId: string | null; spaceId: string } = identity,
  routed = false,
) {
  const page = <CrossOrgWorkflowStudio {...next} />;
  await act(async () => {
    root.render(
      <QueryUserProvider value={next.userId}>
        {routed ? <MemoryRouter>{page}</MemoryRouter> : page}
      </QueryUserProvider>,
    );
    await flush();
  });
  await act(flush);
}
async function mount(value: unknown) {
  api.mockImplementation(async () => Response.json(value));
  await render();
}
async function ready(value: string) {
  await vi.waitFor(async () => {
    await act(flush);
    expect(text()).toContain(value);
  });
}
function lastPost() {
  const call = api.mock.calls.filter(([, opts]) => opts?.method === "POST").at(-1);
  return call && JSON.parse(String(call[1]?.body));
}
function clean() {
  expect(text()).not.toMatch(
    /发起授权|编辑授权|跨组织接入与数据传递|授权双方|发起策略|实例 |[a-f0-9]{8}-[a-f0-9]{4}|spc_|n_intake|n_dev|n_legal|bot_dev|art_spec|graphDigest|runRevision|artifactRef|_peer|_review|authVersion/,
  );
}
beforeEach(() => {
  setupGeometry();
  vi.stubGlobal("fetch", api.mockReset());
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => {
    root.unmount();
    await flush();
  });
  root.queryClient.clear();
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it.each(samples.map((fixture, i) => ({ fixture, number: i + 1 })))(
  "accepts frozen example $number without dropping fields",
  ({ fixture }) => {
    expect(exampleSchema.parse(fixture)).toEqual(fixture);
  },
);
it("only sends positions and the two revisions when organizing the canvas", async () => {
  await mount(active);
  await ready("联合交付验收");
  await click("自动布局");
  api.mockResolvedValueOnce(Response.json({ flowId: first.id, layoutRevision: 2 }));
  await click("保存布局");
  expect(lastPost()).toEqual({
    action: "save_layout",
    flowId: first.id,
    authVersion: 1,
    layoutRevision: 1,
    layout: g.nodes.map(({ nodeId }) => ({ nodeId, ...arrangeXY(g).get(nodeId) })),
  });
});
it("does not use edit permission as a substitute for permission to enable", async () => {
  await mount(peer);
  await ready("确认启用");
  await click("技术方案评审");
  await input("职责", "补充报价");
  await click("应用修改");
  expect(find("保存并启用")).toBeUndefined();
  expect(find("存草稿")).toBeDefined();
  expect(find("确认启用")).toBeUndefined();
});
it("uses a stable idempotency key on retrying an approval and sends the run revision", async () => {
  const run = first.activeRuns[0]!;
  const delivery = run.deliveries[0]!;
  await mount({
    ...active,
    flows: [
      {
        ...first,
        activeRuns: [
          {
            ...run,
            state: "waiting_review",
            deliveries: [
              { ...delivery, deliveryState: "pending_review", approvalState: "pending" },
            ],
            availableActions: [{ kind: "approve", deliveryId: delivery.deliveryId }],
          },
        ],
      },
    ],
  });
  await ready("联合交付验收");
  await click("在途任务 (1)");
  api.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  await click("批准交接");
  await ready("操作未完成");
  const post = lastPost();
  expect(post).toMatchObject({
    action: "approve",
    deliveryId: delivery.deliveryId,
    runRevision: run.revision,
    idempotencyKey: expect.any(String),
  });
  api.mockResolvedValueOnce(Response.json({ flowId: first.id }));
  await click("批准交接");
  expect(lastPost()).toEqual(post);
});
it("renders an authorized terminal task without showing approval controls to a member", async () => {
  const view = member.flows[0]!,
    run = view.activeRuns[0]!;
  const graph = view.readonlySubgraph!;
  await mount({
    ...member,
    flows: [
      {
        ...view,
        readonlySubgraph: {
          ...graph,
          nodes: graph.nodes.slice(0, 2),
          edges: graph.edges.slice(0, 1),
        },
        activeRuns: [{ ...run, availableActions: [{ kind: "complete_node", nodeId: "n_legal" }] }],
      },
    ],
  });
  await ready("法务合规审查");
  await click("在途任务 (1)");
  expect(find("批准交接")).toBeUndefined();
  await click("完成法务合规审查");
  expect(lastPost()).toMatchObject({
    action: "complete_node",
    nodeId: "n_legal",
    runRevision: run.revision,
  });
});
it("loses every open view immediately when audit access is revoked", async () => {
  await mount(active);
  await ready("审计记录");
  api.mockResolvedValueOnce(Response.json(raw(6), { status: 403 }));
  await click("审计记录");
  await ready("访问权限暂时不可用");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(text()).not.toContain("产品规划中心");
});
it("exposes 24 nodes and 48 edges in the list when an overview is too small", async () => {
  const nodes = Array.from({ length: 24 }, (_, i) => ({
    ...g.nodes[i % 4]!,
    nodeId: `node${i}`,
    title: `流程节点 ${i + 1}`,
    x: i * 304,
    y: 0,
  }));
  const edges: Graph["edges"] = [];
  for (const stride of [1, 2, 3])
    for (let i = 0; i + stride < 24 && edges.length < 48; i++) {
      edges.push({
        ...firstEdge,
        edgeId: `line${edges.length}`,
        fromNodeId: `node${i}`,
        toNodeId: `node${i + stride}`,
      });
    }
  await mount({ ...active, flows: [{ ...first, graph: { nodes, edges } }] });
  await ready("流程节点 24");
  expect(host.querySelector("[data-canvas]")?.getAttribute("data-zoom")).toBe("0.25");
  expect(host.querySelectorAll("[data-link]")).toHaveLength(48);
  await click("结构清单");
  expect(buttons().filter((b) => b.textContent?.includes("直接交接"))).toHaveLength(48);
  expect(find("流程节点 24 交付验收中心")).toBeDefined();
});
async function reread(value: unknown) {
  api.mockResolvedValueOnce(Response.json(value));
  await act(async () => {
    await root.queryClient.refetchQueries({ queryKey: ["cross-org"] });
    await flush();
  });
}
it.each(["version", "scope"])("freezes the rejection reason on a changed %s", async (field) => {
  await mount(peer);
  await ready("确认启用");
  await click("退回");
  await input("退回原因", "范围过大");
  const change =
    field === "version"
      ? { authVersion: 2, graphDigest: "a".repeat(64) }
      : { myPendingSpaces: ["another"] };
  await reread({ ...peer, flows: [{ ...peer.flows[0], ...change }] });
  await ready("刷新最新画布");
  expect(find("确认退回")?.disabled).toBe(true);
  await click("确认退回");
  expect(lastPost()).toBeUndefined();
  await click("刷新最新画布");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
it.each([
  ["需求立项与拆分", "节点名称"],
  ["连线 研发方案与实现 → 联合交付验收", "交接要求"],
])("blocks stale inspector edits to %s before applying", async (target, field) => {
  await mount(active);
  await ready("联合交付验收");
  await click(target);
  await input(field, "旧版修改");
  await reread({ ...active, flows: [{ ...first, layoutRevision: 2 }] });
  await ready("刷新最新画布");
  expect(find("应用修改")?.matches(":disabled")).toBe(true);
  await click("应用修改");
  expect(find("存草稿")).toBeUndefined();
  expect(lastPost()).toBeUndefined();
});
it("keeps the inspector version on an applied draft", async () => {
  await mount(active);
  await ready("联合交付验收");
  await click("需求立项与拆分");
  await input("节点名称", "待提交的节点");
  await click("应用修改");
  await reread({ ...active, flows: [{ ...first, authVersion: 2 }] });
  await ready("刷新最新画布");
  expect(find("存草稿")?.disabled).toBe(true);
  await click("存草稿");
  expect(lastPost()).toBeUndefined();
});
it.each([200, 403])(
  "handles the sole accepted same-tick double submission on HTTP %s",
  async (status) => {
    await mount(peer);
    await ready("确认启用");
    const held = deferred<Response>();
    api.mockReturnValueOnce(held.promise);
    const button = find("确认启用")!;
    await act(async () => {
      button.click();
      button.click();
      await flush();
    });
    expect(api.mock.calls.filter(([, opts]) => opts?.method === "POST")).toHaveLength(1);
    await act(async () => {
      held.resolve(
        Response.json(status === 200 ? (raw(3) as { response: object }).response : raw(6), {
          status,
        }),
      );
      await flush();
    });
    if (status === 403) {
      await ready("访问权限暂时不可用");
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(
        root.queryClient
          .getQueriesData({ queryKey: ["cross-org"] })
          .every(([, value]) => value === undefined),
      ).toBe(true);
      expect(text()).not.toContain("技术方案中心");
    } else {
      await vi.waitFor(() =>
        expect(api.mock.calls.filter(([, opts]) => opts?.method === "GET")).toHaveLength(2),
      );
      expect(text()).not.toContain("操作未完成");
    }
  },
);
it("reuses start intent after a lost response and rotates it for changed input or an explicit new task", async () => {
  await mount(active);
  await ready("联合交付验收");
  await click("发起任务");
  await input("任务标题", "联合验收");
  async function lost() {
    api.mockRejectedValueOnce(new TypeError("connection lost"));
    await click("发起任务");
    await ready("操作未完成");
    return lastPost().idempotencyKey;
  }
  const firstKey = await lost();
  expect(firstKey).toBeTruthy();
  expect(await lost()).toBe(firstKey);
  await input("目标", "确认范围");
  const changed = await lost();
  expect(changed).not.toBe(firstKey);
  expect(await lost()).toBe(changed);
  await click("关闭");
  await click("发起任务");
  await input("任务标题", "联合验收");
  await input("目标", "确认范围");
  expect(await lost()).not.toBe(changed);
});
it("round-trips structured objects in graph, command and delivered payload", () => {
  const payload = {
    title: "验收",
    structured_json: { 步骤: ["签收", 2, null], 结果: { 通过: true } },
  };
  const graph = {
    ...g,
    edges: [{ ...firstEdge, allowedFields: ["title", "structured_json"] }, ...g.edges.slice(1)],
  };
  const run = first.activeRuns[0]!;
  const data = {
    ...active,
    flows: [
      {
        ...first,
        graph,
        activeRuns: [{ ...run, deliveries: [{ ...run.deliveries[0], deliveredPayload: payload }] }],
      },
    ],
  };
  expect(centerSchema.parse(JSON.parse(JSON.stringify(data)))).toEqual(data);
  expect(decodeCenter(data).flows[0]?.runs?.[0]?.deliveries[0]?.deliveredPayload).toEqual(payload);
  const cmd = {
    action: "start",
    flowId: first.id,
    startNodeId: g.nodes[0]!.nodeId,
    idempotencyKey: crypto.randomUUID(),
    payload,
  };
  expect(commandSchema.parse(cmd)).toEqual(cmd);
  for (const value of [[], null, "文本", 42])
    expect(
      commandSchema.safeParse({ ...cmd, payload: { ...payload, structured_json: value } }).success,
    ).toBe(false);
});
it("rejects an edge missing the title before submission", () => {
  const graph: Graph = {
    ...g,
    edges: g.edges.map((e) => ({ ...e, allowedFields: ["structured_json"] })),
  };
  expect(validateGraph(graph)).toContain("任务标题");
  expect(
    commandSchema.safeParse({
      action: "create",
      graph,
      name: "验收",
      description: "",
      publishImmediately: true,
    }).success,
  ).toBe(false);
  expect(decodeCenter({ ...active, flows: [{ ...first, graph }] }).flows[0]?.flow).toBeUndefined();
});
it("locks title and saves the selectable structured data field", async () => {
  await mount(active);
  await ready("联合交付验收");
  await click("连线 需求立项与拆分 → 研发方案与实现");
  const title = document.querySelector('[role="checkbox"][aria-label="任务标题"]')!;
  expect(title.getAttribute("aria-checked")).toBe("true");
  expect(title.matches(":disabled,[aria-disabled=true],[data-disabled]")).toBe(true);
  const box = document.querySelector<HTMLElement>('[role="checkbox"][aria-label="结构化数据"]')!;
  await act(async () => {
    box.click();
    await flush();
  });
  await click("应用修改");
  await click("存草稿");
  expect(lastPost().graph.edges[0].allowedFields).toEqual(
    expect.arrayContaining(["title", "structured_json"]),
  );
});
it("rejects a leaked member graph or unauthorized adjacency", () => {
  const view = member.flows[0]!;
  expect(centerSchema.safeParse({ ...member, flows: [{ ...view, graph: g }] }).success).toBe(false);
  const sub = view.readonlySubgraph!;
  expect(
    centerSchema.safeParse({
      ...member,
      flows: [
        {
          ...view,
          readonlySubgraph: { ...sub, nodes: sub.nodes.map((n) => ({ ...n, spaceId: "foreign" })) },
        },
      ],
    }).success,
  ).toBe(false);
});
it("drops display data on write, separates layout and confirmation versions", () => {
  const design = commandSchema.parse({
    action: "create",
    graph: g,
    name: "交接",
    description: "",
    publishImmediately: true,
  });
  expect(JSON.stringify(design)).not.toMatch(/grantActive|spaceName|assigneeLabel/);
  const fixture = raw(3) as { request: object };
  expect(commandSchema.parse({ ...fixture.request, layoutRevision: 7 })).toEqual(fixture.request);
});
it("keeps the page read-only for failed or missing permissions", async () => {
  const bad = { ...active, flows: [{ ...first, permissions: null }] };
  await mount(bad);
  await ready("流程图暂时不可用");
  expect(find("添加节点")).toBeUndefined();
  expect(find("发起任务")).toBeUndefined();
});
it("has an empty state and creates only with explicit permission", async () => {
  await mount({ ...active, flows: [], canCreate: false });
  await ready("暂无可参与");
  expect(find("新建工作流")).toBeUndefined();
  api.mockImplementation(async () => Response.json({ ...active, flows: [] }));
  await render({ ...identity, spaceId: "another" });
  await ready("新建工作流");
  await click("新建工作流");
  await ready("添加第一个节点");
  expect(find("添加第一个节点")).toBeDefined();
});
it("renders all four node properties, two branches and the merge", async () => {
  await mount(active);
  await ready("联合交付验收");
  expect(host.querySelectorAll("[data-point]")).toHaveLength(4);
  expect(host.querySelectorAll("[data-link]")).toHaveLength(4);
  for (const n of g.nodes)
    for (const s of [n.title, n.assigneeLabel, n.duty, n.spaceName]) expect(text()).toContain(s);
  await click("连线 研发方案与实现 → 联合交付验收");
  expect(text()).toContain("交接前需接收方审批");
  clean();
});
it("renders a single edge as a paused, dashed flow with task controls", async () => {
  const single = {
    ...peer.flows[0],
    status: "paused",
    permissions: { ...first.permissions, canPause: false, canStart: false },
    activeRuns: [
      { ...first.activeRuns[0], state: "paused_by_revoke", availableActions: [], deliveries: [] },
    ],
  };
  await mount({ ...peer, flows: [single] });
  await ready("恢复流程");
  expect(host.querySelectorAll("[data-link][stroke-dasharray]")).toHaveLength(1);
  await click("在途任务 (1)");
  expect(find("取消任务")).toBeDefined();
  expect(find("批准交接")).toBeUndefined();
  clean();
});
it("binds the confirmation to the signer's pending spaces and graph digest", async () => {
  await mount(peer);
  await ready("确认启用");
  expect(text()).toContain("售前方案中心 → 技术方案中心");
  expect(text()).toContain("目标、任务标题");
  api.mockResolvedValueOnce(Response.json((raw(3) as { response: object }).response));
  await click("确认启用");
  expect(lastPost()).toEqual((raw(3) as { request: object }).request);
});
it.each(["confirm_peer", "reject_peer"])(
  "signs only the local space in a masked pending graph via %s",
  async (action) => {
    const item = member.flows[0]!;
    const graph = item.readonlySubgraph!;
    const own = graph.nodes.find((n) => n.isAuthorizedMemberNode)!;
    const spaceId = own.spaceId!;
    await mount({
      ...member,
      flows: [
        {
          ...item,
          status: "pending_peer",
          activeRuns: [],
          activeGrantCount: 0,
          pendingSpaces: [{ spaceId, spaceName: own.spaceLabel, ownerName: "项目负责人" }],
          myPendingSpaces: [spaceId],
          permissions: {
            ...item.permissions,
            canStart: false,
            canConfirmPeer: true,
            canRejectPeer: true,
          },
        },
      ],
    });
    await ready("确认启用");
    expect(text()).toContain(own.spaceLabel);
    expect(find("保存布局")).toBeUndefined();
    if (action === "reject_peer") {
      await click("退回");
      await input("退回原因", "范围过大");
    }
    api.mockResolvedValueOnce(Response.json({ flowId: item.id, message: "已处理" }));
    await click(action === "confirm_peer" ? "确认启用" : "确认退回");
    expect(lastPost()).toMatchObject({
      action,
      spaceIds: [spaceId],
      flowId: item.id,
      graphDigest: item.graphDigest,
      authVersion: item.authVersion,
    });
  },
);
it("sends the reason when returning a pending flow", async () => {
  await mount(peer);
  await ready("确认启用");
  await click("退回");
  const { rejectPeer } = raw(10) as {
    rejectPeer: { request: { reason: string }; response: object };
  };
  await input("退回原因", rejectPeer.request.reason);
  api.mockResolvedValueOnce(Response.json(rejectPeer.response));
  await click("确认退回");
  expect(lastPost()).toEqual(rejectPeer.request);
});
it("disconnects the last persisted edge with an atomic pause", async () => {
  await mount(peer);
  await ready("确认启用");
  await click("连线 售前需求提报 → 技术方案评审");
  await click("断开连线");
  expect(text()).toContain("最后一条连线");
  const { disconnectLastEdge } = raw(10) as {
    disconnectLastEdge: { request: object; response: object };
  };
  api.mockResolvedValueOnce(Response.json(disconnectLastEdge.response));
  await click("确认断开");
  expect(lastPost()).toEqual(disconnectLastEdge.request);
});
it("draws only the authorized subgraph and allows its sole handoff", async () => {
  await mount(member);
  await ready("上游发起空间（脱敏）");
  expect(host.querySelectorAll("[data-point]")).toHaveLength(3);
  expect(host.querySelectorAll("[data-link]")).toHaveLength(2);
  for (const name of ["添加节点", "添加连线", "流程设置", "审计记录", "暂停流程", "新建工作流"])
    expect(find(name)).toBeUndefined();
  await click("在途任务 (1)");
  expect(text()).toContain("涉及官网隐私政策");
  expect(text()).not.toContain("完成桌面与移动端");
  expect(text()).not.toContain("批准交接");
  clean();
  const handoff = buttons().find(
    (b) =>
      b.textContent?.startsWith("法务合规审查") && b.textContent.endsWith("交接至下游验收节点"),
  );
  await click(handoff!);
  expect(lastPost()).toMatchObject({ action: "advance", edgeId: "e_legal_accept", runRevision: 2 });
});
it("keeps a draft on cancelled switching and discards it on an explicit switch", async () => {
  await mount({ ...active, flows: [first, ...peer.flows] });
  await ready("联合交付验收");
  await click("需求立项与拆分");
  await input("节点名称", "保留的修改");
  await click("应用修改");
  await click("流程管理");
  await click("新建工作流");
  expect(text()).toContain("放弃未保存");
  await click("取消");
  expect(text()).toContain("保留的修改");
  await click("流程管理");
  await click("新建工作流");
  await click("放弃并切换");
  expect(text()).not.toContain("保留的修改");
});
it("drops stale results and clears drawers on account, org, space change and sign-out", async () => {
  const pending = deferred<Response>();
  api.mockReturnValueOnce(pending.promise).mockImplementation(async () => Response.json(member));
  await render();
  await render({ ...identity, orgId: "other" });
  await ready("上游发起空间");
  await act(async () => {
    pending.resolve(Response.json(active));
    await flush();
  });
  expect(text()).not.toContain("产品主 Bot");
  await click("法务合规审查");
  await render({ ...identity, spaceId: "other" });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await render({ ...identity, userId: "other" });
  await ready("只读");
  await render({ ...identity, userId: null });
  expect(host.textContent).toBe("");
});
it("explains the two-space requirement when only a shared space is available", async () => {
  await mount({ ...active, spaces: [{ ...active.spaces[0], spaceKind: "space" }], flows: [] });
  await ready("新建工作流");
  await click("新建工作流");
  await ready("添加第一个节点");
  await click("结构清单");
  await click("添加节点");
  await ready("跨组织工作流需连接 2 个不同的 AI 组织或共享空间");
  expect(document.querySelector('[aria-label="所属空间"]')?.textContent).toContain("「共享空间」");
});
it("keeps creation editable after a policy 409 and displays the server reason", async () => {
  await mount({ ...active, flows: [] });
  await ready("新建工作流");
  await click("新建工作流");
  await ready("添加第一个节点");
  await input("工作流名称", "联合交付");
  await click("结构清单");
  for (const [index, name] of ["起点", "终点"].entries()) {
    await click("添加节点");
    await input("节点名称", name);
    await input("职责", "核对资料");
    if (index) await choose("所属空间", "「AI 组织」研发交付中心");
    await click("添加到画布");
  }
  await click("流程图");
  await click("从起点连线");
  await click("终点");
  await input("交接要求", "提交已核实资料");
  await click("建立连线");
  api.mockResolvedValueOnce(
    Response.json({ code: "REVIEW_UNAVAILABLE", message: "规范审查未通过" }, { status: 409 }),
  );
  await click("启用流程");
  await ready("规范审查未通过");
  expect(lastPost()).toMatchObject({ action: "create", publishImmediately: true });
  expect(find("刷新最新画布")).toBeUndefined();
  expect(find("启用流程")?.disabled).toBe(false);
});
it("only locks an update on a stale revision code", async () => {
  await mount(active);
  await ready("联合交付验收");
  await click("需求立项与拆分");
  await input("节点名称", "复核需求");
  await click("应用修改");
  api.mockResolvedValueOnce(
    Response.json({ code: "CONFLICT", message: "当前策略不允许" }, { status: 409 }),
  );
  await click("保存并启用");
  await ready("当前策略不允许");
  expect(find("刷新最新画布")).toBeUndefined();
  api.mockResolvedValueOnce(
    Response.json({ code: "STALE_REVISION", message: "版本过期" }, { status: 409 }),
  );
  await click("保存并启用");
  await ready("刷新最新画布");
  expect(lastPost()?.action).toBe("update");
});
it("clears on forbidden save while conflict offers an authoritative reload", async () => {
  await mount(peer);
  await ready("确认启用");
  api.mockResolvedValueOnce(Response.json({ code: "STALE_REVISION" }, { status: 409 }));
  await click("确认启用");
  await ready("刷新最新画布");
  await click("刷新最新画布");
  await ready("确认启用");
  api.mockResolvedValueOnce(Response.json(raw(6), { status: 403 }));
  await click("确认启用");
  await ready("访问权限暂时不可用");
  expect(text()).not.toContain("技术方案中心");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
it("isolates malformed slices and retries the directory, graph and tasks", async () => {
  expect(decodeCenter({ ...active, spaces: null }).flows[0]?.flow).toBeDefined();
  api
    .mockResolvedValueOnce(Response.json({ ...active, spaces: null }))
    .mockResolvedValueOnce(Response.json({ ...active, flows: [{ ...first, graph: null }] }))
    .mockResolvedValueOnce(Response.json({ ...active, flows: [{ ...first, activeRuns: null }] }))
    .mockImplementation(async () => Response.json(active));
  await render();
  await ready("工作流目录暂时不可用");
  expect(find("添加连线")).toBeUndefined();
  await click("重试工作流目录");
  await ready("流程图暂时不可用");
  await click("重试流程图");
  await ready("联合交付验收");
  await click("在途任务 (…)");
  await click("重试在途任务");
  await ready("炬灵 3.0 官网改版联合交付");
  clean();
});
it("retries audit locally and forwards the opaque cursor intact", async () => {
  await mount(active);
  await ready("审计记录");
  api
    .mockResolvedValueOnce(Response.json({}, { status: 500 }))
    .mockResolvedValueOnce(Response.json(raw(8)))
    .mockResolvedValueOnce(Response.json({ flowId: first.id, items: [], nextCursor: null }));
  await click("审计记录");
  await ready("审计记录暂时不可用");
  await click("重试审计记录");
  await ready("加载更多");
  expect(text()).toContain("已拦截暂停后");
  clean();
  await click("加载更多");
  const url = String(api.mock.calls.at(-1)?.[0]);
  expect(url).toContain(`cursor=${(raw(8) as { nextCursor: string }).nextCursor}`);
  expect(url).toContain("limit=30");
});
it("uses keyboard-accessible add-edge and list controls without drag", async () => {
  await mount({ ...active, flows: [{ ...first, graph: { ...g, edges: g.edges.slice(1) } }] });
  await ready("联合交付验收");
  await click("从需求立项与拆分连线");
  expect(find("需求立项与拆分")?.disabled).toBe(true);
  await click("研发方案与实现");
  await input("交接要求", "补齐需求说明");
  await click("建立连线");
  await click("结构清单");
  expect(text()).toContain("存草稿");
  expect(find("流程图")).toBeDefined();
});
it("checks Kahn layout, 390px overview, two-way reachability, duplicates and cycles", () => {
  const arranged = autoLayout(g);
  expect(topology(arranged).layers.map((l) => l.length)).toEqual([1, 2, 1]);
  expect(geometry(arranged).width).toBe(836);
  expect(fitZoom(390, 500, geometry(g)) * 836).toBeLessThanOrEqual(390);
  expect(fitZoom(390, 500, { width: 7000, height: 2000 })).toBe(0.25);
  expect(manualZoom(1.8)).toBe(1.5);
  expect(manualZoom(0.1)).toBe(0.5);
  expect(validateGraph(g)).toBeNull();
  expect(canConnect(g, g.nodes[0]!, g.nodes[1]!)).toBe(false);
  expect(canConnect(g, g.nodes[3]!, g.nodes[0]!)).toBe(false);
  expect(validateGraph({ ...g, edges: g.edges.slice(1) })).toContain("任一路到达");
  expect(
    validateGraph({
      ...g,
      edges: [
        ...g.edges,
        { ...firstEdge, edgeId: "new", fromNodeId: "n_accept", toNodeId: "n_intake" },
      ],
    }),
  ).toContain("绕回");
  const same: Graph = { ...g, nodes: g.nodes.map((n) => ({ ...n, spaceId: "same" })) };
  expect(validateGraph(same)).toContain("不同空间");
});

it("R1-A-03: explains missing contract requirement on cross-space edge and enables submit once filled", async () => {
  const threeNodes = g.nodes.slice(0, 3);
  await mount({
    ...active,
    flows: [{ ...first, graph: { nodes: threeNodes, edges: [] } }],
  });
  await ready("法务合规审查");
  expect(host.querySelector('[data-testid="cross-org-boundary-banner"]')?.textContent).toContain(
    "交接要求",
  );
  await click("从需求立项与拆分连线");
  await click("研发方案与实现");
  const submit = find("建立连线")!;
  expect(submit.disabled).toBe(true);
  const reasons = document.querySelector('[data-testid="edge-missing-reasons"]');
  expect(reasons?.textContent).toContain("交接要求");
  const contractInput = document.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="交接要求"]',
  )!;
  expect(contractInput.required).toBe(true);
  expect(contractInput.placeholder).toContain("交接");
  expect(text()).toContain("交接要求 *");
  clean();

  await input("交接要求", "交付脱敏需求说明并由研发负责人确认");
  expect(document.querySelector('[data-testid="edge-missing-reasons"]')).toBeNull();
  expect(find("建立连线")?.disabled).toBe(false);
  await click("建立连线");
  expect(text()).toContain("存草稿");
});

it("R1-A-03: renders explicit same-space boundary guidance and /w/org/ai-orgs link when all canvas nodes share one space", async () => {
  const sameSpaceNodes = [
    { ...g.nodes[0]!, nodeId: "n_seat_a", title: "统筹席位", spaceId: "spc_product_01" },
    {
      ...g.nodes[1]!,
      nodeId: "n_seat_b",
      title: "方案席位",
      spaceId: "spc_product_01",
      spaceName: "产品规划中心",
    },
  ];
  await mount({
    ...active,
    flows: [{ ...first, graph: { nodes: sameSpaceNodes, edges: [] } }],
  });
  await ready("方案席位");
  expect(host.querySelector('[data-testid="cross-org-boundary-banner"]')?.textContent).toContain(
    "同一空间",
  );
  await click("添加连线");
  await choose("来源节点", "统筹席位");
  const guidance = document.querySelector('[data-testid="cross-org-same-space-guidance"]');
  expect(guidance?.textContent).toContain("同空间多席位不可在跨组织画布直接连线");
  const aiOrgLink = document.querySelector<HTMLAnchorElement>(
    '[data-testid="cross-org-goto-ai-orgs"]',
  );
  expect(aiOrgLink?.getAttribute("href")).toBe("/w/org/ai-orgs");
  expect(document.querySelector('[data-testid="edge-missing-reasons"]')?.textContent).toContain(
    "同一空间",
  );
  expect(find("建立连线")?.disabled).toBe(true);
});

vi.mock("../../org/studio", () => ({
  useRoster: () => ({
    data: {
      teams: [
        { id: "denied", space: "home", name: "隐藏" },
        { id: "allowed", space: "visible", name: "设计中心" },
      ],
    },
  }),
}));
vi.mock("../../../../shell-v3/workspace-context", () => ({
  useWorkspace: () => ({
    data: {
      spaces: [
        { kind: "private", id: "home" },
        { kind: "ai-organization", id: "visible" },
      ],
    },
  }),
}));
vi.mock("../internal-gov/InternalWorkflowPage", () => ({
  InternalWorkflowPage: ({ embedded, spaceId }: { embedded: boolean; spaceId: string }) => (
    <p>
      {embedded && spaceId} {useLocation().search}
    </p>
  ),
}));
it("switches in place using only a roster team mapped to a visible AI space", async () => {
  api.mockImplementation(async () => Response.json(active));
  await render(identity, true);
  await ready("联合交付验收");
  await click("自动布局");
  await click("组织内部工作流");
  await click("取消");
  expect(find("保存布局")).toBeDefined();
  await click("组织内部工作流");
  await click("放弃并切换");
  await ready("visible ?view=internal&teamId=allowed");
  expect(find("选择 AI 组织")?.textContent).toContain("设计中心");
  expect(text()).not.toMatch(/隐藏|spaceId=|space=/);
  await click("跨组织工作流");
  await ready("联合交付验收");
});
it("also switches in standalone hosts without a surrounding router", async () => {
  await mount(active);
  await ready("联合交付验收");
  await click("组织内部工作流");
  await ready("visible ?view=internal&teamId=allowed");
});
it("filters by status and name and indicates pending approval", async () => {
  await mount({ ...active, flows: [first, ...peer.flows] });
  await ready("联合交付验收");
  await click("流程管理");
  await click("待确认");
  const manager = host.querySelector('[data-testid="flow-manager"]')!;
  expect(manager.querySelector('[aria-label="待我确认"]')).toBeTruthy();
  expect(manager.textContent).not.toContain(first.name);
  await input("搜索工作流", "交付");
  expect(manager.textContent).toContain("没有匹配");
});
it("keeps the desktop canvas interactive and closes the inspector on Escape or blank space", async () => {
  await mount(active);
  await ready("联合交付验收");
  await click("需求立项与拆分");
  expect(host.querySelector('[data-testid="floating-inspector"]')).toBeTruthy();
  expect(document.querySelector('[data-slot="sheet-overlay"]')).toBeNull();
  await click("联合交付验收");
  expect(document.querySelector<HTMLInputElement>('[aria-label="节点名称"]')?.value).toBe(
    "联合交付验收",
  );
  await key("Escape");
  expect(find("关闭")).toBeUndefined();
  await click("需求立项与拆分");
  await act(async () => host.querySelector<HTMLElement>(".react-flow__pane")!.click());
  expect(find("关闭")).toBeUndefined();
});
it("uses a full screen inspector at 390px", async () => {
  vi.stubGlobal("innerWidth", 390);
  await mount(active);
  await ready("联合交付验收");
  await click("需求立项与拆分");
  expect(document.querySelector<HTMLElement>('[data-testid="mobile-inspector"]')?.style.width).toBe(
    "100vw",
  );
});
it("undoes an applied edit and redoes it without taking native input shortcuts", async () => {
  await mount(active);
  await ready("联合交付验收");
  await click("需求立项与拆分");
  await input("节点名称", "变更标题");
  await click("应用修改");
  await key("z", { ctrlKey: true });
  expect(find("存草稿")).toBeUndefined();
  await key("y", { ctrlKey: true });
  expect(find("变更标题")).toBeDefined();
  await click("编辑工作流名称");
  expect(await key("z", { ctrlKey: true }, document.activeElement!)).toBe(false);
});
it("only offers the last edge pause after leaving the contract field", async () => {
  await mount(peer);
  await ready("技术方案评审");
  await click("连线 售前需求提报 → 技术方案评审");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("交接要求");
  await key("Delete", {}, document.activeElement!);
  expect(find("确认断开")).toBeUndefined();
  (document.activeElement as HTMLElement).blur();
  await key("Backspace");
  expect(text()).toContain("最后一条连线");
  expect(lastPost()).toBeUndefined();
});
