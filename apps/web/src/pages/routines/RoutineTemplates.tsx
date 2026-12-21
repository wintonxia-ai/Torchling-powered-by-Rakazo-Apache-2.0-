import type { CronPreset } from "@rakazo/core";
import { defaultCronPreset } from "@rakazo/core";
import {
  ArrowUpRight,
  ClipboardCheck,
  FileClock,
  GitPullRequest,
  ReceiptText,
  ShieldCheck,
  TestTubeDiagonal,
} from "lucide-react";
import { flushSync } from "react-dom";
import type { RoutineDraftState } from "../../lib/routines/routine-draft";

type Template = {
  name: string;
  cron: Pick<CronPreset, "freq" | "time">;
  period: string;
  icon: typeof GitPullRequest;
  prompt: string;
};

export const routineTemplates: readonly Template[] = [
  {
    name: "每日代码变更与风险汇总",
    cron: { freq: "Every day", time: "9:00 AM" },
    period: "每天 09:00",
    icon: GitPullRequest,
    prompt:
      "汇总过去 24 小时已合并的变更，按模块列出目的和提交链接。标出接口兼容、数据迁移与回滚风险，附相关测试结果和建议复核人。没有变更时只报平安。",
  },
  {
    name: "安全漏洞与依赖例行巡检",
    cron: { freq: "Every week", time: "8:00 AM" },
    period: "每周一 08:00",
    icon: ShieldCheck,
    prompt:
      "只读整理本周已有的依赖安全公告与仓库告警。按严重程度列出受影响组件、当前版本、公告链接和官方修复版本。注明资料缺失项，生成升级与回归检查清单，不自动改动依赖。",
  },
  {
    name: "测试覆盖补齐与回归核查",
    cron: { freq: "Weekdays", time: "6:00 PM" },
    period: "工作日 18:00",
    icon: TestTubeDiagonal,
    prompt:
      "对照今天的代码变更与现有覆盖率报告，按业务影响列出未覆盖的分支，给出输入、预期结果和应补用例。区分新增回归与既有失败，附运行记录。没有测试证据时注明待验证。",
  },
  {
    name: "采购与淘宝月账单核对",
    cron: { freq: "Every month", time: "9:00 AM" },
    period: "每月 1 日 09:00",
    icon: ReceiptText,
    prompt:
      "提醒核对上月采购与淘宝账单。用已授权的订单、退款、发票和付款台账按订单号核对实付与入账金额，列出重复、缺票和跨月差异及待补凭证。隐去账号和地址，不发起付款或记账。",
  },
  {
    name: "合同到期与台账对账巡检",
    cron: { freq: "Every week", time: "9:00 AM" },
    period: "每周一 09:00",
    icon: FileClock,
    prompt:
      "核对合同登记簿与销售、财务台账，列出已逾期及未来 30 天到期的合同。按合同编号核查续签期限、应收与已收差额，标明负责人、下一步和资料来源。只生成内部提醒，不联系客户。",
  },
  {
    name: "团队周报与未闭环事项梳理",
    cron: { freq: "Every week", time: "9:00 AM" },
    period: "每周一 09:00",
    icon: ClipboardCheck,
    prompt:
      "整理上周团队周报，按目标归纳已交付成果并附任务链接。逐项追踪上期未闭环事项，列出当前阻塞、责任人、承诺日期和本周需要拍板的问题。缺少负责人或日期时标为待确认。",
  },
];

export function fillTemplate(draft: RoutineDraftState, template: Template): RoutineDraftState {
  return {
    ...draft,
    name: template.name,
    prompt: template.prompt,
    schedules: [{ ...defaultCronPreset(), ...template.cron }],
  };
}

// The host's zero-argument create callback swaps panels. Keep the selection only
// for this synchronous mount, even if opening the panel fails or is cancelled.
let opening: Template | undefined;
export function openTemplate(template: Template, onCreate: () => void) {
  opening = template;
  try {
    flushSync(onCreate);
  } finally {
    opening = undefined;
  }
}
export function takeOpeningTemplate() {
  const template = opening;
  opening = undefined;
  return template;
}

export function RoutineTemplates({ onPick }: { onPick: (template: Template) => void }) {
  return (
    <section aria-label="从模板新建" className="w-full min-w-0 text-start">
      <div className="mb-2 text-body-sm font-medium text-muted-foreground">从模板新建</div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-2">
        {routineTemplates.map((item) => (
          <button
            key={item.name}
            type="button"
            data-testid="routine-template"
            className="group flex w-full min-w-0 items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 text-start hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => onPick(item)}
          >
            <item.icon size={18} aria-hidden className="shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block text-body font-medium text-foreground wrap-anywhere">
                {item.name}
              </span>
              <span className="block text-label tabular-nums text-muted-foreground">
                {item.period}
              </span>
            </span>
            <ArrowUpRight
              aria-hidden
              size={15}
              className="shrink-0 text-muted-foreground group-hover:text-foreground"
            />
          </button>
        ))}
      </div>
    </section>
  );
}
