import { Badge, Button, SectionHeading } from "@rakazo/ui-web";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useSave } from "../../../lib/query/query";
import type { Candidate, Linked, Relation, Team } from "./api";
import { keys, linkKey, Refusal, sources, useLinks, useRead, write } from "./api";

type Choice = { mode: "link" } | { mode: "replace" | "unlink"; item: Linked };
export function LinkedBots({ ctx, space }: { ctx: Team; space: string }) {
  const list = useLinks(ctx);
  const [choice, choose] = useState<Choice>();
  const [target, pick] = useState("");
  const [message, announce] = useState("");
  const candidates = useRead<{ items: Candidate[] }>(
    ctx,
    sources(ctx.team) + "?action=candidates",
    !!choice && choice.mode !== "unlink",
  );
  function start(next?: Choice) {
    choose(next);
    pick("");
    announce("");
    change.reset();
  }
  const change = useSave<Relation, { version: number; status: "active" | "unlinked" }>({
    save: async (body) => write(sources(ctx.team), body),
    stale: [linkKey(ctx), [...keys(ctx), "mounts"], [...keys(ctx), "mounted"]],
    onSaved: (_, body) => {
      start();
      announce(
        body.action === "link"
          ? "已引用公共 Bot"
          : body.action === "unlink"
            ? "已解除引用"
            : "已替换公共 Bot",
      );
    },
    failed: "引用变更失败，请刷新后核对。",
  });
  if (list.error instanceof Refusal && [401, 403, 404].includes(list.error.status)) return null;
  if (list.error)
    return (
      <p role="alert">
        {list.error.message}
        <Button size="sm" variant="ghost" onClick={() => void list.refetch()}>
          重试
        </Button>
      </p>
    );
  if (!list.isFetchedAfterMount || !list.data) return null;
  const items = list.data.items;
  const active = choice && choice.mode !== "link" ? choice.item : null;
  const stale =
    active &&
    !items.some(
      (i) =>
        i.publicBotId === active.publicBotId &&
        i.version === active.version &&
        i.status === active.status,
    );
  const eligible =
    candidates.data?.items.filter((c) => !items.some((i) => i.publicBotId === c.publicBotId)) ?? [];
  function submit() {
    if (!choice || stale) return;
    if (choice.mode === "unlink")
      change.run({
        action: "unlink",
        publicBotId: choice.item.publicBotId,
        version: choice.item.version,
      });
    else if (eligible.some((c) => c.publicBotId === target))
      change.run(
        choice.mode === "link"
          ? { action: "link", publicBotId: target }
          : {
              action: "replace",
              publicBotId: choice.item.publicBotId,
              version: choice.item.version,
              replacementId: target,
            },
      );
  }
  return (
    <section aria-label="公共 Bot 引用" className="min-w-0 space-y-3 border-t py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading>公共服务窗</SectionHeading>
        {!choice && (
          <Button variant="outline" size="sm" onClick={() => start({ mode: "link" })}>
            引用在岗公共 Bot（单向只读）
          </Button>
        )}
      </div>
      {message && <p role="status">{message}</p>}
      {choice && (
        <div className="space-y-3 py-2">
          {choice.mode === "unlink" ? (
            <p>解除对「{choice.item.name}」的引用后，本组将失去该来源的读取权。原盘文件会保留。</p>
          ) : (
            <>
              <p>
                {choice.mode === "replace"
                  ? "替换后本组将失去旧盘读取权。如需保留历史，请单独新增引用。"
                  : "只读取台账与定稿。公共 Bot 不参与本组派工，也无法查看本组资料。"}
              </p>
              {candidates.error ? (
                <p role="alert">{candidates.error.message}</p>
              ) : candidates.isFetching ? (
                <p>正在核对在岗岗位…</p>
              ) : !eligible.length ? (
                <p>暂无可引用的在岗公共 Bot。</p>
              ) : (
                <div className="max-h-56 overflow-auto">
                  {eligible.map((c) => (
                    <label
                      className="flex cursor-pointer items-center gap-3 py-2"
                      key={c.publicBotId}
                    >
                      <input
                        type="radio"
                        name={"public-" + ctx.team}
                        checked={target === c.publicBotId}
                        onChange={() => pick(c.publicBotId)}
                        className="accent-primary"
                      />
                      <span className="min-w-0 break-words">
                        <strong>{c.name}</strong> ·{" "}
                        {c.writeMode === "none" ? "仅只读问答" : "受控写入"}
                        <span className="block text-body-sm text-muted-foreground">
                          {c.responsibilities}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </>
          )}
          {stale ? (
            <p role="alert">来源已变化，请取消后重新选择。</p>
          ) : choice.mode === "unlink" ||
            (!candidates.error && !candidates.isFetching && eligible.length > 0) ? (
            <Button
              size="sm"
              disabled={change.pending || (choice.mode !== "unlink" && !target)}
              onClick={submit}
            >
              {choice.mode === "unlink"
                ? "确认解除"
                : choice.mode === "link"
                  ? "确认引用"
                  : "确认替换"}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" disabled={change.pending} onClick={() => start()}>
            取消
          </Button>
          {change.error && (
            <p role="alert">
              {change.error.message}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  start();
                  void list.refetch();
                }}
              >
                刷新引用
              </Button>
            </p>
          )}
        </div>
      )}
      <div className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-3 xl:grid-cols-2">
        {items.map((item) => {
          const retired = item.status === "source_retired";
          return (
            <div key={item.publicBotId} className="min-w-0 space-y-2 border-t pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="break-all">{item.name}</strong>
                <Badge
                  variant={retired ? "outline" : "gold"}
                  className={retired ? "text-muted-foreground" : undefined}
                >
                  {!retired && (
                    <span aria-hidden="true" className="me-1 size-1.5 rounded-full bg-primary" />
                  )}
                  {retired ? "已卸任 · 历史台账只读保留" : "公共服务窗 · 全员可用"}
                </Badge>
              </div>
              <p className="text-body-sm text-muted-foreground">
                {retired
                  ? "已停止服务，历史记录仍可在组织微盘查阅。"
                  : "单向汇流 · 本组只读其台账与定稿"}
              </p>
              {!choice && (
                <div className="flex flex-wrap items-center gap-3 text-body-sm">
                  {retired ? (
                    <button
                      type="button"
                      className="text-link hover:underline"
                      onClick={() => start({ mode: "replace", item })}
                    >
                      替换为新在岗公共 Bot
                    </button>
                  ) : (
                    <Link
                      className="text-link hover:underline"
                      to={
                        "/w/space/ai-org/" +
                        encodeURIComponent(space) +
                        "?" +
                        new URLSearchParams({ source: item.publicBotId })
                      }
                    >
                      查看汇流台账
                    </Link>
                  )}
                  <button
                    className="text-muted-foreground hover:underline"
                    type="button"
                    onClick={() => start({ mode: "unlink", item })}
                  >
                    解除引用
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
