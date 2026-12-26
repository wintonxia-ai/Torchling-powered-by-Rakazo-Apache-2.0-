import { Button, Field, FieldGroup, FieldLabel, Input, OptionSelect } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { capMicros, yuan } from "../../../../../../packages/contracts/src/ai-meetings/currency";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { authorizedList } from "../../../shell-v3/navigation-cache";
import { scheduleBlocks } from "../connected/model";
import { fetchWorkItems } from "../connected/wave5/schedule-work-api";
import type { Listing, Meeting, Preflight, Scope, Template } from "./client";
import { center, estimate, room, status, titles, useMeetingSave, useMeetings } from "./client";

type Anchor = { thread: string; message: string; kind: "service_message" | "workbench" };
export function ThreadMeetingCard({
  scope,
  thread,
  message,
  bot,
}: {
  scope: Scope;
  thread?: string;
  message?: string;
  bot?: string;
}) {
  const read = useMeetings<Listing>(
    scope,
    "?" +
      new URLSearchParams({
        ...(bot ? { sourceBotId: bot } : { sourceThreadId: thread ?? "" }),
        limit: "1",
      }),
  );
  if (!read.data || read.isError) return null;
  const anchor = bot ? read.data.anchor : thread && message ? { thread, message } : null;
  if (!anchor) return null;
  return (
    <MeetingPreFlightCard
      key={anchor.thread}
      scope={scope}
      anchor={{ ...anchor, kind: bot ? "service_message" : "workbench" }}
      meeting={read.data.items[0]}
    />
  );
}

export function MeetingPreFlightCard({
  scope,
  anchor,
  meeting,
}: {
  scope: Scope;
  anchor: Anchor;
  meeting?: Meeting;
}) {
  const [open, setOpen] = useState(false);
  if (anchor.thread === "meeting-center")
    return (
      <>
        <Button onClick={() => setOpen(true)}>发起 AI 评审会</Button>
        {open && <Planner scope={scope} anchor={anchor} done={() => setOpen(false)} />}
      </>
    );
  return (
    <section className="shrink-0 border-b bg-card px-4 py-2 text-body-sm">
      <div className="flex flex-wrap items-center gap-2">
        {meeting && (
          <>
            <span className="truncate font-medium">{meeting.title}</span>
            <span className="text-muted-foreground">
              {status[meeting.status]} · 第 {meeting.current_round}/{meeting.max_rounds} 轮
            </span>
            <Link className="underline" to={room(meeting)}>
              进入会议室
            </Link>
          </>
        )}
        <Button size="sm" variant="ghost" className="ms-auto" onClick={() => setOpen(!open)}>
          发起 AI 评审会
        </Button>
      </div>
      {meeting?.status === "running" && (
        <progress
          aria-label="会议进度"
          className="w-full accent-primary"
          max={meeting.max_rounds}
          value={meeting.unsealed_round}
        />
      )}
      {meeting?.minutes_jsonb && (
        <div className="wrap-anywhere">
          <p className="line-clamp-2">{meeting.minutes_jsonb.summary}</p>
          {meeting.minutes_jsonb.dissent.length > 0 && (
            <details>
              <summary>少数意见</summary>
              {meeting.minutes_jsonb.dissent.map((t, i) => (
                <p key={t + i}>{t}</p>
              ))}
            </details>
          )}
        </div>
      )}
      {open && <Planner scope={scope} anchor={anchor} done={() => setOpen(false)} />}
    </section>
  );
}

function Planner({ scope, anchor, done }: { scope: Scope; anchor: Anchor; done: () => void }) {
  const [owner, assign] = useState(scope.uid);
  const [title, name] = useState(""),
    [kind, choose] = useState<Template>("expert_panel");
  const [preview, setPreview] = useState<Preflight>(),
    [reconsider, review] = useState<string>();
  const [rounds, setRounds] = useState(2),
    [cost, setCost] = useState("5.00"),
    [selected, select] = useState<string[]>([]),
    [work, link] = useState("");
  const navigate = useNavigate();
  const inspect = useMeetingSave<Preflight>(scope, (p) => {
    setPreview(p);
    select(p.suggestedParticipants.slice(0, 2).map((b) => b.id));
  });
  const save = useMeetingSave<{ meeting: Meeting }>(scope, ({ meeting }) => {
    done();
    navigate(room(meeting));
  });
  const standalone = anchor.thread === "meeting-center";
  const source = {
    sourceHostKind: anchor.kind,
    sourceThreadId: anchor.thread,
    sourceMessageId: anchor.message,
    templateKind: kind,
    linkedWorkId: work || undefined,
  };
  const tasks = useQuery({
    queryKey: ["meeting-orders", scope.uid, scope.space],
    enabled: !standalone,
    ...authorizedList,
    queryFn: async ({ signal }) =>
      scheduleBlocks(
        await fetchWorkItems(scope.uid, undefined, undefined, "UTC", signal, scope.space),
      ).filter(
        (t) => t.objectType === "task" && t.spaceId === scope.space && t.code !== "同事任务",
      ),
  });
  const ready = !preview?.similarDecisions.length || !!reconsider;
  const busy = inspect.pending || save.pending;
  const [whole, fraction = ""] = cost.split(".");
  const fen = /^\d+(?:\.\d{1,2})?$/.test(cost) ? Number(whole + fraction.padEnd(2, "0")) : 0;
  const invalid = fen < 1 || fen > 1_000_000_000;
  const reset = () => {
    setPreview(undefined);
    review(undefined);
  };
  return (
    <TorchlingModal
      title="发起 AI 评审会"
      onClose={done}
      busy={busy}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={done}>
            取消
          </Button>
          {preview ? (
            <Button
              disabled={
                busy ||
                !ready ||
                selected.length < 2 ||
                invalid ||
                !Number.isInteger(rounds) ||
                rounds < 1 ||
                rounds > 3
              }
              onClick={() =>
                save.run({
                  path: "",
                  body: {
                    ...source,
                    title,
                    advisoryOnly: !work,
                    decisionOwnerUserId: owner,
                    maxRounds: kind === "blind_vote" ? 1 : rounds,
                    maxCostFen: fen,
                    rateVersion: preview.rate.version,
                    reconsiderId: reconsider,
                    voteThreshold:
                      kind === "blind_vote" ? Math.floor(selected.length / 2) + 1 : undefined,
                    participants: selected.map((participantId, i) => ({
                      participantKind: "bot",
                      participantId,
                      role:
                        kind === "blind_vote"
                          ? "voter"
                          : kind === "red_blue_review"
                            ? i
                              ? "challenger"
                              : "proposer"
                            : "expert",
                    })),
                  },
                })
              }
            >
              确认创建
            </Button>
          ) : (
            <Button
              disabled={busy || !title.trim()}
              onClick={() =>
                inspect.run({
                  path: "/preflight",
                  body: { ...source, spaceId: scope.space, topic: title },
                })
              }
            >
              会前检查
            </Button>
          )}
        </>
      }
    >
      <FieldGroup className="shrink-0 gap-4">
        <p className="text-body-sm text-muted-foreground">多助手书面圆桌，无实时音视频</p>
        <Field>
          <FieldLabel>议题</FieldLabel>
          <Input
            aria-label="议题"
            disabled={busy}
            maxLength={140}
            value={title}
            onChange={(e) => {
              name(e.target.value);
              reset();
            }}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel>会议模板</FieldLabel>
            <OptionSelect
              disabled={busy}
              value={kind}
              onValueChange={(v) => {
                choose(v as Template);
                reset();
              }}
              options={Object.entries(titles).map(([value, label]) => ({ value, label }))}
            />
          </Field>
          {preview && (
            <Field>
              <FieldLabel>决策人</FieldLabel>
              <OptionSelect
                value={owner}
                onValueChange={assign}
                options={preview.eligibleOwners.map((u) => ({
                  value: u.id,
                  label: u.id === scope.uid ? "我本人" : u.name,
                }))}
              />
            </Field>
          )}
        </div>
        {!standalone && (
          <Field>
            <FieldLabel>落实方式</FieldLabel>
            <OptionSelect
              disabled={busy}
              value={work || "advice"}
              onValueChange={(v) => {
                link(v === "advice" ? "" : v);
                reset();
              }}
              options={[
                { value: "advice", label: "只给建议，不立项" },
                ...Array.from(
                  new Map(
                    tasks.data?.map((t) => [
                      t.objectId,
                      { value: t.objectId, label: "提交拍板 · " + t.title },
                    ]),
                  ).values(),
                ),
              ]}
            />
          </Field>
        )}
        {preview && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field className="min-w-0">
                <FieldLabel>轮次上限</FieldLabel>
                <Input
                  aria-label="轮次上限"
                  type="number"
                  min={1}
                  max={3}
                  disabled={kind === "blind_vote"}
                  value={kind === "blind_vote" ? 1 : rounds}
                  onChange={(e) => setRounds(Number(e.target.value))}
                />
              </Field>
              <Field className="min-w-0">
                <FieldLabel>费用上限（¥）</FieldLabel>
                <Input
                  aria-label="费用上限（¥）"
                  type="number"
                  min={0.01}
                  step={0.01}
                  value={cost}
                  onChange={(e) => setCost(e.target.value)}
                />
              </Field>
            </div>
            <p className="text-body-sm text-muted-foreground">
              人民币估算 · 每计费单位 ¥{(preview.rate.fenPerUnit / 100).toFixed(2)}，限额向下取整
              {!invalid && "至 " + yuan(capMicros(fen, preview.rate), preview.rate)}
              {preview.estimatedCostMicros !== null &&
                "，预计 " + estimate(preview.estimatedCostMicros, preview.rate)}
              {kind === "blind_vote" ? " · 单轮过半通过，仅供参考" : ""}
            </p>
            {invalid && <p role="alert">请输入 ¥0.01 到 ¥10000000，最多两位小数。</p>}
            {preview.warnings.map((w) => (
              <p key={w} role="status">
                {w}
              </p>
            ))}
            {preview.suggestedParticipants.length < 2 && (
              <p className="text-muted-foreground">
                当前对话可用参会人不足 2 位，请先在具备多成员的空间或组织中发起
              </p>
            )}
            {preview.similarDecisions.map((d) => (
              <div key={d.meeting_decision_id} className="space-y-2 rounded-xl border p-3">
                <p>{d.summary}</p>
                <Link
                  className="underline"
                  to={
                    center +
                    "/" +
                    d.meeting_id +
                    "?" +
                    new URLSearchParams({ spaceId: scope.space })
                  }
                >
                  查看结果
                </Link>
                {d.status !== "pending_approval" && (
                  <Button variant="ghost" onClick={() => review(d.meeting_decision_id)}>
                    发起复议
                  </Button>
                )}
              </div>
            ))}
            {ready && (
              <Field>
                <FieldLabel>
                  选择 2 至 5 位成员 · 已选 {selected.length}
                  {kind === "red_blue_review" ? "，首选为红方，其余为蓝方" : ""}
                </FieldLabel>
                <div className="flex flex-wrap gap-2">
                  {preview.suggestedParticipants.map((b) => {
                    const active = selected.includes(b.id);
                    return (
                      <Button
                        key={b.id}
                        size="sm"
                        variant={active ? "secondary" : "outline"}
                        aria-pressed={active}
                        className="max-w-full"
                        disabled={busy || (!active && selected.length >= 5)}
                        onClick={() =>
                          select(active ? selected.filter((v) => v !== b.id) : [...selected, b.id])
                        }
                      >
                        <span className="truncate">
                          {active ? "✓ " : ""}
                          {b.name} · {b.kind}
                        </span>
                      </Button>
                    );
                  })}
                </div>
              </Field>
            )}
          </>
        )}
      </FieldGroup>
    </TorchlingModal>
  );
}
