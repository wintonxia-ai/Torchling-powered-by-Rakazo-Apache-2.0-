// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { RoleTemplateCatalog } from "./RoleTemplateCatalog";

vi.mock("../../lib/query/query", () => ({
  useQueryUserId: () => "owner",
}));
vi.mock("../../shell-v3/workspace-context", () => ({
  useWorkspaceHome: () => "space-home",
}));

const fetchMock = vi.fn<typeof fetch>();
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock.mockReset());
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});

it("renders dynamic catalogV2 role templates including J17-J20", async () => {
  fetchMock.mockResolvedValue(
    Response.json({
      edition: "TL-PUBLIC-2",
      digest: "a".repeat(64),
      writes: true,
      reviewGates: true,
      editable: false,
      items: [],
      platform: [
        {
          kind: "platform",
          id: "J01",
          revision: 2,
          family: "role-templates",
          design: { name: "项目交付经理", body: "", notes: "", base: "ROLE-002", members: [] },
          payload: {
            id: "J01",
            name: "项目交付经理",
            base: "ROLE-002",
            positioning: "守住范围、期限与交接责任。",
            responsibilities: ["制定里程碑并维护依赖表。"],
            boundaries: ["不替业务方删验收条件。"],
            acceptanceCriteria: ["交付范围基线与签收包。"],
            recommendedSkillIds: ["SK-001", "SK-002"],
            supplement: "按版本跟踪交付。",
          },
        },
        {
          kind: "platform",
          id: "J17",
          revision: 2,
          family: "role-templates",
          design: { name: "首席决策参谋官", body: "", notes: "", base: "ROLE-003", members: [] },
          payload: {
            id: "J17",
            name: "首席决策参谋官",
            base: "ROLE-003",
            positioning: "提炼权衡矩阵与三十秒大白话拍板清单。",
            responsibilities: ["组织多视角论证与交叉质询。"],
            boundaries: ["不替负责人拍板签字。"],
            acceptanceCriteria: ["交付一页大白话决策简报。"],
            recommendedSkillIds: ["SK-003", "SK-004"],
            supplement: "配合多视角论证与大白话汇报使用。",
          },
        },
        {
          kind: "platform",
          id: "J18",
          revision: 2,
          family: "role-templates",
          design: {
            name: "红队挑刺与反向审查官",
            body: "",
            notes: "",
            base: "ROLE-007",
            members: [],
          },
          payload: {
            id: "J18",
            name: "红队挑刺与反向审查官",
            base: "ROLE-007",
            positioning: "独立盲审挑刺暴露隐蔽漏洞。",
            responsibilities: ["排查逻辑冲突与安全边界漏洞。"],
            boundaries: ["不参与被审成果正向起草。"],
            acceptanceCriteria: ["输出分级问题卡与复验结论。"],
            recommendedSkillIds: ["SK-003", "SK-304"],
            supplement: "高危缺陷一票暂缓放行。",
          },
        },
        {
          kind: "platform",
          id: "J19",
          revision: 2,
          family: "role-templates",
          design: {
            name: "售前方案与报价风控官",
            body: "",
            notes: "",
            base: "ROLE-002",
            members: [],
          },
          payload: {
            id: "J19",
            name: "售前方案与报价风控官",
            base: "ROLE-002",
            positioning: "守住商机范围、算术准确与签约底线。",
            responsibilities: ["复算报价明细与分期付款比例总和。"],
            boundaries: ["不得未经授权承诺折扣。"],
            acceptanceCriteria: ["首行明示建议可签或退回修改。"],
            recommendedSkillIds: ["SK-001", "SK-002"],
            supplement: "未获批准严禁外发报价。",
          },
        },
        {
          kind: "platform",
          id: "J20",
          revision: 2,
          family: "role-templates",
          design: {
            name: "品牌主笔与用户文档官",
            body: "",
            notes: "",
            base: "ROLE-008",
            members: [],
          },
          payload: {
            id: "J20",
            name: "品牌主笔与用户文档官",
            base: "ROLE-008",
            positioning: "以克制准确的中文撰写品牌稿与用户操作指南。",
            responsibilities: ["删套话并保留限定条件与出处。"],
            boundaries: ["严禁编造案例或夸大承诺。"],
            acceptanceCriteria: ["交付可直接审签的成稿与指南。"],
            recommendedSkillIds: ["SK-003", "SK-004"],
            supplement: "复杂概念翻译为可核对步骤。",
          },
        },
      ],
    }),
  );

  await act(async () => root.render(<RoleTemplateCatalog expanded />));
  await vi.waitFor(() => expect(host.textContent).toContain("首席决策参谋官"));
  expect(host.textContent).toContain("J17");
  expect(host.textContent).toContain("红队挑刺与反向审查官");
  expect(host.textContent).toContain("J18");
  expect(host.textContent).toContain("售前方案与报价风控官");
  expect(host.textContent).toContain("J19");
  expect(host.textContent).toContain("品牌主笔与用户文档官");
  expect(host.textContent).toContain("J20");
});

it("falls back gracefully to bundled roles when catalogV2 fails", async () => {
  fetchMock.mockRejectedValue(new Error("network error"));
  await act(async () => root.render(<RoleTemplateCatalog expanded />));
  await vi.waitFor(() => expect(host.textContent).toContain("项目交付经理"));
  expect(host.textContent).toContain("J01");
  expect(host.textContent).toContain("J10");
});
