import { Button, Input, SectionHeading } from "@rakazo/ui-web";
import { Check, LockKeyhole } from "lucide-react";
import { useState } from "react";
import type { Agent, Computer } from "./harness-schemas";
import { access, intensity, modes } from "./harness-schemas";
import type { Selection } from "./harness-target-resolver";
import {
  allows,
  available,
  completeTarget,
  resolveDraft,
  targetSummaryLabel,
} from "./harness-target-resolver";

export { available, resolveTarget } from "./harness-target-resolver";

export const controls =
  "harness-controls text-foreground wrap-anywhere [&_button]:min-h-9 [&_button]:whitespace-normal [&_input]:min-h-9 [&_input]:text-foreground [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-foreground";
const picked = "border-primary bg-primary/10 font-semibold text-foreground";
export const row =
  "flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-start text-body-sm enabled:hover:bg-muted disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground";
export function reason(n: Computer, a: Agent) {
  if (available(n, a)) return allows(n, a, "full_access") ? "完全访问可用" : "隔离就绪，可用";
  if (a.reason) return a.reason;
  if (a.status === "unavailable" && a.binaryVersion) return "已发现，尚未验证隔离";
  if (!n.online) return "已离线";
  if (!n.enabled) return "已停用";
  if (!n.capabilitiesFresh) return "能力信息已过期";
  if (n.platform !== "win32") return "当前平台暂不可派发";
  return (
    (
      { not_installed: "未安装", not_logged_in: "未登录", unauthenticated: "未登录" } as Record<
        string,
        string
      >
    )[a.status] ?? "暂无可用配置"
  );
}
export function AgentConfigPanel({
  node: n,
  target,
  change,
  compact = false,
}: {
  node: Computer;
  target?: Selection;
  change: (target: Selection) => void;
  compact?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [all, setAll] = useState(false);
  const agent = n.agents.find((a) => a.agentId === target?.agentId);
  const model = agent?.models.find((m) => m.modelId === target?.modelId);
  const complete = completeTarget(target);
  const list = agent?.models ?? [];
  const matches = list.filter((m) =>
    `${m.label} ${m.modelId}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const others = matches.filter((m) => m !== model);
  const shown = all || list.length <= 8 ? others : others.slice(0, 6);
  return (
    <div className="space-y-3">
      {!target && (
        <p role="status">
          {!n.online
            ? "目标电脑离线，以下为上次发现结果。"
            : !n.enabled
              ? "电脑已停用，开启后可配置。"
              : !n.capabilitiesFresh
                ? "能力信息已过期，请点击重新探测。"
                : n.agents.some((a) => available(n, a))
                  ? "原智能体不可用，请重新选择。"
                  : "在线，暂无可用智能体。请检查下方原因并重新探测。"}
        </p>
      )}
      <div className={compact ? "space-y-4" : "grid grid-cols-1 items-start gap-5 md:grid-cols-3"}>
        <div className="min-w-0 space-y-2">
          <SectionHeading className="font-medium">智能体</SectionHeading>
          {!n.agents.length && <p>尚无发现结果</p>}
          {n.agents.map((a) => (
            <button
              key={a.agentId}
              type="button"
              disabled={!available(n, a)}
              aria-pressed={a === agent}
              className={`${row} ${a === agent ? picked : ""}`}
              onClick={() => {
                const next = resolveDraft(n, {
                  deviceId: n.deviceId,
                  agentId: a.agentId,
                });
                if (next) change(next);
              }}
            >
              <span>
                <strong>{a.displayName}</strong> {a.binaryVersion}
                <span className="block text-caption">{reason(n, a)}</span>
              </span>
              {a === agent ? (
                <Check size={16} />
              ) : (
                !available(n, a) && <LockKeyhole size={14} className="shrink-0" />
              )}
            </button>
          ))}
        </div>
        <div className="min-w-0 space-y-2">
          <SectionHeading className="font-medium">执行模型</SectionHeading>
          {target && agent && model ? (
            <>
              <Input
                type="search"
                aria-label="搜索模型"
                placeholder="搜索模型"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setAll(false);
                }}
              />
              <button
                type="button"
                aria-pressed="true"
                className={`${row} ${picked}`}
                onClick={() => setSearch("")}
              >
                {model.label}
                <Check size={16} />
              </button>
              {!matches.length && (
                <div>
                  <p>未找到匹配模型</p>
                  <Button variant="outline" onClick={() => setSearch("")}>
                    清除搜索
                  </Button>
                </div>
              )}
              {shown.map((m) => (
                <button
                  type="button"
                  key={m.modelId}
                  disabled={!m.supportedReasoningEfforts.length}
                  aria-pressed="false"
                  className={row}
                  onClick={() => {
                    const next = resolveDraft(n, {
                      ...target,
                      modelId: m.modelId,
                      reasoningEffort: m.defaultReasoningEffort,
                    });
                    if (next) change(next);
                  }}
                >
                  {m.label}
                  {!m.supportedReasoningEfforts.length && "　缺少推理配置"}
                </button>
              ))}
              {others.length > shown.length && (
                <Button variant="outline" onClick={() => setAll(true)}>
                  展开其余 {others.length - shown.length} 个模型
                </Button>
              )}
              {all && others.length > 6 && (
                <Button variant="ghost" onClick={() => setAll(false)}>
                  收起模型
                </Button>
              )}
            </>
          ) : (
            <p>选择可用智能体后查看</p>
          )}
        </div>
        <div className="min-w-0 space-y-2">
          <SectionHeading className="font-medium">推理强度</SectionHeading>
          {agent && model && target ? (
            <>
              <div className="flex flex-wrap gap-1">
                {model.supportedReasoningEfforts.map((e) => (
                  <button
                    type="button"
                    key={e}
                    aria-pressed={e === target.reasoningEffort}
                    className={
                      "min-w-9 flex-1 rounded-lg border px-2 " +
                      (e === target.reasoningEffort ? picked : "")
                    }
                    onClick={() => change({ ...target, reasoningEffort: e })}
                  >
                    {intensity[e]}
                  </button>
                ))}
              </div>
              <SectionHeading className="pt-1 font-medium">执行权限</SectionHeading>
              {modes.map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={p === target.permissionMode}
                  disabled={!allows(n, agent, p)}
                  className={`${row} ${p === target.permissionMode ? picked : ""}`}
                  onClick={() => change({ ...target, permissionMode: p })}
                >
                  {access[p]}
                  {!allows(n, agent, p) ? (
                    p === "full_access" ? (
                      (agent.fullAccessReason ?? "未在本机开启完全访问")
                    ) : p !== "read_only" &&
                      !n.isolationVerified &&
                      !agent.supportedPermissionModes.includes("full_access") ? (
                      "　隔离未核验"
                    ) : (
                      "　未探测到支持"
                    )
                  ) : p === target.permissionMode ? (
                    <Check size={16} />
                  ) : null}
                </button>
              ))}
              <p className="text-caption">
                {!target.permissionMode
                  ? "请手动选择执行权限。"
                  : target.permissionMode === "full_access"
                    ? "直接在本机修改文件和执行命令。"
                    : target.permissionMode === "workspace_write_approved"
                      ? "仅在已授权的临时工作树中逐次确认文件变更。禁止执行命令。"
                      : target.permissionMode === "approve_writes"
                        ? "每次写入和执行命令均需批准。"
                        : "只读分析，禁止写入或运行命令。"}
              </p>
            </>
          ) : (
            <p>等待可用的模型和权限</p>
          )}
        </div>
      </div>
      {agent && complete && model && (
        <div className="space-y-1 border-s-2 border-primary ps-3 text-body-sm">
          <strong>待绑定　{targetSummaryLabel(n, complete, true)}</strong>
          <p>
            {agent.providerLabel}　{agent.dataScopeNote}。仅用于执行，不更改 Bot 的认知模型。
          </p>
        </div>
      )}
    </div>
  );
}
