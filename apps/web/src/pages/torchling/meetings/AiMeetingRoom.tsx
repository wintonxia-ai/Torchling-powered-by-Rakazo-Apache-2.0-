import { Button, Field, FieldLabel, Input, Textarea } from "@rakazo/ui-web";
import { ChevronLeft, LockKeyhole, Pause, Play } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { meetingRate, yuan } from "../../../../../../packages/contracts/src/ai-meetings/currency";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import type { Detail, Scope, Seat } from "./client";
import { roles, status, titles, useMeetingSave } from "./client";

const tabs = ["议程与成员", "会议发言", "决议与证据"] as const;
const implementation: Record<string, string> = {
  open: "进行中",
  returned: "已退回",
  submitted: "待验收",
  accepted: "已验收",
  closed: "已结束",
  canceled: "已取消",
  completed: "已完成",
};
const pauses: Record<string, string> = {
  no_eligible_member: "没有可继续发言的成员",
  cost_limit: "已达费用上限或无法核定费用，已停止调用",
  round_limit: "轮次已结束，请确认结论",
  manual: "主持人已暂停会议",
  dispatch_failed: "本轮中断，已保留发言",
  member_removed: "成员变更，已暂停会议",
};
function seatName(p: Seat) {
  return p.name;
}
type Props = {
  data: Detail;
  scope: Scope;
  back: string | (() => void);
  ledger: ReactNode;
  refresh: () => void;
};
export function AiMeetingRoom({ data, scope, back, ledger, refresh }: Props) {
  const { meeting: m, entries, participants } = data;
  const [tab, setTab] = useState<number>(1);
  const [citation, cite] = useState("");
  const [note, write] = useState(""),
    [question, ask] = useState("");
  const me = participants.find(
    (p) =>
      p.participant_kind === "user" && p.participant_id === scope.uid && p.status !== "removed",
  );
  const canWrite = !!me && me.role !== "observer",
    manage = canWrite && [m.host_user_id, m.decision_owner_user_id].includes(scope.uid);
  const running = m.status === "running",
    active = running || m.status === "paused",
    round = m.current_round,
    minutes = m.minutes_jsonb;
  const path = `/${m.meeting_id}`,
    expectedVersion = m.version;
  const [confirmation, setConfirmation] = useState<{ version: number; participant?: Seat }>();
  const save = useMeetingSave(scope, () => {
    setConfirmation(undefined);
    refresh();
  });
  const post = useMeetingSave(scope, () => {
    write("");
    cite("");
    refresh();
  });
  const turn = useMeetingSave(scope, () => {
    ask("");
    refresh();
  });
  const control = (action: string, payload?: unknown) =>
    save.run({ path: `${path}/control`, body: { expectedVersion, action, payload } });
  const panel = (n: number) =>
    "min-h-0 min-w-0 space-y-4 overflow-y-auto p-4 xl:block xl:p-5 " +
    (tab === n ? "block" : "hidden");
  const sealed = m.unsealed_round < round && round === 1;
  const bots = participants.filter(
    (p) => p.participant_kind === "bot" && p.role !== "observer" && p.status !== "removed",
  );
  const closed = m.status === "closed";
  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-body-sm text-foreground wrap-anywhere">
      <header className="space-y-3 border-b p-4 xl:px-6">
        <div className="flex flex-wrap items-center gap-3">
          {typeof back === "function" ? (
            <button
              type="button"
              className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
              onClick={back}
            >
              <ChevronLeft className="size-4" />
              返回圆桌列表
            </button>
          ) : (
            <Link
              className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
              to={back}
            >
              <ChevronLeft className="size-4" />
              会议与决议
            </Link>
          )}
          <span className="rounded-md bg-muted px-2 py-1">{titles[m.template_kind]}</span>
          <span>{status[m.status]}</span>
          <Button variant="ghost" size="sm" className="ms-auto" onClick={refresh}>
            刷新
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-heading2 font-semibold">{m.title}</h1>
          {manage && (
            <div className="flex flex-wrap gap-2">
              {m.status === "draft" &&
                (["autonomous", "interactive"] as const).map((mode) => (
                  <Button
                    key={mode}
                    variant={mode === "autonomous" ? "default" : "outline"}
                    disabled={save.pending}
                    onClick={() =>
                      save.run({ path: `${path}/start`, body: { expectedVersion, mode } })
                    }
                  >
                    {mode === "autonomous" ? "自主开会" : "逐轮主持"}
                  </Button>
                ))}
              {running && (
                <Button variant="outline" disabled={save.pending} onClick={() => control("pause")}>
                  <Pause />
                  暂停
                </Button>
              )}
              {running && m.mode === "interactive" && bots.every((p) => p.status !== "pending") && (
                <Button disabled={save.pending} onClick={() => control("unseal_round")}>
                  {sealed ? "揭晓本轮" : "完成本轮"}
                </Button>
              )}
              {m.pause_state && !["round_limit", "cost_limit"].includes(m.pause_state) && (
                <Button variant="outline" disabled={save.pending} onClick={() => control("resume")}>
                  <Play />
                  继续
                </Button>
              )}
              {active && (
                <Button
                  variant="destructive-secondary"
                  disabled={save.pending}
                  onClick={() => setConfirmation({ version: expectedVersion })}
                >
                  结束会议
                </Button>
              )}
              {m.minutes_status === "failed" && (
                <Button disabled={save.pending} onClick={() => control("retry_minutes")}>
                  重试纪要
                </Button>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-muted-foreground tabular-nums">
          <span>
            第 {round} / {m.max_rounds} 轮
          </span>
          <span>
            已耗 {yuan(m.spent_cost_micros, data.rate ?? meetingRate)} /{" "}
            {yuan(m.max_cost_micros, data.rate ?? meetingRate)}（人民币估算）
          </span>
          <span>{m.advisory_only ? "只给建议，不立项" : "需人工拍板"}</span>
        </div>
        {m.pause_state && (
          <p role="status" className="rounded-lg bg-muted px-3 py-2">
            {pauses[m.pause_state]}
          </p>
        )}
        {m.version_stale && (
          <p role="alert" className="text-warning">
            文档已更新，结论仅适用于原版本。请重新评审。
          </p>
        )}
      </header>
      <nav className="flex flex-wrap justify-evenly gap-1 border-b py-2 xl:hidden">
        {tabs.map((t, i) => (
          <Button
            size="sm"
            variant={i === tab ? "secondary" : "ghost"}
            key={t}
            onClick={() => setTab(i)}
            aria-pressed={tab === i}
          >
            {t}
          </Button>
        ))}
      </nav>
      <div className="grid min-h-0 flex-1 grid-cols-1 xl:grid-cols-[minmax(13rem,1fr)_minmax(0,2.5fr)_minmax(17rem,1.4fr)] xl:divide-x">
        <aside className={panel(0)}>
          <h2 className="font-semibold">议程</h2>
          <ol className="space-y-2 text-muted-foreground">
            {(m.template_kind === "blind_vote"
              ? ["独立投票", "开票核对"]
              : m.template_kind === "expert_panel"
                ? ["独立论证", "对比观点", "保留分歧"]
                : ["独立封存", "交替质询", "核对反证"]
            ).map((step, i) => (
              <li
                key={step}
                className={i === Math.min(m.unsealed_round, 2) ? "font-medium text-foreground" : ""}
              >
                {i + 1}　{step}
              </li>
            ))}
          </ol>
          <h2 className="border-t pt-4 font-semibold">参会成员 · {participants.length}</h2>
          {participants.map((p) => (
            <div
              key={p.participant_kind + p.participant_id}
              className="flex items-start justify-between gap-2"
            >
              <div>
                <span className="font-medium">{seatName(p)}</span>
                <p className="text-caption text-muted-foreground">
                  {p.participant_kind === "user" && p.participant_id === m.decision_owner_user_id
                    ? "决策人"
                    : roles[p.role]}
                </p>
              </div>
              {p.participant_kind === "bot" && (
                <span className="text-caption text-muted-foreground">{status[p.status]}</span>
              )}
              {manage &&
                !closed &&
                p.status !== "removed" &&
                ![m.host_user_id, m.decision_owner_user_id].includes(p.participant_id) && (
                  <details>
                    <summary aria-label={`管理${p.name}`}>管理</summary>
                    <Button
                      variant="destructive-secondary"
                      size="sm"
                      disabled={save.pending}
                      onClick={() => setConfirmation({ version: expectedVersion, participant: p })}
                    >
                      移除
                    </Button>
                  </details>
                )}
            </div>
          ))}
        </aside>
        <section className={panel(1)}>
          <h2 className="font-semibold">会议发言</h2>
          {sealed && (
            <div className="flex items-center gap-2 rounded-lg bg-muted p-3">
              <LockKeyhole className="size-4 shrink-0" />
              独立封存中 · {bots.filter((p) => p.status === "submitted").length} / {bots.length}{" "}
              已提交
            </div>
          )}
          {entries.map((e) => (
            <article key={e.entry_id} className="rounded-xl border bg-card px-4 py-3">
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <strong>
                  {participants.find(
                    (p) => p.participant_id === e.author_id && p.participant_kind === e.author_kind,
                  )?.name ?? "参会者"}
                </strong>
                <span className="text-caption text-muted-foreground">第 {e.round_no} 轮</span>
              </div>
              <p className="whitespace-pre-wrap leading-relaxed">{e.body_text}</p>
            </article>
          ))}
          {!entries.length && !sealed && <p className="text-muted-foreground">暂无公开发言</p>}
          {canWrite && active && (
            <Field>
              <FieldLabel>补充证据或质询</FieldLabel>
              <Textarea
                value={note}
                maxLength={6000}
                onChange={(e) => write(e.target.value)}
                placeholder="写下你要补充的事实、出处或问题"
              />
              <Input
                aria-label="证据出处"
                value={citation}
                onChange={(e) => cite(e.target.value)}
                maxLength={120}
                placeholder="证据出处（选填）"
              />
              <Button
                disabled={!note.trim() || post.pending}
                className="self-end"
                onClick={() =>
                  post.run({
                    path: `${path}/entries`,
                    body: {
                      roundNo: round,
                      entryKind: citation.trim() ? "evidence_note" : "human_intervention",
                      sourceLabel: citation.trim() || undefined,
                      bodyText: note,
                    },
                  })
                }
              >
                提交发言
              </Button>
            </Field>
          )}
        </section>
        <aside className={panel(2)}>
          <h2 className="font-semibold">结论与分歧</h2>
          {minutes ? (
            <>
              <p className="leading-relaxed">{minutes.summary}</p>
              {minutes.dissent.length > 0 && (
                <details open>
                  <summary className="font-medium">保留意见 · {minutes.dissent.length}</summary>
                  {minutes.dissent.map((item, i) => (
                    <p key={item + i} className="mt-2 border-s-2 ps-3">
                      {item}
                    </p>
                  ))}
                </details>
              )}
              {minutes.gaps.map((g) => (
                <p className="text-warning" key={g}>
                  {g}
                </p>
              ))}
            </>
          ) : (
            <p className="text-muted-foreground">
              {m.minutes_status === "failed" ? "纪要生成失败，已保留发言" : "闭会后生成纪要"}
            </p>
          )}
          {data.evidenceSummary.length > 0 && (
            <div className="space-y-2 border-t pt-4">
              <h3 className="font-medium">证据来源</h3>
              {data.evidenceSummary.map((e) => (
                <details key={JSON.stringify([e.sourceId, e.version, e.excerptSha256])}>
                  <summary>
                    {e.label} · V{e.version}
                  </summary>
                  <p>{e.snippet}</p>
                </details>
              ))}
            </div>
          )}
          {ledger}
          {m.linked_work_id && (
            <p className="border-t pt-3 text-muted-foreground">
              关联工单 · {implementation[m.implementation_state ?? ""] ?? "请查看工单"}
            </p>
          )}
          {manage && closed && !m.advisory_only && !m.version_stale && minutes && (
            <Field>
              <FieldLabel>待拍板事项</FieldLabel>
              <Textarea value={question} maxLength={140} onChange={(e) => ask(e.target.value)} />
              <Button
                disabled={!question.trim() || turn.pending}
                onClick={() =>
                  turn.run({
                    path: `${path}/decisions/${data.decisions.length + 1}/escalate`,
                    body: {
                      expectedVersion,
                      targetUserId: m.decision_owner_user_id,
                      question,
                      context: "请在会议室核对原始证据与保留意见，再决定是否批准。",
                      options: [
                        { label: "批准", summary: "同意此项决议" },
                        { label: "驳回", summary: "退回并保留分歧" },
                      ],
                      recommendedIndex: 1,
                    },
                  })
                }
              >
                转入「需要我决策」
              </Button>
            </Field>
          )}
        </aside>
      </div>
      {manage && !closed && confirmation && confirmation.version === expectedVersion && (
        <ConfirmDialog
          title={confirmation.participant ? "移除参会人？" : "结束会议？"}
          description={
            confirmation.participant
              ? `移除后，「${confirmation.participant.name}」将无法继续参与本场会议。`
              : `结束「${m.title}」后，所有参会人都将无法继续发言。`
          }
          confirmLabel={confirmation.participant ? "确认移除" : "确认结束"}
          variant="destructive"
          busy={save.pending}
          onCancel={() => setConfirmation(undefined)}
          onConfirm={() => {
            const p = confirmation.participant;
            if (p)
              control("remove_participant", {
                participantId: p.participant_id,
                participantKind: p.participant_kind,
              });
            else control("close");
          }}
        />
      )}
    </main>
  );
}
