import { Button, Input } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useQueryUserId } from "../../lib/query/query";

const path = "/api/v1/torchling/skill-roles";
type Bindings = {
  roles: { id: string; name: string }[];
  bindings: { role: string; version: string; mode: string }[];
  history: {
    seq: number;
    role: string;
    version: string;
    mode: string;
    reason: string;
    actor: string;
  }[];
  revision: number;
};
type Report = {
  tasks: {task:string;role:string|null;at:string;skills:{name:string;version:string}[]}[];
  bindings: {
    name: string;
    id: string;
    version: string;
    mode: string;
    role: string;
    reason: string | null;
  }[];
  records: { skill: string; name: string; version: string; run: string; reason: string }[];
};
const modes: Record<string, string> = { required: "必需", recommended: "推荐", discoverable: "按任务发现", unbound: "解除" };
async function roles<T>(
  space: string,
  query: string,
  signal?: AbortSignal,
  data?: object,
): Promise<T> {
  const r = await fetch(path + query, {
    method: data ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      ...(space ? { "x-rakazo-space-id": space } : {}),
      ...(data ? { "Content-Type": "application/json" } : {}),
    },
    signal,
    body: data ? JSON.stringify(data) : undefined,
  });
  const value = await r.json();
  if (!r.ok) throw new Error(value.error ?? "岗位配置读取失败");
  return value;
}
export function RoleBindings({
  space,
  id,
  version,
  digest,
  active,
  admin,
}: {
  space: string;
  id: string;
  version: string;
  digest: string;
  active: boolean;
  admin: boolean;
}) {
  const user = useQueryUserId(),
    list = useQuery({
      queryKey: ["torch-role-skills", user, space, id],
      queryFn: ({ signal }) => roles<Bindings>(space, "?skill=" + encodeURIComponent(id), signal),
      gcTime: 0,
      retry: false,
    });
  const [role, setRole] = useState("personal-main"),
    [mode, setMode] = useState("recommended"),
    [note, setNote] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  if (list.error)
    return (
      <p role="alert">
        {list.error.message}{" "}
        <Button size="sm" variant="ghost" onClick={() => void list.refetch()}>
          重试
        </Button>
      </p>
    );
  if (!list.data) return <p>正在读取岗位配置…</p>;
  const current = list.data;
  const label = (id: string) => current.roles.find((r) => r.id === id)?.name ?? id;
  async function save() {
    setBusy(true);
    setNotice("");
    try {
      await roles(space, "", undefined, {
        role,
        skill: id,
        version,
        digest,
        mode,
        reason: note,
        base: current.revision,
      });
      await list.refetch();
      setNote("");
      setNotice("岗位配置已保存");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "保存失败");
      await list.refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <section>
        <h4 className="font-medium">岗位使用此技能的方式</h4>
        {current.bindings.length ? (
          current.bindings.map((b) => (
            <p className="mt-2 text-body" key={b.role}>
              {label(b.role)} · {modes[b.mode]} · v{b.version}
            </p>
          ))
        ) : (
          <p className="mt-1 text-body-sm text-muted-foreground">当前没有岗位绑定此技能。</p>
        )}
        {!active && (
          <p className="mt-2 text-body-sm text-muted-foreground">
            版本获准供企业使用后，管理员可将它设为岗位的必需、推荐或可按任务发现的技能。
          </p>
        )}
      </section>
      {admin && (active || current.bindings.some((b) => b.version === version)) && (
        <div className="space-y-3">
          <label className="block text-body-sm">
            岗位
            <select
              aria-label="选择岗位"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="ms-2 max-w-full rounded-lg border bg-background p-2"
            >
              {current.roles.map((r) => (
                <option value={r.id} key={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-body-sm">
            配置
            <select
              aria-label="技能绑定方式"
              value={mode}
              onChange={(e) => setMode(e.target.value)}
              className="ms-2 rounded-lg border bg-background p-2"
            >
              {Object.entries(modes).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <Input
            aria-label="岗位配置理由"
            value={note}
            maxLength={1000}
            placeholder="记录岗位需要这项技能的理由"
            onChange={(e) => setNote(e.target.value)}
          />
          <Button
            size="sm"
            disabled={busy || !note.trim() || (mode !== "unbound" && !active)}
            onClick={() => void save()}
          >
            保存岗位配置
          </Button>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {current.history.length > 0 && (
        <section>
          <h4 className="font-medium">配置记录</h4>
          {current.history.map((e) => (
            <p key={e.seq} className="mt-1 text-body-sm">
              {e.actor} · {label(e.role)} · {modes[e.mode]} · v{e.version} · {e.reason}
            </p>
          ))}
        </section>
      )}
    </div>
  );
}
export function BotSkillLoads({ bot, space }: { bot: string; space: string }) {
  const user = useQueryUserId(),
    report = useQuery({
      queryKey: ["torch-bot-skills", user, space, bot],
      queryFn: ({ signal }) => roles<Report>(space, "?bot=" + encodeURIComponent(bot), signal),
      gcTime: 0,
      retry: false,
      refetchOnMount: "always",
    });
  return (
    <div>
      <dt className="font-medium">岗位技能与实际加载</dt>
      <dd className="text-muted-foreground">
        {report.error ? (
          <>
            <span>暂时无法读取加载记录</span>{" "}
            <Button variant="ghost" size="xs" onClick={() => void report.refetch()}>
              重试
            </Button>
          </>
        ) : !report.data ? (
          "正在读取…"
        ) : (
          <>
            {report.data.bindings.map((b) => (
              <p key={b.role + b.id}>
                {b.role} · {b.name} v{b.version} · {modes[b.mode]}
                {b.reason ? " · " + b.reason : ""}
              </p>
            ))}
            {!report.data.bindings.length &&
              !report.data.records.length && !report.data.tasks?.length &&
              "此 Bot 尚无岗位技能绑定或实际读取记录。"}
            {!!report.data.tasks?.length && <details className="mt-2"><summary>最近任务的任职与技能</summary>
              {report.data.tasks.map(t => <p key={t.task} className="mt-1 text-body-sm">
                {new Date(t.at).toLocaleString()} · {t.role ?? "无任职"} · {t.skills.map(s => s.name + " v" + s.version).join("、") || "暂无技能读取记录"}
              </p>)}</details>}
            {report.data.records.slice(0, 5).map((r, i) => (
              <p key={r.run + r.skill + i}>
                {r.name} v{r.version} · {r.reason} · 运行 {r.run}
              </p>
            ))}
          </>
        )}
      </dd>
    </div>
  );
}
