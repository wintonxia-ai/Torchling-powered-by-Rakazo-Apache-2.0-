import { Button, Input, OptionSelect, SectionHeading, toast } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useQueryUserId, useSave } from "../../lib/query/query";
import { authorizedList } from "../../shell-v3/navigation-cache";
import { Notice } from "../Notice";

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
  tasks: {
    task: string;
    role: string | null;
    at: string;
    skills: { name: string; version: string }[];
  }[];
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
const modes: Record<string, string> = {
  required: "必需",
  recommended: "推荐",
  discoverable: "按任务发现",
  unbound: "解除",
};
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
      queryFn: ({ signal }) => roles<Bindings>(space, `?skill=${encodeURIComponent(id)}`, signal),
      ...authorizedList,
    });
  const fieldId = useId();
  const [role, setRole] = useState("personal-main"),
    [mode, setMode] = useState("recommended"),
    [note, setNote] = useState("");
  const { run: save, pending: busy } = useSave({
    save: (base: Bindings["revision"]) =>
      roles(space, "", undefined, { role, skill: id, version, digest, mode, reason: note, base }),
    stale: [["torch-role-skills", user, space, id]],
    failed: "保存失败",
    onSaved() {
      setNote("");
      toast.success("岗位配置已保存");
    },
    onFailed: () => list.refetch(),
  });
  if (list.error)
    return (
      <Notice tone="error">
        {list.error.message}{" "}
        <Button size="sm" variant="ghost" onClick={() => void list.refetch()}>
          重试
        </Button>
      </Notice>
    );
  if (!list.data) return <p>正在读取岗位配置…</p>;
  const current = list.data;
  const label = (id: string) => current.roles.find((r) => r.id === id)?.name ?? id;

  return (
    <div className="space-y-4">
      <section>
        <SectionHeading as="h4">岗位使用此技能的方式</SectionHeading>
        {current.bindings.length ? (
          current.bindings.map((b) => (
            <p className="mt-2 text-body" key={b.role}>
              {label(b.role)}
              <span className="ms-2 text-muted-foreground">{modes[b.mode]}</span>
              <span className="ms-2 text-muted-foreground">v{b.version}</span>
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
          <label htmlFor={`${fieldId}-role`} className="block text-body-sm">
            岗位
            <OptionSelect
              id={`${fieldId}-role`}
              aria-label="选择岗位"
              value={role}
              onValueChange={setRole}
              options={current.roles.map((r) => ({ value: r.id, label: r.name }))}
            />
          </label>
          <label htmlFor={`${fieldId}-mode`} className="block text-body-sm">
            配置
            <OptionSelect
              id={`${fieldId}-mode`}
              aria-label="技能绑定方式"
              value={mode}
              onValueChange={setMode}
              options={Object.entries(modes).map(([value, label]) => ({ value, label }))}
            />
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
            onClick={() => save(current.revision)}
          >
            保存岗位配置
          </Button>
        </div>
      )}

      {current.history.length > 0 && (
        <section>
          <SectionHeading as="h4">配置记录</SectionHeading>
          {current.history.map((e) => (
            <p key={e.seq} className="mt-1 text-body-sm">
              {e.actor}
              <span className="ms-2 text-muted-foreground">{label(e.role)}</span>
              <span className="ms-2 text-muted-foreground">{modes[e.mode]}</span>
              <span className="ms-2 text-muted-foreground">v{e.version}</span>
              <span className="ms-2 text-muted-foreground">{e.reason}</span>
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
      queryFn: ({ signal }) => roles<Report>(space, `?bot=${encodeURIComponent(bot)}`, signal),
      ...authorizedList,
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
                {b.role}
                <span className="ms-2 text-muted-foreground">
                  {b.name} v{b.version}
                </span>
                <span className="ms-2 text-muted-foreground">{modes[b.mode]}</span>
                {b.reason && <span className="ms-2 text-muted-foreground">{b.reason}</span>}
              </p>
            ))}
            {!report.data.bindings.length &&
              !report.data.records.length &&
              !report.data.tasks?.length &&
              "此 Bot 尚无岗位技能绑定或实际读取记录。"}
            {!!report.data.tasks?.length && (
              <details className="mt-2">
                <summary>最近任务的任职与技能</summary>
                {report.data.tasks.map((t) => (
                  <p key={t.task} className="mt-1 text-body-sm">
                    {new Date(t.at).toLocaleString()}
                    <span className="ms-2 text-muted-foreground">{t.role ?? "无任职"}</span>
                    <span className="ms-2 text-muted-foreground">
                      {t.skills.map((s) => `${s.name} v${s.version}`).join("、") ||
                        "暂无技能读取记录"}
                    </span>
                  </p>
                ))}
              </details>
            )}
            {report.data.records.slice(0, 5).map((r, i) => (
              <p key={r.run + r.skill + i}>
                {r.name} v{r.version}
                <span className="ms-2 text-muted-foreground">{r.reason}</span>
                <span className="ms-2 text-muted-foreground">运行 {r.run}</span>
              </p>
            ))}
          </>
        )}
      </dd>
    </div>
  );
}
