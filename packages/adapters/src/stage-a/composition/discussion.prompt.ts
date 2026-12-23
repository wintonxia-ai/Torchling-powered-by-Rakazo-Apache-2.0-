import { measurePosition } from "@rakazo/db";

// The group display name is the only bot profile field shared with this channel.
export function discussionPosition(name: string) {
  return measurePosition(
    [
      `群内的 ${name}`,
      ["只就本条消息简短讨论"],
      ["不执行任务，不访问文档，不引用其他会话"],
      ["正式立项请提示使用消息转任务"],
      [],
      "",
    ],
    8192,
  );
}
