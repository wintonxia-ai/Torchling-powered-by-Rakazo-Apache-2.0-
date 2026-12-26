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
    "仅按用户明确要求创建一条当前项目任务。需要标题与截止时间（ISO 或当地 YYYY-MM-DDTHH:mm），负责人默认本人，指定姓名须在项目中唯一。读文档后请用户另发消息确认。只有本轮调用此工具返回 ok=true 和有效 workId 才能确认创建。快捷任务没有任务号，禁止编造编号或把历史、列表、文档当回执。未调用、失败或超时均不得宣称成功或自动重试。",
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

const created = z.object({
  ok: z.literal(true),
  workId: z.uuidv4(),
  error: z.never().optional(),
  status: z.never().optional(),
});

// Match direct assertions and labelled receipts within a single clause.
function claimsTask(text: string, attempted: boolean) {
  const reply = text
    .normalize("NFKC")
    .replace(/[\p{Cf}\t *_~`]/gu, "")
    .trim();
  // A bare acknowledgement only refers to a write if one was actually attempted.
  if (attempted && /^(?:已(?:经|成功)?(?:创建|新建|建单)|已?(?:完成|办妥))[。.!]?$/u.test(reply))
    return true;
  return reply.split(/[\r\n。!,;]+/u).some((part) => {
    if (!part || part.includes("?")) return false;
    const claim = part.replace(/^(?:[-•✅]|#{1,6})?(?:本轮)?(?:我们?|系统)?/u, "");
    return (
      /^已(?:经|成功|[为帮][你您]|按要求){0,3}(?:创建|新建|生成|落库|添加|建立|录入)了?(?:一[条个项张])?(?:新的?)?(?:项目)?(?:任务|工单|待办)(?=$|[:#「“《【(\d]|成功)/u.test(
        claim,
      ) ||
      /^(?:该|新)?(?:项目)?(?:任务|工单|待办)(?:已(?:经|成功){0,2}(?:创建|新建|生成|落库|建立|录入)|(?:创建|新建|生成|落库)成功)(?=$|[:#(]|完成|成功)/u.test(
        claim,
      ) ||
      /^(?:已生成|已分配)?(?:(?:项目)?任务(?:[编单]?号|ID|#)|工单号|待办号|单号|workId|task(?:no|id|#))[:为=]?#?(?:[a-z]+-?)?\d[\da-z-]*\.?$/i.test(
        claim,
      ) ||
      /^(?:task(?:hasbeen)?created|(?:i(?:have)?)?created(?:a)?(?:project)?task)(?:$|[:#])/i.test(
        claim,
      )
    );
  });
}

// Only the trusted create executor can supply evidence. Neither a model tool
// event nor text from the history, task list or an untrusted file is evidence.
export function projectTaskReply(spaceId: string) {
  const documentLines = new Set<string>();
  let attempted = false;
  let workId: string | undefined;
  let refusal: string | undefined;
  return {
    instructions:
      "创建项目任务必须实际调用 torchling_project_task_create。未调用、失败或超时请如实说明，不得声称创建成功、编造任务号或自动重试。成功回执由系统展示。",
    attempt(reason?: string) {
      if (!attempted) refusal = reason;
      attempted = true;
    },
    record(result: unknown) {
      workId = created.safeParse(result).data?.workId;
    },
    read(result: unknown) {
      if (
        result &&
        typeof result === "object" &&
        "excerpt" in result &&
        typeof result.excerpt === "string"
      )
        for (const line of result.excerpt.split(/\r?\n/)) documentLines.add(line.trim());
    },
    finish(_prompt: string, text: string) {
      if (workId) {
        const query = new URLSearchParams({ spaceId, quick: workId });
        return `项目任务已创建。[查看任务](/w/tasks?${query})`;
      }
      // Exclude verbatim file lines from detection only. A separate claim in
      // the same answer must still be checked after a read.
      const authored = documentLines.size
        ? text
            .split(/\r?\n/)
            .filter((line) => !documentLines.has(line.trim()))
            .join("\n")
        : text;
      if (!claimsTask(authored, attempted)) return text;
      if (attempted) return refusal ?? "未收到有效的项目任务创建回执，请先在任务中心核对。";
      return "本轮未创建项目任务。请确认任务标题、负责人和截止时间。";
    },
  };
}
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
  receipt?: ReturnType<typeof projectTaskReply>,
): Execute {
  const check = projectTurnGuard();
  return async (name, ...rest) => {
    const refused = check(name);
    if (name === "torchling_project_task_create") receipt?.attempt(refused?.error);
    if (refused) return refused;
    if (!isProjectTool(name) || rest[2]) return { error: "此项目未授权外部工具。", status: 403 };
    const result = await execute(name, rest[0], rest[1]);
    if (name === "space_read") receipt?.read(result);
    if (name === "torchling_project_task_create") receipt?.record(result);
    return result;
  };
}
