import { Button, Field, FieldGroup, FieldLabel, Input, OptionSelect } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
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
  return (
    <section className="max-h-[50vh] shrink-0 overflow-auto border-b bg-card px-4 py-2 text-body-sm">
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
          {open ? "收起" : "发起 AI 会议"}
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
    [cost, setCost] = useState(""),
    [selected, select] = useState<string[]>([]),
    [work, link] = useState("");
  const inspect = useMeetingSave<Preflight>(scope, (p) => {
    setPreview(p);
    select(p.suggestedParticipants.slice(0, 2).map((b) => b.id));
  });
  const save = useMeetingSave<{ meeting: Meeting }>(scope, done);
  const source = { sourceHostKind: anchor.kind, sourceThreadId: anchor.thread, templateKind: kind };
  const tasks = useQuery({
    queryKey: ["meeting-orders", scope.uid, scope.space],
    enabled: !!preview,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) =>
      scheduleBlocks(
        await fetchWorkItems(scope.uid, undefined, undefined, "UTC", signal, scope.space),
      ).filter((t) => t.objectType === "task" && t.spaceId === scope.space),
  });
  const ready = !preview?.similarDecisions.length || !!reconsider;
  return (
    <div className="mx-auto max-w-2xl py-3">
      <FieldGroup>
        <Field>
          <FieldLabel>议题</FieldLabel>
          <Input
            maxLength={140}
            value={title}
            onChange={(e) => {
              name(e.target.value);
              setPreview(undefined);
              review(undefined);
            }}
          />
        </Field>
        <Field>
          <FieldLabel>会议模板</FieldLabel>
          <OptionSelect
            value={kind}
            onValueChange={(v) => choose(v as Template)}
            options={Object.entries(titles).map(([value, label]) => ({ value, label }))}
          />
        </Field>
        {!preview ? (
          <Button
            disabled={inspect.pending || !title.trim()}
            onClick={() =>
              inspect.run({
                path: "/preflight",
                body: { ...source, spaceId: scope.space, topic: title },
              })
            }
          >
            会前检查
          </Button>
        ) : (
          <>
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
              <>
                <Field>
                  <FieldLabel>
                    选择 2 至 5 位成员{kind === "red_blue_review" ? "，首选为红方，其余为蓝方" : ""}
                  </FieldLabel>
                  <div className="flex flex-wrap gap-2">
                    {preview.suggestedParticipants.map((b) => (
                      <Button
                        key={b.id}
                        size="sm"
                        variant={selected.includes(b.id) ? "secondary" : "outline"}
                        aria-pressed={selected.includes(b.id)}
                        disabled={!selected.includes(b.id) && selected.length >= 5}
                        onClick={() =>
                          select(
                            selected.includes(b.id)
                              ? selected.filter((v) => v !== b.id)
                              : [...selected, b.id],
                          )
                        }
                      >
                        {selected.includes(b.id) ? "✓ " : ""}
                        {b.name}
                      </Button>
                    ))}
                  </div>
                </Field>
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
                <Field>
                  <FieldLabel>落实方式</FieldLabel>
                  <OptionSelect
                    value={work || "advice"}
                    onValueChange={(v) => link(v === "advice" ? "" : v)}
                    options={[
                      { value: "advice", label: "只给建议，不立项" },
                      ...Array.from(
                        new Map(
                          tasks.data?.map((t) => [
                            t.objectId,
                            { value: t.objectId, label: `提交拍板 · ${t.title}` },
                          ]),
                        ).values(),
                      ),
                    ]}
                  />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field>
                    <FieldLabel>轮次上限</FieldLabel>
                    <Input
                      type="number"
                      min={1}
                      max={3}
                      value={rounds}
                      onChange={(e) => setRounds(Number(e.target.value))}
                    />
                  </Field>
                  <Field>
                    <FieldLabel>费用上限（美元）</FieldLabel>
                    <Input
                      type="number"
                      min={0.000001}
                      step={0.01}
                      value={cost}
                      onChange={(e) => setCost(e.target.value)}
                    />
                  </Field>
                </div>
                <p className="text-muted-foreground">
                  {estimate(preview.estimatedCostMicros)}
                  {kind === "blind_vote" ? " · 赞成须过半，票数仅作建议" : ""}
                </p>
                <Button
                  disabled={
                    save.pending ||
                    selected.length < 2 ||
                    !Number.isInteger(rounds) ||
                    rounds < 1 ||
                    rounds > 3 ||
                    Number(cost) <= 0
                  }
                  onClick={() =>
                    save.run({
                      path: "",
                      body: {
                        ...source,
                        title,
                        advisoryOnly: !work,
                        linkedWorkId: work || undefined,
                        sourceMessageId: anchor.message,
                        decisionOwnerUserId: owner,
                        maxRounds: rounds,
                        maxCostMicros: Math.round(Number(cost) * 1e6),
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
              </>
            )}
          </>
        )}
      </FieldGroup>
    </div>
  );
}
