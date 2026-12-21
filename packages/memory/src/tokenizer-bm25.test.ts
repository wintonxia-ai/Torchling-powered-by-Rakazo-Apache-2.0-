import type { AdapterContext } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { MarkdownMemoryStore } from "./index.js";
import { rankMemoryPassages, tokenizeMemory } from "./tokenizer-bm25.js";

// One independently specified answer plus four neighboring facts per question.
// Rotate the answers through the corpus so a stable sort on equal scores cannot pass.
const cases = [
  [
    "电子发票冲红谁审批",
    "电子发票冲红须由财务主管审批",
    "冲红前核实合同编号",
    "负数冲红凭证按月装订",
    "冲红接口夜间关闭",
    "冲红记录保存三年",
  ],
  [
    "数据库回滚保留哪个快照",
    "数据库回滚保留上线前的快照",
    "灰度回滚切换网关",
    "回滚脚本归运维管理",
    "回滚账号定期轮换",
    "回滚演练安排周五",
  ],
  [
    "暗标文件字体怎么选",
    "暗标文件统一使用宋体字体",
    "暗标封面禁止署名",
    "暗标纸质版用白纸",
    "暗标评审由专人组织",
    "暗标盖章另附声明",
  ],
  [
    "微盘外链有效期",
    "微盘外链有效期七天",
    "微盘清理每月执行",
    "微盘目录禁止重名",
    "微盘扩容联系管理员",
    "微盘支持批量同步",
  ],
  [
    "差旅报销要哪些附件",
    "差旅报销附件包括行程单和车票",
    "差旅酒店限额按城市",
    "报销逾期补签",
    "出差提前订车",
    "补助每周发放",
  ],
  [
    "安全库存低于几件补货",
    "安全库存低于五十件触发补货",
    "库存盘点每周三",
    "补货到货后质检",
    "库存报表由仓管导出",
    "仓库安全培训每半年",
  ],
  [
    "VPN 远程接入找谁开通",
    "远程接入 VPN 由网络组开通",
    "vpn 证书每年更新",
    "远程会议提前进场",
    "域名接入走备案",
    "新员工开通邮箱",
  ],
  [
    "合同用印的授权人",
    "合同用印授权人为法务经理",
    "合同编号按年递增",
    "供应商需授权书",
    "用印台账月度抽查",
    "法务负责争议仲裁",
  ],
  [
    "生产线设备保养周期",
    "生产线设备保养周期三个月",
    "生产线安排双班",
    "消防设备月检",
    "设备停机维护先断电",
    "机房巡检周期一周",
  ],
  [
    "SLA 退款工单多久响应",
    "退款工单 SLA 响应时限两小时",
    "客户投诉需录音",
    "工单关闭后回访",
    "SLA 统计不含节假日",
    "退款原路退还",
  ],
  [
    "访客入园证件",
    "访客入园核验身份证件",
    "访客须预约会议室",
    "员工刷卡入园",
    "遗失证件及时报备",
    "园区大门六点开放",
  ],
  [
    "ERP 采购订单导出格式",
    "ERP 采购订单导出为 CSV 格式",
    "erp 账号入职申请",
    "订单明细支持查询",
    "采购需要三方比价",
    "导出报表禁止外传",
  ],
  [
    "离职交接笔记本给谁",
    "离职交接笔记本归还资产组",
    "离职需清退门禁",
    "笔记本报修联系前台",
    "交接单双方签名",
    "电脑领用登记序列号",
  ],
  [
    "冷链运输温度要求",
    "冷链运输温度控制在二到八度",
    "冷链车辆必须消毒",
    "长途运输两名司机",
    "仓库温度实时监控",
    "物流异常上报调度",
  ],
  [
    "Q3 预算冻结日期",
    "Q3 预算冻结日期定为九月二十日",
    "Q2 预算五月提交",
    "年度预算按部门拆分",
    "Q3 业绩持续增长",
    "节前冻结所有变更",
  ],
  [
    "质检抽样比例",
    "质检抽样比例是每批百分之三",
    "质检报告归档",
    "抽样由两人见证",
    "不合格品隔离",
    "供应商每季考评",
  ],
  [
    "印章丢失怎么挂失",
    "印章丢失当天登报挂失",
    "印章保管双人负责",
    "票据丢失先报警",
    "工牌挂失联系行政",
    "档案室双锁管理",
  ],
  [
    "季度奖金何时发放",
    "季度奖金在次月工资日发放",
    "年终奖金另行核算",
    "季度目标月初确认",
    "工资条加密发送",
    "津贴由人事复核",
  ],
  [
    "机房断电 UPS 续航",
    "机房断电时 UPS 续航四十分钟",
    "UPS 电池半年检测",
    "机房禁止饮食",
    "办公区断电查配电柜",
    "备用电源周末测试",
  ],
  [
    "招标保证金返还期限",
    "招标保证金返还期限为五个工作日",
    "招标公告对外发布",
    "履约保证金分期缴纳",
    "投标文件按时送达",
    "合同到期返还原件",
  ],
] as const;
const facts = cases.flatMap(([, answer, ...others]) => [answer, ...others]);
const corpus = Array.from({ length: facts.length }, (_, i) => ({
  path: "MEMORY.md",
  text: facts[(i * 37 + 13) % facts.length]!,
}));
const context: AdapterContext = {
  spaceId: "space",
  userId: "u",
  operationId: "read",
  traceId: "trace",
  signal: new AbortController().signal,
};
const findMany = vi.fn(async () => [
  { id: "doc", path: "MEMORY.md", content: corpus.map((item) => item.text).join("\n") },
]);
const store = new MarkdownMemoryStore({ memoryDocument: { findMany } } as never);
const search = (query: string) => store.search({ scope: "bot", botId: "bot", query }, context);

describe("enterprise memory retrieval", () => {
  it("ranks 20 Chinese enterprise questions over 100 entries", async () => {
    expect(new Set(facts).size).toBe(100);
    expect(cases).toHaveLength(20);
    for (const automatic of [false, true]) {
      let found = 0;
      let reciprocal = 0;
      for (const [q, answer] of cases) {
        const hits = automatic
          ? rankMemoryPassages(corpus, q, { autoRecall: true, limit: 5 })
          : await search(q);
        const rank = hits.findIndex((hit) => hit.snippet === answer) + 1;
        if (rank > 0 && rank <= 3) found++;
        if (rank > 0) reciprocal += 1 / rank;
      }
      const recall = found / cases.length;
      const mrr = reciprocal / cases.length;
      console.info({ automatic, recallAt3: recall, mrr });
      expect(recall).toBeGreaterThanOrEqual(0.75);
      expect(mrr).toBeGreaterThanOrEqual(0.9);
    }
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { spaceId: "space", botId: "bot", scope: "bot" } }),
    );
  });

  it.each(["冲红", "回滚", "暗标", "微盘"])(
    "recalls all five %s entries explicitly and automatically",
    async (term) => {
      const explicit = await search(term);
      const automatic = rankMemoryPassages(corpus, term, { autoRecall: true, limit: 5 });
      expect(explicit).toHaveLength(5);
      expect(automatic).toHaveLength(5);
      expect(automatic.map((hit) => hit.snippet)).toEqual(explicit.map((hit) => hit.snippet));
      for (const hit of explicit) expect(hit.snippet).toContain(term);
    },
  );

  it("admits exactly 15%, rejects 16% automatically, and keeps explicit hits", () => {
    const many = Array.from({ length: 100 }, (_, i) => ({
      text: i < 15 ? "冲红" : "报销",
      path: "index",
    }));
    const auto = { autoRecall: true };
    expect(rankMemoryPassages(many, "冲红", auto)).toHaveLength(15);
    many[15]!.text = "冲红";
    expect(rankMemoryPassages(many, "冲红", auto)).toHaveLength(0);
    expect(rankMemoryPassages(many, "冲红", { ...auto, maxShortTermDfRatio: 0.16 })).toHaveLength(
      16,
    );
    expect(rankMemoryPassages(many, "冲红")).toHaveLength(16);
  });

  it("normalizes mixed terms without crossing punctuation or removing digits", () => {
    expect(tokenizeMemory("请问，回滚单 VPN 2026，the X2")).toEqual([
      "回滚",
      "滚单",
      "vpn",
      "2026",
      "x2",
    ]);
    expect(tokenizeMemory("回，滚")).toEqual([]);
    expect(rankMemoryPassages(corpus, "请问 the 如何")).toEqual([]);
  });

  it("scores by term frequency and length and centers the snippet on the strongest match", async () => {
    const docs = [
      { id: "one", path: "ops.md", content: "ERP ERP\nERP nightly release" },
      { id: "two", path: "other.md", content: `${"🙂".repeat(250)}ERP 冲红细则` },
      { id: "empty", path: "billing.md", content: "" },
    ];
    const local = new MarkdownMemoryStore({
      memoryDocument: { findMany: async () => docs },
    } as never);
    const results = await local.search({ scope: "all", query: "erp" }, context);
    expect(results[0]?.snippet).toBe("ERP ERP");
    expect(results[0]!.score).toBeGreaterThan(results[1]!.score);
    for (const result of results) {
      expect(result.score).toBeGreaterThan(0);
      expect(result.score).toBeLessThan(1);
    }
    const [matched] = await local.search({ scope: "all", query: "冲红" }, context);
    expect(matched?.snippet).toContain("冲红细则");
    expect(Buffer.from(matched!.snippet).toString()).toBe(matched?.snippet);
    expect(await local.search({ scope: "all", query: "BILLING" }, context)).toMatchObject([
      { path: "billing.md" },
    ]);
    expect(await local.search({ scope: "all", query: "   " }, context)).toEqual([]);
  });
});
