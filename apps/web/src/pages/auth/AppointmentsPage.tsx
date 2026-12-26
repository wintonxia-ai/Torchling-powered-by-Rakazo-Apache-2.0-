import { useNow } from "@rakazo/chat-ui/hooks";
import { IDENTITY_CONFIRMATION_REQUIRED } from "@rakazo/contracts";
import { Badge, Button, Card, Empty, Input, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rakazo/ui-web/components/ui/table";
import type { FormEvent } from "react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { z } from "zod";
import { useIdentityConfirmation } from "../../components/account/ConfirmIdentityDialog";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Notice } from "../../components/Notice";
import { rpc, SPACE_SELECTED_EVENT, selectedSpaceId } from "../../lib/query/rpc";
import { useEventListener } from "../../lib/use-event-listener";

export const endpoint = "/api/v1/torchling/governance/appointments";
const catalog = z.object({
  subjects: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      version: z.number(),
      positionId: z.uuid().nullable(),
    }),
  ),
  positions: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      revision: z.number(),
      goal: z.string(),
      tasks: z.array(z.string()),
      operations: z.array(z.object({ resource: z.string(), tool: z.string(), action: z.string() })),
    }),
  ),
  pendingCount: z.number().int().nonnegative().optional(),
  canDecide: z.boolean().optional(),
  expiredCount: z.number().int().nonnegative().optional(),
  requests: z.array(
    z.object({
      id: z.uuid(),
      digest: z.string(),
      bot: z.string().nullable(),
      operation: z.enum(["appoint", "change", "retire"]),
      state: z.enum([
        "requested",
        "reviewed",
        "approved",
        "applied",
        "rejected",
        "withdrawn",
        "expired",
      ]),
      justification: z.string(),
      decisionReason: z.string().nullable().optional(),
      target: z.uuid().optional(),
      positionId: z.uuid().nullable().optional(),
      position: z.string().nullable(),
      revision: z.number().nullable(),
      validUntil: z.string(),
      expired: z.boolean().optional(),
    }),
  ),
  next: z.uuid().nullable(),
});
const operations = { appoint: "入编", change: "调岗", retire: "退出编制" };
const states = {
  requested: "待审批",
  reviewed: "待审批",
  approved: "历史申请已批准，待生效",
  applied: "已生效",
  rejected: "已拒绝",
  withdrawn: "已撤回",
  expired: "已过期",
};
type Appointment = z.infer<typeof catalog>["requests"][number];
export type QueueSummary = { pending: number; expired: number; more: boolean; failed?: boolean };
export function approvalError(code: unknown, fallback: string) {
  switch (code) {
    case "ORG_BINDING_MISSING":
      return "企业尚未绑定治理域，请联系部署管理员。";
    case "HUMAN_MEMBERSHIP_REQUIRED":
    case "HUMAN_REGISTRATION_REQUIRED":
      return "个人企业身份尚未登记或已停用，请联系管理员。";
    case "ADMIN_REQUIRED":
      return "需要企业管理员权限及共享空间审批资格。";
    case "CONFIRM_IDENTITY_REQUIRED":
      return "请重新确认本人身份。";
    case "PERSON_CONFLICT":
      return "申请人和受益人不能审批本次任命。";
    case "POST_CONFLICT":
      return "岗位状态已变化或正在处理，请刷新后核对。";
    default:
      return fallback;
  }
}

function openRequest(r: Appointment) {
  return r.state === "requested" || r.state === "reviewed" || r.state === "approved";
}
function expired(r: Appointment, now: number) {
  return (
    r.state === "expired" ||
    (openRequest(r) && (r.expired === true || !(Number(r.validUntil) * 1000 > now)))
  );
}
function canApprove(r: Appointment, now: number) {
  return openRequest(r) && !expired(r, now);
}
const field =
  "w-full rounded-xl border border-input bg-background px-3 py-2 text-body focus-visible:outline-2 focus-visible:outline-tone-jade";
export function headers(space: string | null): Record<string, string> {
  return space
    ? { "x-rakazo-space-id": space, "content-type": "application/json" }
    : { "content-type": "application/json" };
}
export function AppointmentsPage({
  embedded = false,
  historyOnly = false,
}: {
  embedded?: boolean;
  historyOnly?: boolean;
} = {}) {
  const fieldId = useId();
  const publicEntry = new URLSearchParams(window.location.search).get("scope") === "public";
  const [showApplication, setShowApplication] = useState(false);
  const [space, setSpace] = useState(
    () =>
      new URLSearchParams(window.location.search).get("space") ||
      (publicEntry ? null : selectedSpaceId()),
  );
  const changed = () => {
    if (!publicEntry) setSpace(selectedSpaceId());
  };
  useEventListener<EventTarget, string>(window, SPACE_SELECTED_EVENT, changed);
  useEventListener(window, "storage", changed);
  const [choices, setChoices] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    let current = true;
    rpc.spaces.list().then(
      ({ spaces }) => {
        if (!current) return;
        setChoices(spaces.map(({ id, name }) => ({ id, name })));
        if (publicEntry)
          setSpace((previous) => previous ?? spaces.find((s) => s.privateBotChats)?.id ?? null);
      },
      () => {
        if (current) setChoices([]);
      },
    );
    return () => {
      current = false;
    };
  }, [publicEntry]);
  return (
    <>
      {choices.length > 0 && (
        <div className={embedded ? "mb-4" : "mx-auto max-w-3xl px-5 pt-5"}>
          <label htmlFor={`${fieldId}-space`}>
            申请所在空间
            <OptionSelect
              id={`${fieldId}-space`}
              aria-label="申请所在空间"
              value={space}
              onValueChange={setSpace}
              options={choices.map(({ id, name }) => ({ value: id, label: name }))}
              placeholder="选择空间"
            />
          </label>
        </div>
      )}
      {publicEntry && !historyOnly && space && (
        <Button
          size="sm"
          variant="outline"
          className="mb-3"
          aria-expanded={showApplication}
          onClick={() => setShowApplication(!showApplication)}
        >
          {showApplication ? "收起申请表" : "新建岗位任命申请"}
        </Button>
      )}
      {publicEntry && !space ? (
        <p role="status">请选择可访问的公共空间</p>
      ) : (
        <AppointmentWorkspace
          key={space ?? ""}
          space={space}
          embedded={embedded}
          historyOnly={historyOnly || (publicEntry && !showApplication)}
        />
      )}
    </>
  );
}
export function AppointmentWorkspace({
  space,
  embedded,
  historyOnly,
  queue,
  reviewSpace,
  onSummary,
}: {
  space: string | null;
  embedded: boolean;
  historyOnly: boolean;
  reviewSpace?: string;
  queue?: "pending" | "processed";
  onSummary?: (space: string, summary: QueueSummary | null) => void;
}) {
  const fieldId = useId();
  const [reject, setReject] = useState<Appointment | null>(null);
  const [data, setData] = useState<z.infer<typeof catalog> | null>(null),
    [subject, setSubject] = useState(""),
    [mode, setMode] = useState(""),
    [position, setPosition] = useState(""),
    [reason, setReason] = useState(""),
    [deadline, setDeadline] = useState("");
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [sending, setSending] = useState(false),
    [loading, setLoading] = useState(false);
  const { withIdentityConfirmation, identityDialog } = useIdentityConfirmation();
  const readGeneration = useRef(0),
    locked = useRef(false);
  // Keep the same request ID if the POST succeeded but the response was lost.
  const intent = useRef<{ body: string; id: string } | null>(null);
  const load = useCallback(
    async (after?: string) => {
      const generation = ++readGeneration.current;
      setLoading(true);
      setError("");
      try {
        const query = new URLSearchParams();
        if (after) query.set("after", after);
        if (queue) query.set("queue", queue);
        const r = await fetch(`${endpoint}?${query}`, {
          headers: headers(reviewSpace ?? space),
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!r.ok) {
          const result = await r.json().catch(() => null);
          throw Error(
            approvalError(result?.code ?? result?.error, "暂时无法读取岗位申请，请重试。"),
          );
        }
        const page = catalog.parse(await r.json());
        if (generation === readGeneration.current)
          setData((old) =>
            after && old ? { ...page, requests: [...old.requests, ...page.requests] } : page,
          );
      } catch (e) {
        if (generation === readGeneration.current) {
          setData(null);
          setError(
            e instanceof Error && !(e instanceof TypeError) && !(e instanceof z.ZodError)
              ? e.message
              : "暂时无法读取岗位申请，请重试。",
          );
        }
      } finally {
        if (generation === readGeneration.current) setLoading(false);
      }
    },
    [space, queue, reviewSpace],
  );
  useEffect(() => {
    void load();
    return () => {
      readGeneration.current++;
    };
  }, [load]);
  const clock = useNow(data?.requests.some(openRequest) ? 1000 : null);
  const now = Math.max(clock, Date.now());
  const pending = data?.requests.filter((r) => canApprove(r, now)).length ?? 0;
  const outdated = data?.requests.filter((r) => expired(r, now)).length ?? 0;
  const more = !!data?.next;
  const readOnlyQueue = !!queue && data?.canDecide === false;
  useEffect(() => {
    if (!onSummary || !space) return;
    onSummary(
      space,
      loading
        ? null
        : data
          ? { pending, expired: outdated, more }
          : error
            ? { pending: 0, expired: 0, more: false, failed: true }
            : null,
    );
    return () => onSummary(space, null);
  }, [data, space, onSummary, pending, outdated, more, loading, error]);
  const chosen = data?.subjects.find((s) => s.id === subject);
  const op = chosen?.positionId ? (mode === "retire" ? "retire" : "change") : "appoint";
  const role = data?.positions.find((p) => p.id === position);
  async function decide(
    row: Appointment,
    action: "approve" | "reject" | "withdraw",
    reason?: string,
  ) {
    if (
      locked.current ||
      (readOnlyQueue && action !== "withdraw") ||
      !openRequest(row) ||
      (action === "approve" && !canApprove(row, Date.now()))
    )
      return;
    const { id, digest } = row;
    locked.current = true;
    setSending(true);
    setError("");
    setNotice("");
    try {
      const result = await withIdentityConfirmation(async () => {
        if (expired(row, Date.now()) || (action === "approve" && !canApprove(row, Date.now())))
          throw Error("申请已过期，请刷新后核对。");
        const r = await fetch(endpoint, {
          method: "POST",
          credentials: "same-origin",
          headers: headers(reviewSpace ?? space),
          body: JSON.stringify({ id, digest, action, reason }),
        });
        const receipt = await r.json();
        if (
          r.status === 403 &&
          (receipt.code === "CONFIRM_IDENTITY_REQUIRED" || receipt.error === "Confirm identity")
        )
          throw Object.assign(Error("请验证本人身份"), { code: IDENTITY_CONFIRMATION_REQUIRED });
        if (!r.ok)
          throw Error(
            approvalError(
              receipt.code ?? receipt.error,
              r.status === 409
                ? "申请状态已变化，请刷新后核对。"
                : "当前申请无法办理，请检查权限和申请期限。",
            ),
          );
        return receipt;
      });
      if (result) {
        setNotice(
          action === "approve"
            ? "已批准，任职台账已更新。"
            : action === "withdraw"
              ? "已撤回申请。"
              : "已拒绝申请。",
        );
        await load();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "办理失败。");
    } finally {
      locked.current = false;
      setSending(false);
    }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (locked.current || !chosen) return;
    const validUntil = Date.parse(deadline) / 1000;
    if (!Number.isSafeInteger(validUntil) || validUntil <= Date.now() / 1000) {
      setError("请选择未来的办理截止时间。");
      return;
    }
    if (!reason.trim() || (op !== "retire" && (!role || chosen.positionId === role.id))) {
      setError("请填写申请理由并选择目标岗位。");
      return;
    }
    const fields = {
      action: "request",
      operation: op,
      target: chosen.id,
      baseVersion: chosen.version,
      position: op === "retire" ? null : position,
      reason: reason.trim(),
      validUntil,
    };
    const body = JSON.stringify(fields);
    if (intent.current?.body !== body) intent.current = { body, id: crypto.randomUUID() };
    locked.current = true;
    setSending(true);
    setError("");
    setNotice("");
    try {
      const result = await fetch(endpoint, {
        method: "POST",
        headers: headers(reviewSpace ?? space),
        credentials: "same-origin",
        body: JSON.stringify({ ...fields, id: intent.current.id }),
      });
      const receipt = await result.json();
      if (!result.ok)
        throw Error(
          approvalError(
            receipt.code ?? receipt.error,
            result.status === 409 ? "编制或申请已经变化，请刷新后核对。" : "申请未受理，请重试。",
          ),
        );
      intent.current = null;
      setReason("");
      setNotice(`申请已受理，追踪号 ${receipt.traceId}`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "提交失败，请重试。");
    } finally {
      locked.current = false;
      setSending(false);
    }
  }
  return (
    <div className={embedded ? "min-w-0 space-y-5" : "mx-auto max-w-3xl space-y-6 px-5 py-6"}>
      {!embedded && (
        <>
          <Link to="/app" className="text-body-sm text-muted-foreground underline">
            返回工作空间
          </Link>
          <SectionHeading as="h2" aria-level={1} variant="heading">
            为已有公共 AI 申请岗位
          </SectionHeading>
        </>
      )}

      <Link className="text-link underline" to="/w/space/workspaces?section=bot&from=appointments">
        推荐我的 Bot 上公共岗
      </Link>
      {identityDialog}
      {reject && (
        <RejectDialog
          name={reject.bot ?? "公共岗位"}
          busy={sending}
          cancel={() => setReject(null)}
          confirm={(reason) => {
            setReject(null);
            void decide(reject, "reject", reason);
          }}
        />
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {notice && (
        <p
          role="status"
          className="sticky top-2 z-10 rounded-xl border border-success/30 bg-card px-4 py-3 text-success shadow-sm"
        >
          {notice}
        </p>
      )}
      {!historyOnly && data && data.subjects.length > 0 && (
        <form className="torch-card-elevated grid gap-5 p-5" onSubmit={submit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <label htmlFor={`${fieldId}-subject`}>
              公共 AI
              <OptionSelect
                id={`${fieldId}-subject`}
                aria-label="公共 AI"
                value={subject || null}
                onValueChange={(value) => {
                  setSubject(value);
                  setPosition("");
                  setMode("");
                }}
                options={data.subjects.map((s) => ({ value: s.id, label: s.name }))}
                required
                placeholder="选择 Bot"
              />
            </label>
            <label htmlFor={`${fieldId}-operation`}>
              申请事项
              <OptionSelect
                id={`${fieldId}-operation`}
                aria-label="申请事项"
                value={op}
                onValueChange={setMode}
                options={(chosen?.positionId
                  ? (["change", "retire"] as const)
                  : (["appoint"] as const)
                ).map((value) => ({ value, label: operations[value] }))}
              />
            </label>
          </div>
          {op !== "retire" && (
            <label htmlFor={`${fieldId}-position`}>
              目标岗位
              <OptionSelect
                id={`${fieldId}-position`}
                aria-label="目标岗位"
                value={position || null}
                onValueChange={setPosition}
                options={data.positions
                  .filter((p) => p.id !== chosen?.positionId)
                  .map((p) => ({ value: p.id, label: `${p.name} V${p.revision}` }))}
                required
                placeholder="选择岗位版本"
              />
            </label>
          )}
          {role && op !== "retire" && (
            <div className="text-body-sm text-muted-foreground">
              <p>{role.goal}</p>
              <p>
                允许任务<span className="ms-2 text-muted-foreground">{role.tasks.join("、")}</span>
              </p>
              {role.operations.map((v) => (
                <div key={JSON.stringify(v)}>
                  {v.resource} / {v.tool} / {v.action}
                </div>
              ))}
            </div>
          )}
          <label htmlFor="appointment-deadline">
            办理截止时间（本机时间）
            <Input
              id="appointment-deadline"
              type="datetime-local"
              required
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
            />
          </label>
          <label>
            申请理由
            <textarea
              required
              maxLength={500}
              className={field}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <Button type="submit" disabled={sending} className="justify-self-start">
            {sending ? "正在提交" : "提交申请"}
          </Button>
        </form>
      )}
      {!historyOnly && data && !data.subjects.length && (
        <Empty>当前空间没有可申请的公共 AI。</Empty>
      )}
      <Card className="min-w-0 gap-4 p-4 sm:p-5" aria-label={queue ? "公共岗位任命" : "我的申请"}>
        <div className="flex flex-wrap items-center justify-between gap-y-2">
          <SectionHeading as="h2" variant="heading">
            {queue ? "公共岗位任命" : "我的申请"}
          </SectionHeading>
          {data && queue === "pending" && (
            <div className="me-auto ms-3 flex flex-wrap items-center gap-2">
              <Badge variant="warning">
                {more ? "已加载待审批" : "待审批"} {pending}
              </Badge>
              <Badge variant="secondary">已过期 {outdated}</Badge>
              {more && data.pendingCount != null && data.expiredCount != null && (
                <span className="text-label text-muted-foreground">
                  共 {data.pendingCount + data.expiredCount} 条记录
                </span>
              )}
            </div>
          )}
          <Button variant="ghost" disabled={loading || sending} onClick={() => void load()}>
            {loading ? "读取中" : error && !data ? "重试" : "刷新"}
          </Button>
        </div>
        {readOnlyQueue && (
          <p role="status" className="text-body-sm text-muted-foreground">
            当前账号仅具备队列查看权限，审批需所有者授予公共岗审批席位
          </p>
        )}
        {data?.requests.length === 0 && <Empty role="status">尚无申请记录。</Empty>}
        {data && data.requests.length > 0 && (
          <Table aria-label={queue ? "公共岗位任命" : "我的岗位申请"}>
            <TableHeader>
              <TableRow>
                {["公共 AI", "状态", "申请类型", "岗位", "办理期限", "理由"].map((label) => (
                  <TableHead key={label} scope="col">
                    {label}
                  </TableHead>
                ))}
                {queue === "pending" && <TableHead scope="col">操作</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.requests.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{r.bot ?? "已移除的 Bot"}</TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        r.state === "applied"
                          ? "success"
                          : !openRequest(r) || expired(r, now)
                            ? "secondary"
                            : "warning"
                      }
                    >
                      {expired(r, now) ? (
                        <>
                          已过期 <span className="ms-1 text-muted-foreground">只读</span>
                        </>
                      ) : (
                        states[r.state]
                      )}
                    </Badge>
                  </TableCell>
                  <TableCell>{operations[r.operation]}</TableCell>
                  <TableCell>{r.position ? `${r.position} V${r.revision}` : "–"}</TableCell>
                  <TableCell>
                    {new Date(Number(r.validUntil) * 1000).toLocaleString("zh-CN")}
                  </TableCell>
                  <TableCell className="min-w-40 max-w-md whitespace-normal break-words">
                    {r.justification}
                    {r.decisionReason && <p>驳回理由， {r.decisionReason}</p>}
                    {!queue && r.state === "requested" && !expired(r, now) && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={sending || loading}
                        onClick={() => void decide(r, "withdraw")}
                      >
                        撤回申请
                      </Button>
                    )}
                    {!queue && !historyOnly && r.state === "rejected" && r.target && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setSubject(r.target ?? "");
                          setMode(r.operation);
                          setPosition(r.positionId ?? "");
                          setReason(r.justification);
                          setDeadline("");
                          intent.current = null;
                        }}
                      >
                        修订后重新提交
                      </Button>
                    )}
                  </TableCell>
                  {queue === "pending" && (
                    <TableCell>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant={expired(r, now) ? "outline" : "default"}
                          disabled={readOnlyQueue || sending || loading || !canApprove(r, now)}
                          onClick={() => void decide(r, "approve")}
                        >
                          批准并生效
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={
                            readOnlyQueue ||
                            sending ||
                            loading ||
                            !openRequest(r) ||
                            expired(r, now)
                          }
                          onClick={() => {
                            if (!expired(r, Date.now())) setReject(r);
                          }}
                        >
                          拒绝
                        </Button>
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {data?.next && (
          <Button variant="outline" disabled={loading} onClick={() => void load(data.next!)}>
            更多申请
          </Button>
        )}
      </Card>
    </div>
  );
}

export function RejectDialog({
  action = "驳回",
  name,
  busy,
  cancel,
  confirm,
}: {
  action?: "驳回" | "暂停" | "撤权";
  name: string;
  busy: boolean;
  cancel: () => void;
  confirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog
      title={`${action}「${name}」`}
      description={
        action === "驳回"
          ? "申请人将看到以下理由。"
          : action === "暂停"
            ? "公共岗位将停止服务，相关授权将失效。"
            : "公共岗位将永久撤权，此操作无法撤销。"
      }
      confirmLabel={`确认${action}`}
      busy={busy}
      onCancel={cancel}
      confirmDisabled={!reason.trim()}
      onConfirm={() => confirm(reason.trim())}
    >
      <label htmlFor="torch-ctl-0">
        {action}理由
        <Input
          id="torch-ctl-0"
          aria-label={`${action}理由`}
          maxLength={500}
          required
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
    </ConfirmDialog>
  );
}
