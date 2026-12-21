import { z } from "zod";
import type { Section } from "./model.js";

const limit = z
  .string()
  .regex(/^[1-9]\d{0,2}$/)
  .transform(Number)
  .pipe(z.int().max(100))
  .default(50);
const base = { accountId: z.string().min(1), q: z.string().trim().max(120).default(""), limit };
const folder = z.enum(["inbox", "starred", "drafts", "sent", "deleted", "spam"]);
const mailParams = z.strictObject({ ...base, folder: folder.default("inbox") });
const date = z.iso.datetime({ offset: true }).transform((s) => Date.parse(s));
const calendarParams = z
  .strictObject({ ...base, from: date, to: date, calendarId: z.string().max(32).optional() })
  .refine((v) => v.from < v.to && v.to - v.from <= 93 * 86400000);
const flags = { preview: true, readOnly: true, canSend: false, external: false };
const mailActions = {
  compose: "新建邮件",
  delete: "彻底删除",
  block: "拒收",
  reply: "回复",
  replyAll: "回复全部",
  forward: "转发",
  forwardToChat: "转发到聊天",
};
const actionQuery = z.strictObject({
  accountId: base.accountId,
  action: z.enum(["compose", "delete", "block", "reply", "replyAll", "forward", "forwardToChat"]),
  messageId: z.string().min(1).optional(),
});
export function previewAccess(section: Section, accountId: string) {
  return {
    ...flags,
    accountId,
    actions: (section === "mail"
      ? Object.entries(mailActions)
      : [
          ["create", "新建日程"],
          ["edit", "编辑日程"],
        ]
    ).map(([id, label]) => ({
      id,
      label,
      previewAvailable: section === "mail",
      enabled: false,
      reason: "本机演示只供查阅，不会更改账号或向外发送内容。",
    })),
  };
}

const day = 86400000,
  hour = 3600000;
const calendars = [
  { id: "team", name: "团队协作" },
  { id: "project", name: "项目里程碑" },
  { id: "customer", name: "客户沟通" },
  { id: "focus", name: "个人专注" },
  { id: "learning", name: "培训与分享" },
];
const agenda: [number, number, number, number, string, string][] = [
  [0, 9, 0.5, 0, "早会 · 今日交付和阻塞", "梳理验收前缺失的附件，逐条确认跟进人。"],
  [0, 10, 1.5, 1, "零售看板里程碑评审", "复核刷新延迟和口径变更，记录验收结论。"],
  [0, 11, 1, 2, "北区客户试点回访", "汇总试点店长反馈，约定下一轮回访。"],
  [0, 14, 2, 3, "专注时间 · 修订项目计划", "预留两小时处理排期冲突。"],
  [0, 16.5, 1, 4, "团队分享 · 如何写出可验收的工作单", "准备一项脱敏案例和对应的检查表。"],
  [0, 23.5, 1, 1, "跨日交接窗口", "确认值班排期与回退预案。"],
  [-1, 15, 1, 0, "运营周报复盘", "核对地区指标差异。"],
  [1, 0, 24, 1, "培训资料提交截止日", "更新课程表、讲义与签到模板。"],
  [2, 10, 1, 2, "客户需求澄清", "核实新增角色和审批范围。"],
  [-3, 9, 1.5, 3, "专注时间 · 预算复核", "单列未报价的采购项。"],
  [3, 14, 1, 4, "新员工答疑", "汇总首周常见问题。"],
  [-6, 11, 1, 1, "数据质量抽检", "对照本月样本与采集口径。"],
  [6, 13, 2, 0, "跨部门排期会", "协调下周可用资源。"],
  [-10, 15, 1, 2, "渠道回访", "核对反馈清单。"],
  [10, 9, 1, 4, "知识库维护培训", "演示制度归档和版本管理。"],
  [-15, 10, 2, 1, "里程碑启动会", "核对交付范围和关键依赖。"],
  [15, 16, 1, 3, "月度总结", "梳理风险和下一阶段工作。"],
  [1, 1.25, 0.75, 0, "凌晨值班巡检", "核对交接后的运行记录。"],
];
function events(now: number) {
  const midnight = Math.floor((now + 8 * hour) / day) * day - 8 * hour;
  return agenda
    .map(([delta, start, length, index, title, description], i) => {
      const cal = calendars[index]!,
        at = midnight + delta * day + start * hour;
      return {
        id: "event-" + i,
        calendarId: cal.id,
        calendarName: cal.name,
        title,
        description,
        startsAt: new Date(at).toISOString(),
        endsAt: new Date(at + length * hour).toISOString(),
        allDay: length === 24,
      };
    })
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

type Letter = [z.infer<typeof folder>, string, string, string, string, string?];
const letters: Letter[] = [
  [
    "inbox",
    "项目办公室 · 林岚",
    "零售试点验收清单 v3",
    "昨晚已补齐三个区域的回归记录。请在周四评审前核对第 4 项，华南样本少了两天，建议暂缓签收。",
    "上次会议确认按门店和日期抽样，请标出缺口。",
    "试点验收清单.xlsx",
  ],
  [
    "inbox",
    "客户成功 · 程远",
    "北区试点回访与下周培训",
    "三家试点门店希望增加夜班交接演示。请确认下周二上午是否方便，培训席位先按十二人准备。",
    "首轮培训完成，仍有两项流程需要跟进。",
    "培训需求汇总.pdf",
  ],
  [
    "inbox",
    "财务共享 · 魏宁",
    "本月费用核对｜请补充出差凭证",
    "两张交通发票已有行程单，住宿凭证还缺一页。请核实后再提交报销审批。",
    "已收到费用明细，正在对照预算科目。",
  ],
  [
    "inbox",
    "采购中心 · 罗敏",
    "办公设备第二轮报价",
    "两家供应商的含税价已统一，差额主要来自现场服务。报价有效期至月底，请补充预计到货日。",
    "第一轮报价中含运费的项目已标注。",
    "报价对比表.xlsx",
  ],
  [
    "inbox",
    "产品组 · 沈悦",
    "工作台搜索体验评审",
    "访谈中用户更习惯搜索负责人姓名，请将姓名和摘要加入用例。周五我们一起复核无结果页面。",
    "本轮确定先优化工作单入口和列表。",
    "访谈摘要.txt",
  ],
  [
    "inbox",
    "人力发展 · 季青",
    "新同事首周培训安排",
    "请确认导师可用时段并选取一份可公开的工作单作为练习。无需提交客户原始材料。",
    "新人手册已完成修订。",
  ],
  [
    "inbox",
    "数据组 · 方川",
    "经营周报口径确认",
    "本周履约率按承诺日期统计，延期订单单独列示。请检查附表中的指标解释。",
    "已将取消订单从分母中移除。",
    "周报指标说明.pdf",
  ],
  [
    "inbox",
    "设计组 · 叶文",
    "品牌规范更新与交付说明",
    "本次更新覆盖深色背景、图标间距和导出尺寸。请在下一次设计验收中使用新版清单。",
    "设计稿已补充横版和窄屏两种状态。",
  ],
  [
    "drafts",
    "我",
    "周会纪要草稿",
    "下周聚焦试点验收和门店培训。待补充事项为培训负责人及场地。",
    "仅保存在本机示例中。",
  ],
  [
    "sent",
    "我",
    "已整理｜资料移交范围",
    "已按项目整理索引，待确认负责人的条目单独列出。",
    "请先整理材料标题，无需附带原文。",
  ],
  [
    "deleted",
    "会议室服务",
    "已取消的会议室预约",
    "原定周二的会议调整至周三，原会议室预约已取消。",
    "此前预约为周二上午。",
  ],
  ["spam", "活动通知", "往期展会宣传资料", "本条为分类演示，没有外部链接。", "活动已经结束。"],
];
function mailbox(now: number) {
  return letters.map(([folder, from, subject, body, previous, file], i) => {
    const at = Math.floor(now / hour) * hour - i * 3 * hour;
    return {
      id: "mail-" + i,
      folder,
      starred: i === 0 || i === 3,
      from,
      cc: from === "我" ? [] : ["项目协作组"],
      to: from === "我" ? "项目组" : "我",
      subject,
      unread: i < 3,
      receivedAt: new Date(at).toISOString(),
      preview: body.slice(0, 75),
      body: body + "\n\n此前沟通\n" + previous,
      messages: [
        { body: previous, receivedAt: new Date(at - day).toISOString() },
        { from, body, receivedAt: new Date(at).toISOString() },
      ],
      attachments: file ? [{ name: file, downloadable: false }] : [],
    };
  });
}

// Build a disposable view model only. Input cannot contain a recipient, free-form
// content or a delivery target, and this module has no connection or transport.
function mailPreview(query: Record<string, string>, now: number) {
  const parsed = actionQuery.safeParse(query);
  if (!parsed.success) return null;
  const { action, messageId, accountId } = parsed.data;
  const result = { ...flags, accountId, action, delivered: false, mutated: false };
  if (action === "compose")
    return messageId ? null : { ...result, draft: { to: [], subject: "", body: "" } };
  if (!messageId) return null;
  const mail = mailbox(now).find((m) => m.id === messageId);
  if (!mail) return undefined;
  const selected = { ...result, messageId };
  const peer = mail.from === "我" ? mail.to : mail.from;
  switch (action) {
    case "delete":
      return {
        ...selected,
        wouldRemove: { id: mail.id, subject: mail.subject, folder: mail.folder },
      };
    case "block":
      return { ...selected, wouldBlock: peer };
    case "forwardToChat":
      return {
        ...selected,
        card: { title: mail.subject, from: mail.from, excerpt: mail.preview },
        chatId: null,
      };
    case "forward":
      return {
        ...selected,
        draft: {
          to: [],
          subject: "转发：" + mail.subject,
          body: mail.from + "\n" + mail.body,
          attachments: mail.attachments,
        },
      };
    case "reply":
    case "replyAll":
      return {
        ...selected,
        draft: {
          to: action === "reply" ? [peer] : [...new Set([peer, ...mail.cc])],
          subject: "回复：" + mail.subject,
          body: "\n\n" + mail.from + " 写道\n" + mail.body,
        },
      };
  }
}

export function localContent(
  section: Section,
  query: Record<string, string>,
  id?: string,
  now = Date.now(),
) {
  const access = previewAccess(section, query.accountId ?? "");
  if (section === "mail" && id === "preview") return mailPreview(query, now);
  if (id) {
    if (!z.strictObject({ accountId: base.accountId }).safeParse(query).success) return null;
    const item = (section === "mail" ? mailbox(now) : events(now)).find((entry) => entry.id === id);
    return item ? { ...access, ...item } : undefined;
  }
  if (section === "mail") {
    const parsed = mailParams.safeParse(query);
    if (!parsed.success) return null;
    const { q, folder, limit } = parsed.data;
    const items = mailbox(now)
      .filter((m) => (folder === "starred" ? m.starred : m.folder === folder))
      .filter((m) =>
        [m.from, m.to, m.subject, m.body, ...m.attachments.map((a) => a.name)].some((v) =>
          v.toLowerCase().includes(q.toLowerCase()),
        ),
      )
      .slice(0, limit)
      .map(({ id, from, subject, receivedAt, preview, unread, starred }) => ({
        id,
        from,
        subject,
        receivedAt,
        preview,
        unread,
        starred,
      }));
    return { ...access, items };
  }
  const parsed = calendarParams.safeParse(query);
  if (!parsed.success) return null;
  const { from, to, calendarId, q, limit } = parsed.data;
  const items = events(now)
    .filter(
      (e) =>
        Date.parse(e.startsAt) < to &&
        Date.parse(e.endsAt) > from &&
        (!calendarId || calendarId === e.calendarId) &&
        [e.title, e.calendarName, e.description].some((v) =>
          v.toLowerCase().includes(q.toLowerCase()),
        ),
    )
    .slice(0, limit);
  return { ...access, calendars, items, timeZone: "Asia/Shanghai" };
}
