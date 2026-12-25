import type { Bot } from "@rakazo/contracts";
import {
  Button,
  Checkbox,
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
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useQueryUserId, useSave, useSpaceQueries } from "../../lib/query/query";
import { selectedSpaceId } from "../../lib/query/rpc";
import { useBoundSpaceId } from "../../lib/query/space-rpc";
import { AgentSkills } from "../../pages/space/KnowledgeSection";
import { useBotOptions } from "../../shell-v3/workspace-context";
import { ConfirmDialog } from "../ConfirmDialog";
import { Notice } from "../Notice";

type Trial = {
  id: string;
  state: string;
  input: string;
  expected: string;
  output: string | null;
  model: string | null;
  version: string;
  at: string;
  evaluation: "pass" | "revise" | null;
};
type Detail = {
  roles: { id: string; name: string }[];
  selected: string[];
  revision: number;
  author: string | null;
  digest: string;
  trials: Trial[];
  canPractice: boolean;
};
const states: Record<string, string> = {
  queued: "等待练习",
  running: "练习中",
  ready: "已取得输出",
  failed: "练习失败",
};
function friendlyPersonalSkillNonJsonError(status: number): string {
  if (status === 401) return "登录状态已失效（HTTP 401），请重新登录后重试";
  if (status === 403) return "服务暂时拒绝了该请求（HTTP 403），请稍后重试或联系管理员";
  if (status === 404) return "请求的接口或资源不存在（HTTP 404），请刷新页面后重试";
  if (status === 429) return "请求过于频繁（HTTP 429），请稍后再试";
  if (status === 502 || status === 503 || status === 504)
    return `服务暂时不可用（HTTP ${status}），请稍后重试`;
  if (status >= 400) return `请求未能完成（HTTP ${status}），请稍后重试或联系管理员`;
  return `服务返回了异常响应（HTTP ${status || "未知"}），请稍后重试或联系管理员`;
}

async function parsePersonalSkillJson(
  response: Response,
  fallbackError: string,
): Promise<Record<string, unknown>> {
  const raw = await response.text();
  let parsed: unknown;
  try {
    parsed = raw.trim() ? JSON.parse(raw) : null;
  } catch {
    throw Error(friendlyPersonalSkillNonJsonError(response.status));
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw Error(friendlyPersonalSkillNonJsonError(response.status));
  }
  const result = parsed as Record<string, unknown>;
  if (!response.ok) {
    throw Error(
      typeof result.error === "string" && result.error.trim() ? result.error : fallbackError,
    );
  }
  return result;
}

async function request<T>(
  space: string,
  skill?: string,
  signal?: AbortSignal,
  op?: object,
): Promise<T> {
  const response = await fetch(
    `/api/v1/torchling/personal-skills${skill ? `?skill=${encodeURIComponent(skill)}` : ""}`,
    {
      signal,
      cache: "no-store",
      method: op ? "POST" : "GET",
      headers: {
        ...(space ? { "x-rakazo-space-id": space } : {}),
        ...(op ? { "Content-Type": "application/json" } : {}),
      },
      body: op ? JSON.stringify(op) : undefined,
    },
  );
  return (await parsePersonalSkillJson(response, "无法读取训练记录，请重试")) as T;
}
async function deletePersonalSkill(space: string, skillId: string) {
  const response = await fetch(`/api/v1/torchling/personal-skills/${encodeURIComponent(skillId)}`, {
    method: "DELETE",
    cache: "no-store",
    headers: {
      ...(space ? { "x-rakazo-space-id": space } : {}),
    },
  });
  return (await parsePersonalSkillJson(response, "删除个人技能失败，请重试")) as {
    ok: true;
    skillId: string;
    deleted: boolean;
  };
}
type Index = { items: { skill: string; name: string; bot: string; author: string | null }[] };
function useTrainingIndex(space: string) {
  const user = useQueryUserId();
  return useQuery({
    queryKey: ["native-training", user, space],
    enabled: !!user,
    retry: false,
    refetchInterval: 6000,
    queryFn: ({ signal }) => request<Index>(space, undefined, signal),
    refetchOnMount: "always",
  });
}
function useTrainingSpace() {
  const bound = useBoundSpaceId();
  return (bound === undefined ? selectedSpaceId() : bound) ?? "";
}

export function BotAuthoredSkills({ bot, space }: { bot: string; space: string }) {
  const list = useTrainingIndex(space);
  if (!list.data) return list.error ? <Notice tone="error">{list.error.message}</Notice> : null;
  const names = list.data.items.filter((i) => i.bot === bot).map((i) => i.name);
  return (
    <section>
      <SectionHeading>Bot 自训练技能</SectionHeading>
      <p className="text-muted-foreground">{names.join("、") || "暂无记录"}</p>
    </section>
  );
}
export function BotTrainingIndex({
  bots,
  activeBotId,
  openChat,
}: {
  bots: Bot[];
  activeBotId?: string;
  openChat?: (bot: Bot) => void;
}) {
  const user = useQueryUserId();
  const space = useTrainingSpace();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const botNames = new Map(useBotOptions(bots).map((o) => [o.value, o.label]));
  const list = useTrainingIndex(space);
  const [deleting, setDeleting] = useState<{ skill: string; name: string } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const items = list.data?.items ?? [];
  const groups = new Map<string, typeof items>();
  for (const item of items) {
    const group = groups.get(item.bot);
    if (group) group.push(item);
    else groups.set(item.bot, [item]);
  }
  async function confirmDeleteSkill() {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deletePersonalSkill(space, deleting.skill);
      setDeleting(null);
      toast.success("个人技能已删除");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["native-training", user, space] }),
        queryClient.invalidateQueries({ queryKey: queries.agentSkills.key() }),
      ]);
      void list.refetch();
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "删除个人技能失败，请重试");
    } finally {
      setDeleteBusy(false);
    }
  }
  return (
    <section className="space-y-5">
      <div className="space-y-2">
        <SectionHeading>在对话中开发技能</SectionHeading>
        <p className="text-body-sm text-muted-foreground">
          告诉 Bot
          希望重复使用的工作方法。它会使用炬灵官方「技能开发与进化」编写技能，你可以在同一对话中继续修改、提供样例并查看实际输出。
        </p>
        <p className="text-body-sm">
          例如：“帮我做一个会议纪要技能，从记录里提取决定、负责人和截止日期。”
        </p>
      </div>
      <section className="space-y-2">
        <SectionHeading>Bot 目录</SectionHeading>
        <Table aria-label="Bot 目录">
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Bot</TableHead>
              <TableHead scope="col">已保存技能</TableHead>
              {openChat && <TableHead scope="col">操作</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {bots.map((bot) => (
              <TableRow key={bot.id}>
                <TableCell>
                  {botNames.get(bot.id)}
                  {bot.id === activeBotId && (
                    <span className="ms-2 text-label text-muted-foreground">当前 Bot</span>
                  )}
                </TableCell>
                <TableCell>
                  {list.data && !list.error ? (groups.get(bot.id)?.length ?? 0) : "–"}
                </TableCell>
                {openChat && (
                  <TableCell>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={"去 " + botNames.get(bot.id) + " 对话"}
                      onClick={() => openChat(bot)}
                    >
                      去 Bot 对话
                    </Button>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {!bots.length && <p role="status">暂无可用 Bot</p>}
      </section>
      <div className="space-y-3">
        <SectionHeading>Bot 开发的技能{list.data ? `（${items.length}）` : ""}</SectionHeading>
        {list.error ? (
          <Notice tone="error">
            {list.error.message}{" "}
            <Button variant="ghost" size="xs" onClick={() => void list.refetch()}>
              重试
            </Button>
          </Notice>
        ) : !list.data ? (
          <p role="status">正在读取训练技能…</p>
        ) : !items.length ? (
          <p className="text-muted-foreground">
            当前空间还没有 Bot 开发的技能。Bot 首次保存技能后，会出现在这里。
          </p>
        ) : (
          [...groups].map(([id, entries]) => {
            const author = bots.find((b) => b.id === id);
            return (
              <section key={id} className="rounded-xl border p-3">
                <div className="mb-2 flex items-center justify-between">
                  <SectionHeading as="h4">
                    {entries[0]?.author || "历史 Bot"}
                    <span className="ms-2 text-muted-foreground">{entries.length} 项</span>
                  </SectionHeading>
                  {openChat && author && (
                    <Button variant="ghost" size="xs" onClick={() => openChat(author)}>
                      继续在对话中调试
                    </Button>
                  )}
                </div>
                <ul className="mb-2 flex flex-wrap gap-2">
                  {entries.map((entry) => (
                    <li
                      key={entry.skill}
                      className="flex items-center gap-2 rounded-lg border px-2.5 py-1 text-body-sm"
                    >
                      <span className="max-w-56 truncate">{entry.name}</span>
                      <Button
                        size="xs"
                        variant="ghost"
                        className="text-destructive"
                        aria-label={`删除个人技能：${entry.name}`}
                        disabled={deleteBusy}
                        onClick={() => {
                          setDeleteError(null);
                          setDeleting({ skill: entry.skill, name: entry.name });
                        }}
                      >
                        删除
                      </Button>
                    </li>
                  ))}
                </ul>
                <AgentSkills
                  key={space + id}
                  sourceFilter="user"
                  trainedIds={entries.map((i) => i.skill)}
                />
              </section>
            );
          })
        )}
      </div>
      {deleting && (
        <ConfirmDialog
          open
          title="删除个人技能？"
          description="删除后该个人技能将从个人技能库与本 Bot 运行时中移除，无法恢复。"
          confirmLabel="确认删除"
          busy={deleteBusy}
          error={deleteError}
          onCancel={() => {
            if (deleteBusy) return;
            setDeleting(null);
            setDeleteError(null);
          }}
          onConfirm={() => void confirmDeleteSkill()}
        >
          <p className="break-words text-body-sm font-medium">{deleting.name}</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
export function NativeSkillTraining({ skill, dirty }: { skill: string; dirty: boolean }) {
  const user = useQueryUserId(),
    space = useTrainingSpace();
  const info = useQuery({
    queryKey: ["native-training", user, space, skill],
    queryFn: ({ signal }) => request<Detail>(space, skill, signal),
    enabled: !!user,
    retry: false,
    refetchInterval: (q) =>
      q.state.data?.trials.some((t) => t.state === "queued" || t.state === "running")
        ? 3500
        : false,
  });
  const fieldId = useId();
  const [edit, setEdit] = useState<{ roles: string[]; base: number } | null>(null),
    [input, setInput] = useState(""),
    [expected, setExpected] = useState("");
  const { run: write, pending: busy } = useSave({
    save: (op: object) => request(space, skill, undefined, { ...op, skill }),
    stale: [["native-training", user, space, skill]],
    failed: "保存失败",
    onSaved() {
      setEdit(null);
      toast.success("已保存");
    },
    onFailed: () => info.refetch(),
  });
  if (info.error) return <Notice tone="error">{info.error.message}</Notice>;
  const d = info.data;
  if (!d) return <p>正在读取训练记录…</p>;
  const chosen = edit?.roles ?? d.selected;
  return (
    <section className="my-3 space-y-3 rounded-xl border p-3">
      {d.author && (
        <p className="text-body-sm">
          开发 Bot<span className="ms-2 text-muted-foreground">{d.author}</span>
        </p>
      )}
      <details>
        <summary className="cursor-pointer font-medium">
          推荐岗位<span className="ms-2 text-muted-foreground">{d.selected.length}</span>
        </summary>
        <div className="my-2 space-y-2">
          {d.roles.map((r) => (
            <label
              htmlFor={`${fieldId}-role${r.id}`}
              key={r.id}
              className="flex items-center gap-2"
            >
              <Checkbox
                id={`${fieldId}-role${r.id}`}
                checked={chosen.includes(r.id)}
                disabled={busy}
                onCheckedChange={(on) =>
                  setEdit({
                    base: edit?.base ?? d.revision,
                    roles: on ? [...chosen, r.id] : chosen.filter((id) => id !== r.id),
                  })
                }
              />
              {r.name}
            </label>
          ))}
        </div>
        {d.selected.some((id) => !d.roles.some((r) => r.id === id)) && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              setEdit({
                base: edit?.base ?? d.revision,
                roles: chosen.filter((id) => d.roles.some((r) => r.id === id)),
              })
            }
          >
            移除失效岗位
          </Button>
        )}
        {!d.roles.length && <p className="text-muted-foreground">当前私人 Bot 暂无有效任职。</p>}
        {edit && (
          <Button
            size="xs"
            disabled={busy}
            onClick={() => void write({ action: "bind", roles: chosen, revision: edit.base })}
          >
            保存岗位关联
          </Button>
        )}
      </details>
      <details>
        <summary className="cursor-pointer font-medium">样例练习与结果</summary>
        <div className="mt-3 space-y-2">
          <Field>
            <FieldLabel htmlFor="practice-input">练习输入</FieldLabel>
            <Textarea
              id="practice-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={4000}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="practice-expected">预期结果</FieldLabel>
            <Textarea
              id="practice-expected"
              value={expected}
              onChange={(e) => setExpected(e.target.value)}
              maxLength={4000}
            />
          </Field>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || dirty || !d.canPractice || !input.trim() || !expected.trim()}
            onClick={() =>
              void write({
                action: "practice",
                input,
                expected,
                id: crypto.randomUUID(),
                digest: d.digest,
              })
            }
          >
            用已保存版本练习
          </Button>
          {dirty && <p className="text-caption">请先保存技能正文。</p>}
          {!d.trials.length && <p className="text-muted-foreground">暂无练习记录</p>}
          {d.trials.length > 0 && (
            <Table aria-label="练习记录">
              <TableHeader>
                <TableRow>
                  {["练习结果", "练习时间", "版本", "评价"].map((label) => (
                    <TableHead scope="col" key={label}>
                      {label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.trials.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell className="min-w-48 max-w-md whitespace-normal">
                      <details>
                        <summary>{states[t.state]}</summary>
                        <dl className="my-2 space-y-1 whitespace-pre-wrap break-words">
                          <dt>输入</dt>
                          <dd>{t.input}</dd>
                          <dt>预期结果</dt>
                          <dd>{t.expected}</dd>
                          {t.output && (
                            <>
                              <dt>
                                实际结果
                                {t.model && (
                                  <span className="ms-2 text-muted-foreground">{t.model}</span>
                                )}
                              </dt>
                              <dd>{t.output}</dd>
                            </>
                          )}
                        </dl>
                        {t.state === "ready" && !t.evaluation && (
                          <div className="flex gap-2">
                            <Button
                              size="xs"
                              disabled={busy}
                              onClick={() =>
                                void write({ action: "evaluate", id: t.id, evaluation: "pass" })
                              }
                            >
                              确认通过
                            </Button>
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={busy}
                              onClick={() =>
                                void write({ action: "evaluate", id: t.id, evaluation: "revise" })
                              }
                            >
                              需要改进
                            </Button>
                          </div>
                        )}
                      </details>
                    </TableCell>
                    <TableCell>
                      <time dateTime={t.at}>{new Date(t.at).toLocaleString()}</time>
                    </TableCell>
                    <TableCell>{t.version === d.digest ? "当前正文" : "历史正文"}</TableCell>
                    <TableCell>
                      {t.evaluation === "pass"
                        ? "人工确认通过"
                        : t.evaluation === "revise"
                          ? "需改进"
                          : "–"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </details>
    </section>
  );
}
