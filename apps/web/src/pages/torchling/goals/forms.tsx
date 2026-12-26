import type { GoalDraft } from "@rakazo/contracts";
import { goalCadences } from "@rakazo/contracts";
import {
  Button,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  Textarea,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import { useQueryUserId } from "../../../lib/query/query";
import { authorizedList, keepScopedData } from "../../../shell-v3/navigation-cache";
import { useBotOptions } from "../../../shell-v3/workspace-context";
import { getOptions, listWork } from "../tasks/api";
import type { GoalPage, GoalRow, GoalWrite } from "./client";
import { checkGoalDraft, goalDraftCommand, usableCriterion } from "./client";

export const cadenceLabels = {
  daily: "每天一轮",
  weekly: "每周一轮",
  monthly: "每月一轮",
  quarterly: "每季度一轮",
  "on-demand": "按需推进",
};
export const labels = { active: "进行中", paused: "已暂停", achieved: "已达成" };
export type ActionProps = {
  page: GoalPage;
  pending: boolean;
  run: (value: GoalWrite) => void;
  close: () => void;
};
export type DetailProps = ActionProps & { goal: GoalRow };
export function GoalForm({ page, pending, run, close, goal }: ActionProps & { goal?: GoalRow }) {
  const botOptions = useBotOptions(page.bots, page.spaceId);
  const [revision] = useState(goal?.revision);
  const [draft, set] = useState<GoalDraft>({
    title: goal?.title ?? "",
    vision: goal?.vision ?? "",
    metric: goal?.metric ?? "",
    cadence: goal?.cadence ?? "weekly",
    botId: goal?.botId ?? "",
  });
  const [id] = useState(() => crypto.randomUUID());
  const changed = revision !== goal?.revision;
  const valid = !changed && checkGoalDraft(draft) && page.bots.some((b) => b.id === draft.botId);
  return (
    <form
      aria-label="目标信息"
      className="torch-card-elevated max-w-2xl rounded-2xl p-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (!pending && valid) run(goalDraftCommand(draft, id, goal));
      }}
    >
      <FieldGroup>
        {changed && <Notice tone="error">此目标已更新，请返回详情重新编辑。</Notice>}
        <Field>
          <FieldLabel htmlFor="goal-title">目标标题</FieldLabel>
          <Input
            id="goal-title"
            required
            maxLength={200}
            value={draft.title}
            placeholder="每周风险清单闭环"
            onChange={(e) => set({ ...draft, title: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="goal-vision">愿景</FieldLabel>
          <Textarea
            id="goal-vision"
            required
            maxLength={4000}
            value={draft.vision}
            placeholder="希望达成什么结果？"
            onChange={(e) => set({ ...draft, vision: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="goal-metric">达成条件</FieldLabel>
          <Input
            id="goal-metric"
            readOnly={!!goal}
            aria-describedby={goal ? "goal-metric-hint" : undefined}
            required
            maxLength={1000}
            value={draft.metric}
            placeholder="每周关闭 90% 以上的高风险项"
            onChange={(e) => set({ ...draft, metric: e.target.value })}
          />
          {goal && (
            <span id="goal-metric-hint" className="text-label text-muted-foreground">
              此处仅可查看。请在目标详情的「达成条件」中选择「补充条件」进行变更。
            </span>
          )}
          {!goal && draft.metric && !usableCriterion(draft.metric) && (
            <span className="text-label text-muted-foreground">请写明要核对的结果和依据。</span>
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="goal-bot">跟进 Bot</FieldLabel>
            <OptionSelect
              id="goal-bot"
              aria-label="跟进 Bot"
              value={draft.botId || null}
              options={botOptions}
              onValueChange={(botId) => set({ ...draft, botId })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="goal-cadence">跟进周期</FieldLabel>
            <OptionSelect
              id="goal-cadence"
              aria-label="跟进周期"
              value={draft.cadence}
              options={goalCadences.map((value) => ({ value, label: cadenceLabels[value] }))}
              onValueChange={(cadence) => set({ ...draft, cadence })}
            />
          </Field>
        </div>
        {!page.bots.length && <Notice tone="error">当前空间没有可用的跟进 Bot。</Notice>}
        <div className="flex gap-2">
          <Button type="submit" disabled={!valid || pending}>
            {goal ? "提交意图审查并保存" : "提交意图审查并创建"}
          </Button>
          <Button type="button" variant="ghost" disabled={pending} onClick={close}>
            取消
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}
export function Attach({ page, goal, pending, run, close }: DetailProps) {
  const uid = useQueryUserId();
  const [q, search] = useState("");
  const [offset, move] = useState(0);
  const [picked, choose] = useState<string | null>(null);
  const work = useQuery({
    queryKey: ["torchling", "goals", uid, page.spaceId, "attach", q, offset],
    ...authorizedList,
    placeholderData: keepScopedData(uid, page.spaceId),
    queryFn: ({ signal }) =>
      listWork({ q: q || undefined, offset, limit: 20 }, { signal, spaceId: page.spaceId }),
  });
  const linked = new Set(goal.rounds.map((r) => r.id));
  const choices =
    work.data?.space.id === page.spaceId ? work.data.items.filter((w) => !linked.has(w.id)) : [];
  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor="goal-search">搜索当前空间的工作单</FieldLabel>
        {work.data?.space.id === page.spaceId && (
          <p role="status">
            本页 {work.data.items.length} 项，未关联此目标 {choices.length} 项
          </p>
        )}
        <Input
          id="goal-search"
          value={q}
          maxLength={160}
          onChange={(e) => {
            search(e.target.value);
            move(0);
            choose(null);
          }}
        />
      </Field>
      {work.isError ? (
        <Notice tone="error">无法读取工作单</Notice>
      ) : work.isPending ? (
        <p role="status">正在查找工作单…</p>
      ) : choices.length ? (
        <Field>
          <FieldLabel htmlFor="goal-work">已有工作单</FieldLabel>
          <OptionSelect
            aria-label="已有工作单"
            id="goal-work"
            value={picked}
            placeholder="选择工作单"
            options={choices.map((w) => ({
              label: `${w.title}（${w.leadBot.name}）`,
              value: w.id,
            }))}
            onValueChange={choose}
          />
        </Field>
      ) : (
        <p role="status">本页没有可挂接的工作单。</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={pending || !choices.some((w) => w.id === picked)}
          onClick={() => {
            if (picked)
              run({ action: "attach", id: goal.id, revision: goal.revision, workId: picked });
          }}
        >
          确认挂接
        </Button>
        <Button variant="ghost" onClick={close} disabled={pending}>
          取消
        </Button>
        {offset > 0 && (
          <Button
            variant="outline"
            onClick={() => {
              move(offset - 20);
              choose(null);
            }}
          >
            上一页
          </Button>
        )}
        {work.data?.hasMore && (
          <Button
            variant="outline"
            onClick={() => {
              move(offset + 20);
              choose(null);
            }}
          >
            下一页
          </Button>
        )}
      </div>
    </FieldGroup>
  );
}
export function Split({ page, goal, pending, run, close }: DetailProps) {
  const [title, setTitle] = useState("");
  const [deliverable, setDeliverable] = useState("");
  const [criteria, setCriteria] = useState("");
  const [reviewerId, setReviewer] = useState("");
  const [confirmId] = useState(() => crypto.randomUUID());
  const options = useQuery({
    queryKey: ["torchling", "goals", useQueryUserId(), page.spaceId, "reviewers"],
    queryFn: ({ signal }) => getOptions(undefined, { spaceId: page.spaceId, signal }),
    ...authorizedList,
  });
  const people =
    options.isSuccess && options.data.space.id === page.spaceId ? options.data.reviewers : [];
  const bot = page.bots.find((b) => b.id === goal.botId);
  const reassign = page.defaultBotId !== goal.botId;
  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor="round-title">本轮工作单标题</FieldLabel>
        <Input
          id="round-title"
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="round-result">交付物</FieldLabel>
        <Textarea
          id="round-result"
          value={deliverable}
          maxLength={4000}
          onChange={(e) => setDeliverable(e.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="goal-reviewer">验收同事</FieldLabel>
        <OptionSelect
          id="goal-reviewer"
          aria-label="验收同事"
          placeholder="选择验收同事"
          value={reviewerId || null}
          options={people.map((p) => ({ value: p.id, label: p.name }))}
          onValueChange={setReviewer}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="task-criteria">本次任务验收标准</FieldLabel>
        <Textarea
          id="task-criteria"
          value={criteria}
          onChange={(e) => setCriteria(e.target.value)}
          maxLength={4000}
        />
        <Button variant="ghost" onClick={() => setCriteria(goal.metric)}>
          采用目标达成条件
        </Button>
      </Field>
      <p className="text-body-sm text-muted-foreground">{bot?.name} 负责，创建后仍需派发。</p>
      <div className="flex gap-2">
        <Button
          disabled={
            pending ||
            !title.trim() ||
            !deliverable.trim() ||
            !bot ||
            !people.some((p) => p.id === reviewerId) ||
            !usableCriterion(criteria)
          }
          onClick={() =>
            run({
              action: "split",
              criteria,
              reviewerId,
              confirmId,
              id: goal.id,
              revision: goal.revision,
              botId: goal.botId,
              title,
              deliverable,
              confirmReassignment: reassign,
            })
          }
        >
          {reassign ? "确认改派并挂接" : "创建并挂接"}
        </Button>
        <Button variant="ghost" onClick={close} disabled={pending}>
          取消
        </Button>
      </div>
    </FieldGroup>
  );
}
