export type Settings = {
  canView: boolean;
  canExport: boolean;
  captureUntil: string | null;
  captureId: string | null;
  captureRounds: number | null;
  captureThread: string | null;
};
export type Row = {
  name: string;
  run: string;
  parent_run: string | null;
  conversation: string | null;
  message_ref: string | null;
  task: string;
  attempt: string;
  phase: string;
  model: string;
  provider: string;
  status: number | null;
  at: string;
  bytes: number | null;
  digest: string | null;
  payload_state: string;
  provenance: {
    kind: string;
    id: string;
    fields: string[];
    locations?: { pointer: string; start: number; end: number }[];
    bytes: number;
    digest: string;
  }[];
  fields: { field: string; bytes: number; digest: string }[];
  wire_info: {
    previousAttempt?: string;
    endpoint?: string;
    finishReason?: string;
    usage?: { input: number; output: number; cacheRead: number; cacheWrite: number };
    toolNames?: string[];
  };
};
export const phases: Record<string, string> = {
  dispatch: "开始发送",
  response: "收到响应头",
  transport_error: "连接失败，接收状态未知",
  sdk_result: "模型调用结束",
  unsupported: "当前协议未采集请求正文",
};
export const states: Record<string, string> = {
  legacy: "历史记录仅保留指纹",
  no_body: "传输层未取得字符串正文",
  invalid_json: "正文未能解析为 JSON",
  oversize: "正文超过采集上限",
  capture_off: "发送时未开启正文采集",
  key_unavailable: "空间加密密钥不可用",
  expired: "正文已过期",
};
export type Action = "view" | "start" | "stop" | "detail" | "copy" | "export" | "search";
export type Delegation = {
  id: string;
  plan_version: number | null;
  decision: string | null;
  decision_reason: string | null;
  role_name: string | null;
  origin_task: string | null;
  kind: string;
  requester: string;
  initiator: string;
  executor: string;
  created_at: string;
  parent_run: string;
  thread: string;
  source_message: string | null;
  child_run: string | null;
  child_state: string | null;
  return_run: string | null;
  result_message: string | null;
  returned_at: string | null;
  external_task: string | null;
  gateway_state: string | null;
  terminal_status: string | null;
  summary_state: string | null;
};
export const taskStates: Record<string, string> = {
  pending: "等待接单",
  queued: "已排队",
  running: "执行中",
  completed: "已完成",
  waiting_input: "等待补充",
  failed: "失败",
  cancelled: "已取消",
  submitted: "网关已受理",
  returned: "网关已回调",
  rejected: "已拒绝",
  done: "转交中",
};
export type Turn = { message: string; seq: number; at: string };
export type Trace = { kind: string; at: string; data: Record<string, unknown> };
export type Data = Partial<Settings> & {
  preview?: string;
  turns?: Turn[];
  timeline?: Trace[];
  message?: string;
  delegations?: Delegation[];
  rows?: Row[];
  payload?: Record<string, unknown>;
  error?: string;
};
const routeNames: Record<string, string> = {
  DIRECT: "由当前 Bot 回答",
  ROLE_SWITCH: "使用匹配岗位处理",
  COLLABORATION: "向其他 Bot 咨询",
  HANDOFF: "交给其他执行者",
  WORKFLOW: "编排工作流",
  CLARIFY: "需要补充信息",
};
export function eventText(e: Trace, bot: string, preview: string | undefined, canView: boolean) {
  const d = e.data;
  switch (e.kind) {
    case "收到用户消息":
      return preview
        ? `你对「${bot}」说：“${preview}”`
        : `「${bot}」收到你的消息。${canView ? "" : "当前权限仅可查看事件。"}`;
    case "运行排队":
      return `「${bot}」的这轮请求已进入队列，等待执行。`;
    case "开始执行":
      return `系统开始处理「${bot}」的这轮请求。`;
    case "运行结束":
      return `这轮运行已结束，状态为${taskStates[String(d.status)] ?? "未知"}。`;
    case "路由判断":
      return [
        d.intent && `识别到的意图：${d.intent}`,
        d.fallback ? "路由模型未返回有效计划，已使用备用规则。" : routeNames[String(d.mode)],
        d.recipient && `目标：${d.recipient}`,
        d.state === "blocked" && "执行被拦截",
      ]
        .filter(Boolean)
        .join("，");
    case "开始发送":
    case "收到响应头":
    case "连接失败，接收状态未知":
    case "模型调用结束":
    case "当前协议未采集请求正文": {
      const task = String(d.run).endsWith("/tier-retry")
        ? "重新判断意图"
        : String(d.run).endsWith("/tier")
          ? "判断用户意图"
          : "处理本轮请求";
      const who = `「${d.bot || bot}」调用 ${d.model || "模型"} ${task}`;
      if (e.kind === "开始发送") return `${who}。已开始发送请求。`;
      if (e.kind === "收到响应头") {
        const status = typeof d.http === "number" ? `（HTTP ${d.http}）` : "";
        return `${who}。已收到服务响应${status}。`;
      }
      return `${who}。${e.kind}。`;
    }
    case "发起委派":
    case "派工被拒绝": {
      const role = d.role ? `，执行岗位为${d.role}` : "";
      const refusal = e.kind === "派工被拒绝" ? "本次派工未获准。" : "";
      return `「${d.from}」向「${d.to}」派工${role}。${refusal}`;
    }
    case "结果回到主 Bot":
      return `执行结果已送回「${d.to}」的原会话。`;
    case "生成工作流草稿":
      return `已生成第 ${d.revision} 版工作流草稿。`;
    case "关联版本的工作流事件":
      return "这版工作流记录了一次节点事件，展开技术详情可核对关联记录。";
    default:
      return e.kind;
  }
}

export { receiveDebugFrame } from "../../stage-a/schedule/debug-session";
