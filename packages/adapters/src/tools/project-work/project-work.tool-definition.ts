import { isDeepStrictEqual } from "node:util";
import type { AgentRunRequest, ConnectorTool } from "@rakazo/adapter-kit";
import { z } from "zod";
import { readOnlySpaceTools } from "../../storage/storage.tool-definition.js";
import { nativeInputs } from "../native-work/native-work.tool-definition.js";

export const projectInputs = {
  torchling_project_task_list: nativeInputs.torchling_task_list.omit({ spaceId: true }),
  torchling_project_task_create: nativeInputs.torchling_task_create
    .omit({ spaceId: true })
    .extend({ assigneeName: z.string().trim().min(1).max(160).optional() }),
};
const descriptions = {
  torchling_project_task_list: "查询当前项目中本人可见的任务，可按状态、关键词筛选。",
  torchling_project_task_create:
    "仅按用户明确要求创建一条当前项目任务。需要标题与截止时间（ISO 或当地 YYYY-MM-DDTHH:mm），负责人默认本人，指定姓名须在项目中唯一。读文档后请用户另发消息确认，收到成功回执后再报告任务号。",
};
export type ProjectName = keyof typeof projectInputs | "space_list" | "space_read";
export function isProjectTask(name: string): name is keyof typeof projectInputs {
  return Object.hasOwn(projectInputs, name);
}
export function isProjectTool(name: string): name is ProjectName {
  return name === "space_list" || name === "space_read" || isProjectTask(name);
}
export const projectTools: ConnectorTool[] = [
  ...readOnlySpaceTools.filter((t) => isProjectTool(t.name)),
  ...Object.entries(projectInputs).map(([name, input]) => ({
    name,
    description: descriptions[name as keyof typeof descriptions],
    readOnly: name.endsWith("_list"),
    inputSchema: z.toJSONSchema(input, { io: "input" }),
  })),
];
export function isProjectDefinition(t: {
  name: string;
  inputSchema: Record<string, unknown>;
  route?: unknown;
  description?: string;
  readOnly?: boolean;
}) {
  return (
    !t.route &&
    projectTools.some(
      (d) =>
        d.name === t.name &&
        d.description === t.description &&
        (t.readOnly === undefined || t.readOnly === d.readOnly) &&
        isDeepStrictEqual(d.inputSchema, t.inputSchema),
    )
  );
}

type Execute = NonNullable<AgentRunRequest["executeTool"]>;
// A single turn may contain multiple model steps and concurrent tool calls.
export function projectTurnGuard() {
  let taintedByStorageRead = false;
  let attempted = false;
  return (name: string) => {
    if (!isProjectTool(name)) return { error: "此项目未授权该工具。", status: 403 };
    if (name === "space_read") taintedByStorageRead = true;
    if (name === "torchling_project_task_create") {
      if (taintedByStorageRead)
        return {
          error: "本轮已读取项目文档，请在新一条消息中直接确认任务标题、负责人与截止时间后再创建。",
          status: 403,
        };
      if (attempted)
        return { error: "每轮最多创建一条项目任务，请先核对任务列表，再发送新消息。", status: 409 };
      attempted = true;
    }
  };
}
export function projectTurn(
  execute: (
    name: ProjectName,
    args: Record<string, unknown>,
    toolCallId: string,
  ) => Promise<unknown>,
): Execute {
  const check = projectTurnGuard();
  return async (name, ...rest) => {
    const refused = check(name);
    if (refused) return refused;
    if (!isProjectTool(name) || rest[2]) return { error: "此项目未授权外部工具。", status: 403 };
    return execute(name, rest[0], rest[1]);
  };
}
