import { useLingui } from "@lingui/react/macro";
import { Button, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import { useEffect, useState } from "react";
import { Notice } from "../../../../components/Notice";
import { TerminalReviewError } from "../../devices/local-orca-api";
import { HarnessControls } from "../../permissions/GrokOrgPermissionsPanel";
import type { ExecState } from "../types";
import type { View } from "./execution-api";
import { execution } from "./execution-api";

function formatArtifact(f: NonNullable<View["outbox"]>["artifacts"][number]) {
  const kind = { added: "新增", modified: "修改", deleted: "删除，以下为删除前信息" };
  return `${kind[f.change]} ${f.path}，${f.bytes} B，SHA-256 ${f.sha256}`;
}
export function ExecutionPath({
  execState,
  workId,
  spaceId,
  revision,
  state,
  onPrefillDelivery,
  onLocalRoute,
}: {
  execState: ExecState | null | undefined;
  workId?: string;
  spaceId?: string;
  revision?: number;
  state?: string;
  onLocalRoute?: (locked: boolean) => void;
  onPrefillDelivery?: (summary: string, evidence: string) => void;
}) {
  const { t } = useLingui();
  const [issue, setIssue] = useState<TerminalReviewError>();
  const [view, setView] = useState<View>(),
    [selected, setSelected] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!workId || !spaceId || !revision || (!execState && state !== "approved")) return;
    let active = true;
    setBusy(true);
    void execution(spaceId, workId, revision, "read")
      .then((record) => {
        if (active) setView(record);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "无法读取执行记录");
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [execState, revision, spaceId, state, workId]);
  const grant = view?.grants.find((g) => g.grantId === selected);
  const box = view?.outbox;
  const local = view?.route?.path === "orca_local" || !!box;
  const reviewed = state === "approved" && !!view;

  async function act(action: "read" | "dispatch" | "sync" | "cancel") {
    if (!workId || !spaceId || !revision || busy) return;
    setBusy(true);
    setError("");
    setIssue(undefined);
    try {
      if (action === "dispatch") onLocalRoute?.(true);
      const next = await execution(spaceId, workId, revision, action, grant);
      setView(next);
      onLocalRoute?.(
        next.route?.path === "orca_local" && next.outbox?.dispatchState !== "completed",
      );
    } catch (e) {
      if (e instanceof TerminalReviewError && e.workId === workId) setIssue(e);
      else setView(undefined);
      setError(e instanceof Error ? e.message : "结果待核实，请重新读取");
    } finally {
      setBusy(false);
    }
  }
  const review = issue?.workId === workId ? issue : undefined;
  const statusLabel =
    execState === "failed"
      ? t`执行失败`
      : execState === "conflict"
        ? t`交付冲突`
        : busy
          ? "正在读取执行记录"
          : error
            ? "本机执行条件待核实"
            : state === "approved"
              ? "工作单已验收"
              : execState
                ? "暂无本机执行记录"
                : t`执行宿主未开放`;
  return (
    <div className="mb-3 rounded-xl border p-4">
      <SectionHeading>{t`执行路径`}</SectionHeading>
      <dl className="mt-2 space-y-1.5 text-body-sm">
        <div className="flex gap-2">
          <dt className="w-24 shrink-0 text-muted-foreground">{t`支持路径`}</dt>
          <dd>{local ? "本机 Orca" : t`本机 Orca / 远程 Gateway`}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-24 shrink-0 text-muted-foreground">{t`本机状态`}</dt>
          <dd>
            {review
              ? review.status === "pending_approval"
                ? "待人工批准"
                : review.status === "rejected"
                  ? "已拒绝"
                  : review.message
              : reviewed
                ? local
                  ? "本机 Orca 已验收"
                  : "工作单已验收"
                : view
                  ? ((box &&
                      (
                        {
                          queued: "待核实",
                          dispatched: "已受理",
                          running: "运行中",
                          completed: state === "returned" ? "已退回" : "产物已核验，待同事验收",
                          failed: "执行失败",
                          cancelled: "已取消",
                        } as Record<string, string>
                      )[box.dispatchState]) ??
                    (view.route?.state === "unknown"
                      ? "待核实"
                      : view.route
                        ? "已锁定"
                        : "本机 Orca"))
                  : statusLabel}
          </dd>
        </div>
        {view?.leadBotName && (
          <div className="flex gap-2">
            <dt className="w-24 shrink-0 text-muted-foreground">主责炬灵 Bot</dt>
            <dd className="break-all">{view.leadBotName}</dd>
          </div>
        )}
        {view?.harness && (
          <div className="flex gap-2">
            <dt className="w-24 shrink-0 text-muted-foreground">执行目标</dt>
            <dd className="min-w-0 break-all">
              {view.harness.hostId === "local" ? "本机 Orca" : view.harness.hostId} →{" "}
              {view.harness.name} <span className="ms-2">绑定 v{view.harness.revision}</span>
              <p className="font-mono text-caption">{view.harness.id}</p>
            </dd>
          </div>
        )}
      </dl>
      {workId && (
        <div className="mt-3 space-y-3 text-body-sm">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              void act(
                box && ["dispatched", "running"].includes(box.dispatchState) ? "sync" : "read",
              )
            }
          >
            {box ? "刷新进度" : "检查本机执行条件"}
          </Button>
          {error && <Notice tone="warning">{error}</Notice>}
          {review?.status === "pending_approval" && (
            <HarnessControls botId={review.botId} attempt={review.attempt} />
          )}
          {view &&
            !box &&
            view.route?.state !== "unknown" &&
            (state === "open" || state === "returned") &&
            (view.grants.length ? (
              <>
                <OptionSelect
                  aria-label="执行项目"
                  placeholder="选择授权项目"
                  value={grant?.grantId ?? null}
                  onValueChange={setSelected}
                  options={view.grants.map((g) => ({
                    value: g.grantId,
                    label: `${g.device}， ${g.displayLabel}， ${g.target}`,
                  }))}
                />
                <p>
                  由主责 Bot 绑定的 Orca Bot 执行。在专属工作树处理不含敏感数据的任务，正文合计最多
                  16 KiB。宿主没有提供操作系统级隔离，远程 Gateway 关闭。
                </p>
                <Button disabled={busy || !grant} onClick={() => void act("dispatch")}>
                  锁定本机 Orca 路径并派发
                </Button>
              </>
            ) : (
              <p>{view.blocked ?? "请在能力中心完成本机配对和目录执行授权。"}</p>
            ))}
          {view?.route?.state === "active" &&
            (!box || ["running", "dispatched"].includes(box.dispatchState)) && (
              <Button variant="outline" disabled={busy} onClick={() => void act("cancel")}>
                取消执行
              </Button>
            )}
          {view?.receipts.map((r) => (
            <p key={r.eventSeq}>
              回执 {r.eventSeq}，{" "}
              {(
                {
                  dispatched: "已受理",
                  running: "运行中",
                  completed: "已完成",
                  cancelled: "已取消",
                  failed: "执行失败",
                } as Record<string, string>
              )[r.kind] ?? r.kind}{" "}
              {r.harness && ` ${r.harness.name} v${r.harness.revision}`}，{" "}
              {new Date(r.at).toLocaleString()}
            </p>
          ))}
          {box && (
            <div className="space-y-2 break-all">
              {box.dispatchState === "queued" ? (
                <Notice tone="warning">
                  路径已占用，尚未取得可信回执。请核对宿主运行状态，避免重复执行。
                </Notice>
              ) : (
                (box.localRunId || box.orcaSessionId) && (
                  <details>
                    <summary>运行详情</summary>
                    {box.localRunId && <p>本机运行号 {box.localRunId}</p>}
                    {box.orcaSessionId && (
                      <p>
                        {box.orcaSessionId.startsWith("restricted_session:")
                          ? "受限执行会话"
                          : "Orca 会话"}{" "}
                        {box.orcaSessionId}
                      </p>
                    )}
                  </details>
                )
              )}
              <p className="whitespace-pre-wrap">{box.summary}</p>
              <p>{box.outputExcerpt}</p>
              {box.artifacts.map((f) => (
                <p key={f.path}>{formatArtifact(f)}</p>
              ))}
              {(state === "open" || state === "returned") &&
                box.dispatchState === "completed" &&
                box.localRunId &&
                box.orcaSessionId &&
                onPrefillDelivery && (
                  <Button
                    disabled={busy}
                    onClick={() =>
                      onPrefillDelivery(
                        box.summary,
                        [
                          `本机运行号 ${box.localRunId}`,
                          `Orca 会话 ${box.orcaSessionId}`,
                          box.outputExcerpt,
                          ...box.artifacts.map(formatArtifact),
                        ].join("\n"),
                      )
                    }
                  >
                    带入本机执行证据提交人工验收
                  </Button>
                )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
