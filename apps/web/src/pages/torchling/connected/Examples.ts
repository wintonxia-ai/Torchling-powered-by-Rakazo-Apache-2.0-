import type { CalendarEvent, MailDetail, MailSummary } from "./content";
import type { MailFolder } from "./model";

// J5's separate UI tutorial. These labels don't represent a connection, a business
// record or the gated server fixtures. Never merge the examples with account content.
export function calendarExamples(today = new Date()) {
  const calendars = [
    { id: "lesson-team", name: "示例协作日历" },
    { id: "lesson-focus", name: "示例个人日历" },
  ];
  const at = (hour: number, minute = 0) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate(), hour, minute).toISOString();
  const items: CalendarEvent[] = [
    {
      id: "overlap-a",
      calendarId: calendars[0]!.id,
      calendarName: calendars[0]!.name,
      title: "示例小组讨论",
      startsAt: at(10),
      endsAt: at(11),
      description: "和个人阅读时间重叠。切换日历勾选，分别查看两项安排。",
    },
    {
      id: "overlap-b",
      calendarId: calendars[1]!.id,
      calendarName: calendars[1]!.name,
      title: "示例阅读时间",
      startsAt: at(10, 30),
      endsAt: at(11, 30),
      description: "在日视图查看与小组讨论重叠的半小时。",
    },
    {
      id: "overnight",
      calendarId: calendars[0]!.id,
      calendarName: calendars[0]!.name,
      title: "示例跨日交流会",
      startsAt: at(23, 30),
      endsAt: at(24, 30),
      description: "这项安排跨过午夜，今天和明天都能找到。",
    },
  ];
  return { items, calendars };
}

export function mailExamples(today = new Date()) {
  const examples = [
    ["inbox", "读书会邀请", "请查看示例附件名称。本地演示不提供下载。"],
    ["inbox", "阅读清单", "切换文件夹或搜索标题，看看列表如何变化。"],
    ["drafts", "邀请草稿", "这封示例草稿只供阅读。"],
    ["sent", "活动回顾", "这是一封已发送文件夹的演示邮件。"],
    ["deleted", "旧版书单", "这封示例邮件只在已删除文件夹里显示。"],
    ["spam", "演示通知", "此处展示垃圾邮件分类，不含外部链接。"],
  ] as const;
  const rows: (MailSummary & MailDetail & { folder: MailFolder })[] = examples.map(
    ([folder, title, preview], i) => ({
      id: `example-${i}`,
      folder,
      from: "示例读书小组",
      to: "示例读者",
      subject: `示例　${title}`,
      receivedAt: new Date(today.getTime() - i * 3600000).toISOString(),
      preview,
      unread: i === 0,
      body: i === 0 ? `${preview}\n\n此前沟通\n上次交流选定了两本书，书目见示例附件。` : preview,
      attachments: i === 0 ? [{ name: "示例书目.pdf" }] : [],
    }),
  );
  return rows;
}
