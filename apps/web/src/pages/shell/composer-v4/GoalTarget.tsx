import type { GoalDetail, GoalDirectory } from "@rakazo/contracts";
import { Input, OptionSelect } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { useQueryUserId } from "../../../lib/query/query";
import { authorizedList } from "../../../shell-v3/navigation-cache";
import { displayCode, displayText } from "../../torchling/connected/wave5/schedule-work-api";
import { goalDraftCommand, requestGoal, usableCriterion } from "../../torchling/goals/client";
import type { Catalog } from "../../torchling/permissions/client";

export function useGoalTarget(
  data: Catalog | undefined,
  bot: string,
  open: boolean,
  busy: boolean,
  sessionKey: string,
) {
  const space = data?.spaceId;
  const uid = useQueryUserId();
  const cache = useQueryClient();
  const [target, choose] = useState("");
  const receipt = useRef<{ key: string; id: string; revision: number; prompt?: string } | null>(
    null,
  );
  const [metric, setMetric] = useState("");
  const reset = useCallback(() => {
    choose("");
    setMetric("");
    receipt.current = null;
  }, []);
  const query = useQuery({
    queryKey: ["torchling", "goals", uid, space, "composer", bot, sessionKey],
    queryFn: ({ signal }) => requestGoal<GoalDirectory>(space ?? "", null, undefined, signal),
    enabled: !!(open && space && uid && data?.kind !== "shared"),
    ...authorizedList,
  });
  const active =
    !query.isError && query.data?.spaceId === space
      ? (query.data?.goals.filter((x) => x.status === "active") ?? [])
      : [];
  const picked = active.find((g) => g.id === target);
  const picker =
    open && data?.kind !== "shared" ? (
      <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl bg-muted px-3 py-1.5 text-body-sm">
        <span className="shrink-0 text-muted-foreground">跟进目标</span>
        <OptionSelect
          aria-label="跟进目标"
          value={target || "new"}
          disabled={busy || query.isError || !query.data}
          className="min-w-0 flex-1"
          onValueChange={(id) => {
            reset();
            choose(id === "new" ? "" : id);
          }}
          options={[
            {
              value: "new",
              label: query.isError ? "目录暂不可用" : query.isPending ? "正在读取…" : "新建目标",
            },
            ...(target && !picked
              ? [{ value: target, disabled: true, label: "目标已变更，请重选" }]
              : []),
            ...active.map((item) => ({
              value: item.id,
              label:
                displayCode((item as { goalNo?: string }).goalNo) +
                " " +
                displayText(item.title) +
                "（第 " +
                item.revision +
                " 版）",
            })),
          ]}
        />
        {!target && (
          <Input
            size="sm"
            className="min-w-44 flex-1"
            aria-label="达成条件"
            placeholder="达成条件，例如通过演练并提交报告"
            disabled={busy}
            value={metric}
            maxLength={1000}
            onChange={(e) => setMetric(e.target.value)}
          />
        )}
      </div>
    ) : null;
  async function save(text: string, current: () => boolean) {
    function guard() {
      if (!current()) throw Error("对话已切换，请重新选择目标。");
    }
    guard();
    if (!target && !usableCriterion(metric)) throw Error("请单独填写可核验的达成条件。");
    if (!space || !uid || !data) throw Error("请等待空间加载完成");
    if (data.kind === "shared")
      throw Error("公共目录无法持有长期目标，请在私人、AI 组织或项目空间发起。");
    if (!text.trim() || text.length > 4000) throw Error("请输入 4000 字以内的目标或进展");
    if (query.isError || !query.data || query.data.spaceId !== space)
      throw Error("目标目录尚未就绪，请刷新后重试");
    if (target && !picked) throw Error("目标已变更，请重新选择");
    const key = JSON.stringify([sessionKey, target, text, metric]);
    const op =
      receipt.current?.key === key
        ? receipt.current
        : {
            key,
            id: target || crypto.randomUUID().toLowerCase(),
            revision: picked?.revision ?? 0,
            prompt: undefined,
          };
    receipt.current = op;
    const directory = await requestGoal<GoalDirectory>(space, null);
    guard();
    if (directory.spaceId !== space) throw Error("当前空间已切换，请重试");
    const existing = directory.goals.find((x) => x.id === op.id);
    if (op.prompt && existing?.status === "active")
      return { prompt: op.prompt, notice: "目标已记录，重新发送对话", id: op.id };
    let prompt: string, notice: string;
    if (target) {
      if (existing?.status !== "active") throw Error("原目标已暂停、已完成或不可见，请重选");
      const detail = await requestGoal<GoalDetail>(space, target);
      guard();
      if (detail.id !== target || detail.status !== "active")
        throw Error("目标已变化，请重新选择。");
      const body = `进展记录　${text.trim()}`;
      if (body.length > 4000) throw Error("进展内容超出限制，请缩短后重试");
      if (detail.revision === op.revision) {
        await requestGoal(space, null, { action: "note", id: target, revision: op.revision, body });
      } else if (detail.revision !== op.revision + 1 || detail.notes[0]?.body !== body) {
        receipt.current = null;
        void query.refetch();
        throw Error("目标已更新，请核对后重新提交");
      }
      prompt =
        "推进已有目标「" +
        detail.title +
        "」\n衡量标准：" +
        detail.metric +
        "\n本轮进展：" +
        text +
        "\n请核对里程碑与剩余差距，建议下一步。不要新建目标或启动工作单。";
      notice = `已更新原目标进展　${detail.title}`;
    } else {
      const follow = directory.bots.find((b) => b.id === bot);
      if (!follow) throw Error("当前空间还没有可用的目标跟进 Bot。");
      let number = (existing as { goalNo?: string } | undefined)?.goalNo;
      if (!existing) {
        const created = await requestGoal<{ goalNo: string }>(
          space,
          null,
          goalDraftCommand(
            {
              title: Array.from(text.trim()).slice(0, 80).join(""),
              vision: text.trim(),
              metric: metric.trim(),
              cadence: "weekly",
              botId: follow.id,
            },
            op.id,
          ),
        );
        number = created.goalNo;
      } else if (
        existing.metric !== metric.trim() ||
        existing.vision !== text.trim() ||
        existing.status !== "active"
      )
        throw Error("目标已变更，请重新选择");
      prompt =
        "长期目标是" +
        text +
        "\n达成条件：" +
        metric +
        "\n请拆解里程碑、可衡量的验收指标和首次检查时间，等待我确认。";
      notice = [number, "已创建长期目标，每周跟进"].filter(Boolean).join(" · ");
    }
    guard();
    receipt.current = { ...op, prompt };
    void cache.invalidateQueries({ queryKey: ["torchling", "goals", uid, space] });
    return { prompt, notice, id: op.id };
  }
  return { picker, save, choose, target, reset };
}
