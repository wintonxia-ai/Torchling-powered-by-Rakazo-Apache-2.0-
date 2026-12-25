import type { GoalDirectory, GoalStatus, GoalSummary } from "@rakazo/contracts";
import { goalStates } from "@rakazo/contracts";
import {
  Badge,
  Button,
  buttonVariants,
  Field,
  FieldLabel,
  SectionHeading,
  Textarea,
  toast,
} from "@rakazo/ui-web";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rakazo/ui-web/components/ui/table";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, MessagesSquare, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { TargetDocuments } from "../../../components/doc-host/DocumentReferencesDrawer";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { useSave } from "../../../lib/query/query";
import { botConversation } from "../../../shell-v3/registry";
import { useWorkspace } from "../../../shell-v3/workspace-context";
import { displayCode, displayText } from "../connected/wave5/schedule-work-api";
import { stateLabels } from "../tasks/TaskList";
import { focusConversation } from "../tasks/wave5/WorkSupplementDrawer";
import type { GoalWrite } from "./client";
import { deleteGoal, requestGoal, useGoals } from "./client";
import type { DetailProps } from "./forms";
import { Attach, cadenceLabels, GoalForm, labels, Split } from "./forms";
import { GoalCriteriaPanel } from "./wave5/GoalCriteriaPanel";

const card = "torch-card-elevated rounded-2xl p-5";
function Progress({ goal }: { goal: GoalSummary }) {
  const percent = goal.total ? Math.round((goal.completed * 100) / goal.total) : 0;
  return (
    <div className="min-w-28 space-y-1">
      <p className="flex justify-between gap-2 text-label tabular-nums">
        <span>
          任务已验收 {goal.completed}/{goal.total}
        </span>
        <span>{percent}%</span>
      </p>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label="工作单完成进度"
        aria-valuenow={percent}
      >
        <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
function Status({ status }: { status: GoalStatus }) {
  return (
    <Badge variant={status === "active" ? "jade" : status === "paused" ? "gold" : "sky"}>
      {labels[status]}
    </Badge>
  );
}
function follower(page: GoalDirectory, goal: GoalSummary) {
  return page.bots.find((b) => b.id === goal.botId)?.name ?? "跟进 Bot 不可用";
}
export function conversationPath(
  kind: GoalDirectory["kind"],
  space: string,
  goal: Pick<GoalSummary, "botId" | "id">,
) {
  const query = new URLSearchParams({ spaceId: space, goalId: goal.id });
  if (kind === "project")
    return `${botConversation(goal.botId, space)}&goalId=${encodeURIComponent(goal.id)}`;
  return `/app/${encodeURIComponent(goal.botId)}?${query}`;
}
function GoalView({
  props,
  mode,
  open,
  onDelete,
}: {
  props: DetailProps;
  mode: string;
  open: (mode: string) => void;
  onDelete: () => void;
}) {
  const { goal, page, pending, run } = props;
  const [body, edit] = useState("");
  const [noteId, selectNote] = useState<string>();
  const bot = page.bots.find((b) => b.id === goal.botId);
  const { data } = useWorkspace();
  const owner = goal.canEdit ?? goal.isOwner ?? !goal.allowedActions;
  const active = goal.status === "active" && owner;
  const identity = { id: goal.id, revision: goal.revision };
  function change(status: "active" | "paused") {
    run({ action: "transition", ...identity, status });
  }
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="min-w-0 space-y-5">
        <section className={card}>
          <SectionHeading variant="title">愿景</SectionHeading>
          <p className="mt-2 mb-5 whitespace-pre-wrap break-words">{displayText(goal.vision)}</p>
          <SectionHeading variant="title">达成条件概述</SectionHeading>
          <p className="mt-2 whitespace-pre-wrap break-words">{displayText(goal.metric)}</p>
          <div className="mt-5">
            <TargetDocuments kind="goal_evidence" id={goal.id} space={page.spaceId} />
            <GoalCriteriaPanel
              uid={data.uid}
              revision={goal.revision}
              active={goal.status === "active"}
              busy={pending}
              address={{ spaceId: page.spaceId, goalId: goal.id }}
            />
          </div>
        </section>
        <section className={`${card} space-y-4`}>
          <div className="flex flex-wrap items-center gap-2">
            <SectionHeading variant="title" className="me-auto">
              挂接工作单
            </SectionHeading>
            {active && (
              <>
                <Button variant="outline" disabled={pending} onClick={() => open("attach")}>
                  挂接已有工作单
                </Button>
                <Button disabled={pending || !bot} onClick={() => open("split")}>
                  <Plus />
                  拆解新建
                </Button>
              </>
            )}
          </div>
          {mode === "split" && <Split {...props} />}
          {mode === "attach" && <Attach {...props} />}
          {goal.rounds.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  {["轮次", "工作单", "负责 Bot", "状态"].map((h) => (
                    <TableHead key={h}>{h}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {goal.rounds.map((w) => (
                  <TableRow key={w.id}>
                    <TableCell>第 {w.number} 轮</TableCell>
                    <TableCell>
                      <Link
                        className="text-link hover:underline"
                        to={`/w/tasks/list?${new URLSearchParams({ spaceId: page.spaceId, workId: w.id, fromGoal: goal.id })}`}
                      >
                        {displayText(w.title)}
                      </Link>
                    </TableCell>
                    <TableCell>{displayText(w.bot)}</TableCell>
                    <TableCell>{stateLabels[w.state]}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="text-body-sm text-muted-foreground">尚未挂接工作单</p>
          )}
        </section>
        <section className={`${card} space-y-4`}>
          <SectionHeading variant="title">推进纪要</SectionHeading>
          {active && (
            <>
              <Field>
                <FieldLabel htmlFor="progress-note">本轮进展与下一步</FieldLabel>
                <Textarea
                  id="progress-note"
                  value={body}
                  maxLength={4000}
                  onChange={(e) => edit(e.target.value)}
                />
              </Field>
              <Button
                variant="secondary"
                disabled={pending || !body.trim()}
                onClick={() => run({ action: "note", ...identity, body, noteId })}
              >
                {noteId ? "保存纪要" : "添加纪要"}
              </Button>
              {noteId && (
                <Button
                  variant="ghost"
                  disabled={pending}
                  onClick={() => {
                    selectNote(undefined);
                    edit("");
                  }}
                >
                  取消修改
                </Button>
              )}
            </>
          )}
          {goal.notes.map((n) => (
            <article key={n.id} className="space-y-1 border-t pt-3">
              <time className="text-label text-muted-foreground">
                {new Date(n.createdAt).toLocaleString()}
              </time>
              {active && (
                <Button
                  variant="ghost"
                  disabled={pending || !!body.trim()}
                  onClick={() => {
                    selectNote(n.id);
                    edit(n.body);
                    document.getElementById("progress-note")?.focus();
                  }}
                >
                  编辑纪要
                </Button>
              )}
              <p className="whitespace-pre-wrap break-words">{displayText(n.body)}</p>
            </article>
          ))}
        </section>
      </div>
      <aside className={`${card} space-y-5`}>
        <div className="flex items-center justify-between">
          <Status status={goal.status} />
          <span className="text-body-sm">{cadenceLabels[goal.cadence]}</span>
        </div>
        <Progress goal={goal} />
        <div>
          <SectionHeading variant="label">跟进 Bot</SectionHeading>
          <p className="mt-1 break-words font-medium">{follower(page, goal)}</p>
        </div>
        {active && bot && (
          <Link
            className={buttonVariants({ className: "w-full" })}
            to={conversationPath(page.kind, page.spaceId, goal)}
          >
            <MessagesSquare />
            继续推进
          </Link>
        )}
        {!bot && owner && (
          <p className="text-body-sm text-muted-foreground">请编辑目标，重新选择跟进 Bot。</p>
        )}
        {goal.status !== "achieved" ? (
          owner && (
            <div className="flex flex-wrap gap-2 border-t pt-4">
              <Button variant="outline" disabled={pending} onClick={() => open("edit")}>
                编辑目标
              </Button>
              <Button
                variant="secondary"
                disabled={pending}
                onClick={() => change(active ? "paused" : "active")}
              >
                {active ? "暂停" : "恢复"}
              </Button>
              <Button
                variant="outline"
                className="text-destructive"
                disabled={pending}
                onClick={onDelete}
              >
                <Trash2 className="size-4" />
                删除目标
              </Button>
            </div>
          )
        ) : (
          <div className="space-y-3 border-t pt-4">
            <p className="text-body-sm text-muted-foreground">
              已归档 {goal.achievedAt && new Date(goal.achievedAt).toLocaleDateString()}
            </p>
            {owner && (
              <Button
                variant="outline"
                className="text-destructive"
                disabled={pending}
                onClick={onDelete}
              >
                <Trash2 className="size-4" />
                删除目标
              </Button>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

export function Goals() {
  const { data, activeSpaceId } = useWorkspace();
  const [search] = useSearchParams();
  return <GoalPageView key={JSON.stringify([data.uid, activeSpaceId, search.get("goalId")])} />;
}
function GoalPageView() {
  const { data } = useWorkspace();
  const [params, set] = useSearchParams();
  const id = params.get("goalId") || undefined;
  const { key, space, list, detail } = useGoals(id);
  const queryClient = useQueryClient();
  const [filter, choose] = useState<GoalStatus | "all">("active");
  const [mode, open] = useState("");
  const [deleting, setDeleting] = useState<{ id: string; title: string; goalNo?: string } | null>(
    null,
  );
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const save = useSave({
    save: (command: GoalWrite) => requestGoal<{ id: string }>(space, null, command),
    stale: [key],
    failed: "未能保存目标",
    onSaved: (result, input) => {
      open("");
      if (input.action === "create") set({ spaceId: space, goalId: result.id });
      if (input.action === "transition") choose(input.status);
    },
    onFailed: () => {
      void list.refetch();
      if (id) void detail.refetch();
    },
  });
  async function confirmDeleteGoal() {
    if (!deleting || deletePending) return;
    setDeletePending(true);
    setDeleteError(null);
    const targetId = deleting.id;
    try {
      await deleteGoal(space, targetId);
      setDeleting(null);
      toast.success("目标已删除。");
      if (id === targetId) set({ spaceId: space });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: key }),
        queryClient.invalidateQueries({ queryKey: ["torchling", "schedule"] }),
      ]);
      void list.refetch();
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "删除目标失败，请稍后重试。");
    } finally {
      setDeletePending(false);
    }
  }
  const page = list.data;
  const goal = detail.data;
  if (list.isError || detail.isError)
    return (
      <Notice tone="error">
        {list.error?.message ?? detail.error?.message}
        <Button
          variant="ghost"
          onClick={() => {
            open("");
            set({ spaceId: space });
            void list.refetch();
          }}
        >
          返回列表
        </Button>
      </Notice>
    );
  if (!page || (id && !goal))
    return (
      <p role="status" className="m-auto">
        正在读取目标…
      </p>
    );
  const props = { page, pending: save.pending, run: save.run, close: () => open("") };
  const form = (!id && mode === "new") || (!!goal && goal.status !== "achieved" && mode === "edit");
  const visible = page.goals.filter((g) => filter === "all" || g.status === filter);
  return (
    <main data-testid="goals" className="min-h-0 flex-1 overflow-auto p-5 md:p-7">
      <div className="mx-auto max-w-6xl space-y-5">
        {(id || form) && (
          <Button
            variant="ghost"
            disabled={save.pending}
            onClick={() => {
              open("");
              set({ spaceId: space });
            }}
          >
            <ArrowLeft />
            目标列表
          </Button>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SectionHeading as="h2" variant="heading" className="break-words">
            {form
              ? goal
                ? "编辑目标"
                : "设定长期目标"
              : goal
                ? [displayCode(goal.goalNo), displayText(goal.title)].join(" ")
                : "目标管理"}
          </SectionHeading>
          {!form && !goal && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => open("plan")}>
                <MessagesSquare />
                前往对话让 AI 规划
              </Button>
              <Button variant="outline" onClick={() => open("new")}>
                <Plus />
                快速补建
              </Button>
            </div>
          )}
        </div>
        {mode === "plan" && (
          <TorchlingModal title="选择对话" size="sm" onClose={() => open("")}>
            <SectionHeading variant="label">工作台</SectionHeading>
            {page.bots.map((bot) => {
              const url =
                page.kind === "project"
                  ? botConversation(bot.id, space)
                  : "/app/" +
                    encodeURIComponent(bot.id) +
                    "?" +
                    new URLSearchParams({ spaceId: space });
              return (
                <Link
                  key={bot.id}
                  className="rounded-lg p-2 hover:bg-muted"
                  to={url}
                  onClick={() =>
                    focusConversation(
                      url,
                      page.kind === "project" ? "service_message" : "workbench",
                    )
                  }
                >
                  {displayText(bot.name)}
                </Link>
              );
            })}
            {!page.bots.length && <p>当前空间暂无可用的跟进 Bot。</p>}
            <SectionHeading variant="label">消息</SectionHeading>
            {data.publicBots.map((bot) => {
              const url =
                "/w/messages?" +
                new URLSearchParams({
                  bot: bot.id,
                  ...(bot.projectId ? { spaceId: bot.projectId } : {}),
                });
              return (
                <Link
                  key={bot.id}
                  className="rounded-lg p-2 hover:bg-muted"
                  to={url}
                  onClick={() => focusConversation(url, "service_message")}
                >
                  {displayText(bot.name)}
                </Link>
              );
            })}
            {!data.publicBots.length && <p>暂无可用的服务 Bot。</p>}
          </TorchlingModal>
        )}
        {form ? (
          <GoalForm key={goal?.id ?? "create"} {...props} goal={goal} />
        ) : goal ? (
          <GoalView
            key={goal.id + goal.revision}
            props={{ ...props, pending: save.pending || deletePending, goal }}
            mode={mode}
            open={open}
            onDelete={() => {
              setDeleteError(null);
              setDeleting({ id: goal.id, title: goal.title, goalNo: goal.goalNo });
            }}
          />
        ) : (
          <>
            <p className="text-body-sm text-muted-foreground">
              工作单验收后，还需逐项核验证据才能完成目标。
            </p>
            <fieldset aria-label="目标状态" className="flex flex-wrap gap-1">
              {(["all", ...goalStates] as const).map((status) => (
                <Button
                  key={status}
                  size="sm"
                  aria-pressed={filter === status}
                  variant={filter === status ? "secondary" : "ghost"}
                  onClick={() => choose(status)}
                >
                  {status === "all" ? "全部" : labels[status]}
                </Button>
              ))}
            </fieldset>
            {visible.length ? (
              <div className={card}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      {["长期目标", "跟进 Bot", "工作单进度", "最近一轮", "状态", "操作"].map(
                        (h) => (
                          <TableHead key={h}>{h}</TableHead>
                        ),
                      )}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visible.map((g) => {
                      const canDelete = g.canEdit ?? g.isOwner ?? !g.allowedActions;
                      return (
                        <TableRow key={g.id}>
                          <TableCell>
                            <Link
                              className="block max-w-64 truncate font-medium hover:underline"
                              to={`?${new URLSearchParams({ spaceId: space, goalId: g.id })}`}
                            >
                              {displayCode(g.goalNo)} {displayText(g.title)}
                            </Link>
                            <span className="block max-w-64 truncate text-label text-muted-foreground">
                              {displayText(g.criteriaSummary ?? g.metric)}
                              {g.missingCount
                                ? ` · 缺 ${g.missingCount} 项证据`
                                : g.restrictedCount
                                  ? " · 证据受限"
                                  : ""}
                            </span>
                          </TableCell>
                          <TableCell>{follower(page, g)}</TableCell>
                          <TableCell>
                            <Progress goal={g} />
                          </TableCell>
                          <TableCell className="max-w-48 truncate">
                            {displayText(g.latest) || "尚未开始"}
                          </TableCell>
                          <TableCell>
                            <Status status={g.status} />
                          </TableCell>
                          <TableCell>
                            {canDelete ? (
                              <Button
                                size="xs"
                                variant="ghost"
                                className="text-destructive"
                                aria-label={`删除目标：${displayText(g.title)}`}
                                disabled={save.pending || deletePending}
                                onClick={() => {
                                  setDeleteError(null);
                                  setDeleting({ id: g.id, title: g.title, goalNo: g.goalNo });
                                }}
                              >
                                <Trash2 className="size-3.5" />
                                删除目标
                              </Button>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <p className={`${card} text-center text-muted-foreground`}>
                {filter !== "all" && (
                  <Button variant="outline" onClick={() => choose("all")}>
                    清除筛选
                  </Button>
                )}{" "}
                暂无{filter === "all" ? "" : `${labels[filter]}的`}目标
              </p>
            )}
          </>
        )}
        {deleting && (
          <ConfirmDialog
            open
            title="删除目标？"
            description="确认删除后，该目标将从列表移除并停止相关提醒，无法继续推进。"
            confirmLabel="确认删除"
            busy={deletePending}
            error={deleteError}
            onCancel={() => {
              if (deletePending) return;
              setDeleting(null);
              setDeleteError(null);
            }}
            onConfirm={() => void confirmDeleteGoal()}
          >
            <p className="break-words text-body-sm font-medium">
              {[displayCode(deleting.goalNo), displayText(deleting.title)]
                .filter(Boolean)
                .join(" ")}
            </p>
          </ConfirmDialog>
        )}
      </div>
    </main>
  );
}
