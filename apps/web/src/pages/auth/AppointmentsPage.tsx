import { IDENTITY_CONFIRMATION_REQUIRED } from "@rakazo/contracts";
import { useIdentityConfirmation } from "../../components/account/ConfirmIdentityDialog";
import { Button, Input } from "@rakazo/ui-web";
import type { FormEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { z } from "zod";
import { rpc, SPACE_SELECTED_EVENT, selectedSpaceId } from "../../lib/query/rpc";

const endpoint = "/api/v1/torchling/governance/appointments";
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
  requests: z.array(
    z.object({
      id: z.uuid(),
      digest: z.string(),
      bot: z.string().nullable(),
      operation: z.enum(["appoint", "change", "retire"]),
      state: z.enum(["requested", "reviewed", "approved", "applied", "rejected"]),
      justification: z.string(),
      position: z.string().nullable(),
      revision: z.number().nullable(),
      validUntil: z.string(),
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
};
const field = "w-full rounded-md border bg-background px-3 py-2 text-sm";
function headers(space: string | null): Record<string, string> {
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
  const [space, setSpace] = useState(() => new URLSearchParams(window.location.search).get('space') || selectedSpaceId());
  useEffect(() => {
    const changed = () => setSpace(selectedSpaceId());
    window.addEventListener(SPACE_SELECTED_EVENT, changed);
    window.addEventListener("storage", changed);
    return () => {
      window.removeEventListener(SPACE_SELECTED_EVENT, changed);
      window.removeEventListener("storage", changed);
    };
  }, []);
  const [choices, setChoices] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    let current = true;
    rpc.spaces.list().then(
      ({ spaces }) => {
        if (current) setChoices(spaces.map(({ id, name }) => ({ id, name })));
      },
      () => {
        if (current) setChoices([]);
      },
    );
    return () => {
      current = false;
    };
  }, [space]);
  return (
    <>
      {choices.length > 0 && (
        <div className={embedded ? "mb-4" : "mx-auto max-w-3xl px-5 pt-5"}>
          <label>
            申请所在空间
            <select
              className={field}
              value={space ?? ""}
              onChange={(event) =>
                setSpace(event.target.value)
              }
            >
              <option value="" disabled>
                选择空间
              </option>
              {choices.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <AppointmentWorkspace key={space ?? ""} space={space} embedded={embedded} historyOnly={historyOnly} />
    </>
  );
}
export function AppointmentWorkspace({
  space,
  embedded,
  historyOnly,
  queue,
}: {
  space: string | null;
  embedded: boolean;
  historyOnly: boolean;
  queue?: "pending" | "processed";
}) {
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
  const {withIdentityConfirmation, identityDialog} = useIdentityConfirmation();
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
        const r = await fetch(endpoint + "?" + query, {
          headers: headers(space),
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!r.ok)
          throw Error(r.status === 403 ? "当前账号尚未登记企业身份。" : "暂时无法读取岗位申请。");
        const page = catalog.parse(await r.json());
        if (generation === readGeneration.current)
          setData((old) =>
            after && old ? { ...page, requests: [...old.requests, ...page.requests] } : page,
          );
      } catch (e) {
        if (generation === readGeneration.current) {
          setData(null);
          setError(e instanceof Error ? e.message : "读取失败。");
        }
      } finally {
        if (generation === readGeneration.current) setLoading(false);
      }
    },
    [space, queue],
  );
  useEffect(() => {
    void load();
    return () => {
      readGeneration.current++;
    };
  }, [load]);
  const chosen = data?.subjects.find((s) => s.id === subject);
  const op = chosen?.positionId ? (mode === "retire" ? "retire" : "change") : "appoint";
  const role = data?.positions.find((p) => p.id === position);
  async function decide(id: string, digest: string, action: "approve" | "reject") {
    if (locked.current) return;
    locked.current = true; setSending(true); setError(""); setNotice("");
    try {
      const result = await withIdentityConfirmation(async () => {
        const r = await fetch(endpoint, {method:"POST", credentials:"same-origin", headers:headers(space), body:JSON.stringify({id,digest,action})});
        const receipt = await r.json();
        if (r.status === 403 && receipt.error === "Confirm identity") throw Object.assign(Error("请验证本人身份"),{code:IDENTITY_CONFIRMATION_REQUIRED});
        if (!r.ok) throw Error(receipt.error === "PERSON_CONFLICT" ? "申请人和受益人不能审批本次任命。" : r.status === 409 ? "申请状态已变化，请刷新后核对。" : "当前申请无法办理，请检查权限和申请期限。");
        return receipt;
      });
      if (result) { setNotice(action === "approve" ? "已批准，任职台账已更新。" : "已拒绝申请。"); await load(); }
    } catch (e) { setError(e instanceof Error ? e.message : "办理失败。"); }
    finally { locked.current=false; setSending(false); }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (locked.current || !chosen || (!embedded && space !== selectedSpaceId())) return;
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
        headers: headers(space),
        credentials: "same-origin",
        body: JSON.stringify({ ...fields, id: intent.current.id }),
      });
      if (!result.ok)
        throw Error(
          result.status === 409
            ? "编制或申请已经变化，请刷新后核对。"
            : "申请未受理，请核对岗位及企业身份。",
        );
      const receipt = await result.json();
      intent.current = null;
      setReason("");
      setNotice("申请已受理，追踪号 " + receipt.traceId);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "提交失败，请重试。");
    } finally {
      locked.current = false;
      setSending(false);
    }
  }
  return (
    <div className={embedded ? "space-y-6" : "mx-auto max-w-3xl space-y-6 px-5 py-6"}>
      {!embedded && (
        <>
          <Link to="/app" className="text-sm text-muted-foreground underline">
            返回工作空间
          </Link>
          <h1 className="text-2xl font-semibold">公共 AI 岗位申请</h1>
        </>
      )}
      {identityDialog}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!historyOnly && data && data.subjects.length > 0 && (
        <form className="grid gap-4 rounded-xl border p-5" onSubmit={submit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <label>
              公共 AI
              <select
                className={field}
                aria-label="公共 AI"
                value={subject}
                required
                onChange={(e) => {
                  setSubject(e.target.value);
                  setPosition("");
                  setMode("");
                }}
              >
                <option value="">选择 Bot</option>
                {data.subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              申请事项
              <select className={field} value={op} onChange={(e) => setMode(e.target.value)}>
                {(chosen?.positionId
                  ? (["change", "retire"] as const)
                  : (["appoint"] as const)
                ).map((v) => (
                  <option key={v} value={v}>
                    {operations[v]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {op !== "retire" && (
            <label>
              目标岗位
              <select
                required
                className={field}
                aria-label="目标岗位"
                value={position}
                onChange={(e) => setPosition(e.target.value)}
              >
                <option value="">选择岗位版本</option>
                {data.positions
                  .filter((p) => p.id !== chosen?.positionId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · V{p.revision}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {role && op !== "retire" && (
            <div className="text-sm text-muted-foreground">
              <p>{role.goal}</p>
              <p>允许任务 · {role.tasks.join("、")}</p>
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
      {!historyOnly && data && !data.subjects.length && <p>当前空间没有可申请的公共 AI。</p>}
      <section aria-label={queue ? "公共岗位任命" : "我的申请"}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{queue ? "公共岗位任命" : "我的申请"}</h2>
          <Button variant="ghost" disabled={loading || sending} onClick={() => void load()}>
            刷新
          </Button>
        </div>
        {data?.requests.length === 0 && (
          <p className="py-3 text-sm text-muted-foreground">尚无申请记录。</p>
        )}
        <ul className="divide-y">
          {data?.requests.map((r) => (
            <li className="space-y-1 py-3" key={r.id}>
              <strong>
                {r.bot ?? "已移除的 Bot"} · {operations[r.operation]}
              </strong>
              <p>
                {r.position && r.position + " · V" + r.revision + " · "}
                {r.state !== "applied" &&
                r.state !== "rejected" &&
                Number(r.validUntil) * 1000 <= Date.now()
                  ? "已过办理期限"
                  : states[r.state]}
              </p>
              <p className="text-sm text-muted-foreground">
                办理期限 · {new Date(Number(r.validUntil) * 1000).toLocaleString()}
              </p>
              <p className="text-sm text-muted-foreground">{r.justification}</p>
              {queue === "pending" && <div className="flex gap-2">
                <Button size="sm" disabled={sending} onClick={() => void decide(r.id,r.digest,"approve")}>批准并生效</Button>
                <Button size="sm" variant="outline" disabled={sending} onClick={() => void decide(r.id,r.digest,"reject")}>拒绝</Button>
              </div>}
            </li>
          ))}
        </ul>
        {data?.next && (
          <Button variant="outline" disabled={loading} onClick={() => void load(data.next!)}>
            更多申请
          </Button>
        )}
      </section>
    </div>
  );
}
