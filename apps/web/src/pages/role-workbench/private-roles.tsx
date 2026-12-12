import catalog from "../../../../../yansheng/governance/role-templates.v1.json";
import { roleTemplateFields, RoleTemplateDefinitionSchema, type RoleTemplateDefinition } from "@rakazo/contracts";
import type { Bot, BotTemplateOrigin } from "@rakazo/contracts";
import { Button, Input, Textarea } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useQueryUserId } from "../../lib/query/query";
import { selectedSpaceId } from "../../lib/query/rpc";
import { RoleTemplateCatalog } from "../auth/RoleTemplateCatalog";
import { BotEnterpriseStandard } from "../settings/EnterpriseStandardsSettings";

type Ref = Pick<Bot, "id" | "spaceId">;
type Role = { id: string; name: string; duties: string };
type Position = { origin?: BotTemplateOrigin | null; kind: "private" | "shared"; roles: string[]; revision: number; options: Role[] };
type Index = {
  canPublish: boolean;
  proposals: (Role & { definition: RoleTemplateDefinition | null; status: "pending" | "published" | "declined" })[];
};
async function request<T>(
  space: string | null,
  url: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const headers = new Headers();
  if (space) headers.set("x-rakazo-space-id", space);
  if (body) headers.set("content-type", "application/json");
  const res = await fetch("/api/v1/torchling/positions" + url, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal,
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw Error(data.error ?? "暂时无法读取岗位资料");
  }
  return res.json();
}
function usePositionKey(bot: Ref) {
  return ["torchling", "position-settings", useQueryUserId(), bot.spaceId, bot.id] as const;
}
export function usePosition(bot: Ref) {
  return useQuery({
    queryKey: usePositionKey(bot),
    queryFn: ({ signal }) =>
      request<Position>(bot.spaceId, "?bot=" + encodeURIComponent(bot.id), undefined, signal),
    retry: false,
  });
}
export function RoleEditor({ bot, data }: { bot: Bot; data: Position }) {
  const key = usePositionKey(bot),
    cache = useQueryClient();
  const [draft, setDraft] = useState<{ roles: string[]; revision: number } | null>(null),
    [saved, setSaved] = useState(false);
  const picked = draft?.roles ?? data.roles;
  const dirty = data.roles.length !== picked.length || picked.some((r) => !data.roles.includes(r));
  const mutation = useMutation({
    mutationFn: () =>
      request<Position>(bot.spaceId, "", {
        action: "assign",
        bot: bot.id,
        roles: picked,
        revision: draft?.revision ?? data.revision,
      }),
    onSuccess: (next) => {
      cache.setQueryData(key, next);
      setDraft(null);
      setSaved(true);
    },
  });
  return (
    <section>
      <fieldset
        disabled={mutation.isPending}
        className="divide-y divide-border rounded-xl border px-4"
      >
        <legend className="px-1 text-body-sm">选择任职岗位</legend>
        {data.options.map((role) => (
          <label key={role.id} className="flex cursor-pointer items-center gap-3 py-3">
            <input
              type="checkbox"
              checked={picked.includes(role.id)}
              onChange={(e) => {
                setSaved(false);
                setDraft({
                  roles: e.target.checked
                    ? [...picked, role.id]
                    : picked.filter((r) => r !== role.id),
                  revision: draft?.revision ?? data.revision,
                });
              }}
            />
            {role.name}
          </label>
        ))}
      </fieldset>
      <div className="mt-3 flex items-center gap-3">
        <Button size="sm" disabled={!dirty || mutation.isPending} onClick={() => mutation.mutate()}>
          保存岗位
        </Button>
        {saved && !dirty && <span role="status">已生效</span>}
      </div>
      {mutation.isError && (
        <p role="alert">
          {mutation.error.message}{" "}
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              await cache.invalidateQueries({ queryKey: key });
              setDraft(null);
              mutation.reset();
            }}
          >
            重新读取
          </Button>
        </p>
      )}
    </section>
  );
}
function TemplateForm({ bot, onCancel, onSubmitted }: {
  bot: Bot; onCancel: () => void; onSubmitted: () => void;
}) {
  const position = usePosition(bot);
  const [error,setError] = useState("");
  const mutation = useMutation({
    mutationFn: (body: unknown) => request(bot.spaceId, "", body),
    onSuccess: onSubmitted,
  });
  if (!position.data) return <p role="status">{position.error?.message ?? "正在读取来源 Bot…"}</p>;
  const duties = position.data.options.filter(r => position.data.roles.includes(r.id)).map(r => r.duties).join("\n").slice(0,1500);
  const sourceRole = position.data.roles.length === 1 ? catalog.roles.find(r=>r.id===position.data?.roles[0]) : undefined;
  const defaults: Partial<Record<(typeof roleTemplateFields)[number]["key"],string>> = sourceRole ? {
    description:sourceRole.description, objective:sourceRole.objective,boundaries:sourceRole.boundaries.join("\n"),
    deliverables:sourceRole.deliverables,quality:sourceRole.quality,scope:sourceRole.lifecycle,
  } : {};
  return <form className="max-w-3xl space-y-4" onSubmit={e => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const value = (key: string) => String(data.get(key) ?? "").trim();
    if (!value("name") || !value("duties")) { setError("请填写模板名称和岗位职责。"); return; }
    const skills = (key: string) => value(key).split("\n").map(s => s.trim()).filter(Boolean).map(line => {
      const at = line.lastIndexOf("@");
      return { id: at < 0 ? line : line.slice(0,at).trim(), version: at < 0 ? "" : line.slice(at+1).trim() };
    });
    const definition = RoleTemplateDefinitionSchema.safeParse({
      version: "V1.0",
      ...Object.fromEntries(roleTemplateFields.map(({key}) => [key,value(key)])),
      requiredSkills: skills("requiredSkills"), recommendedSkills: skills("recommendedSkills"),
    });
    if (!definition.success) {
      const key = definition.error.issues[0]?.path[0];
      const field = roleTemplateFields.find(f=>f.key===key);
      setError(field ? "请检查「"+field.label+"」。" : "每条技能引用须填写 Skill ID@版本或版本策略。");
      return;
    }
    setError("");
    mutation.mutate({action:"propose",bot:bot.id,name:value("name"),duties:value("duties"),definition:definition.data});
  }}>
    <label className="block">模板名称<Input name="name" required maxLength={80} placeholder="例如：研究分析师" /></label>
    {["岗位定义","职责与边界","成果与验收","适用与协作","按需引用"].map(group => {
      const fields = <fieldset key={group} className="space-y-3 rounded-xl border p-4">
        <legend className="px-1 font-medium">{group}</legend>
        {group==="职责与边界" && <label className="block">主要职责<Textarea name="duties" defaultValue={duties} required maxLength={1500}/></label>}
        {roleTemplateFields.filter(f=>f.group===group).map(f=><label key={f.key} className="block">{f.label}
          <Textarea name={f.key} defaultValue={defaults[f.key]} rows={2} required={group!=="按需引用"} maxLength={1500} />
        </label>)}
        {group==="按需引用" && <>
          <p className="text-caption text-muted-foreground">有适用技能时，每行填写一个 Skill ID@版本或版本策略。实际加载由技能中心的有效绑定决定。</p>
          <label className="block">必需 Skill<Textarea name="requiredSkills" maxLength={10000} rows={2}/></label>
          <label className="block">推荐 Skill<Textarea name="recommendedSkills" maxLength={10000} rows={2}/></label>
        </>}
      </fieldset>;
      return group === "按需引用" ? <details key={group}><summary className="cursor-pointer">技能、规范与工作流引用（选填）</summary>{fields}</details> : fields;
    })}
    <p className="text-caption text-muted-foreground">首次发布为 V1.0。系统记录申请人和发布人，任职按私人或公共岗位规则办理。</p>
    {(error || mutation.error) && <p role="alert">{error || mutation.error?.message}</p>}
    <Button disabled={mutation.isPending} type="submit">提交模板申请</Button>
    <Button disabled={mutation.isPending} type="button" variant="ghost" onClick={onCancel}>取消</Button>
  </form>;
}
export function RoleLibrary({bots,botId,creating,onCreate,onClose}: {
  bots: Bot[]; botId?: string; creating: boolean; onCreate: (bot?: string)=>void; onClose: ()=>void;
}) {
  const bot = botId ? bots.find(b=>b.id===botId) : bots[0];
  const [submitted,setSubmitted] = useState(false);
  const space = selectedSpaceId(),
    key = ["torchling", "role-library", useQueryUserId(), space],
    cache = useQueryClient();
  const list = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => request<Index>(space, "", undefined, signal),
  });
  const decision = useMutation({
    mutationFn: ({ id, publish }: { id: string; publish: boolean }) =>
      request(space, "", { action: "decide", id, publish }),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: key });
      void cache.invalidateQueries({ queryKey: ["torchling", "position-settings"] });
    },
  });
  return (
    <section className="rk-scroll flex-1 min-h-0 overflow-auto p-4 sm:p-7">
      <h2 className="mb-4 text-heading3 font-semibold">岗位模板库</h2>
      {creating ? <section aria-label="申请生成岗位模板" className="mb-6 space-y-4">
        <h3 className="font-semibold">申请生成岗位模板</h3>
        <label className="block">来源 Bot <select className="rounded-lg border bg-background p-2" value={bot?.id ?? ""} onChange={e=>onCreate(e.target.value)}>
          {!bot && <option value="">请选择 Bot</option>}{bots.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
        </select></label>
        {bot ? <TemplateForm key={bot.id} bot={bot} onCancel={onClose} onSubmitted={()=>{
          void cache.invalidateQueries({queryKey:["torchling","role-library"]});
          setSubmitted(true); onClose();
        }}/> : <p>请先选择可访问的 Bot。</p>}
      </section> : <>
        <Button className="mb-4" onClick={()=>{setSubmitted(false);onCreate(bot?.id);}}>申请生成岗位模板</Button>
        {submitted && <p role="status">申请已提交，可在下方查看处理状态。</p>}
      </>}
      <RoleTemplateCatalog expanded />
      {list.isError ? (
        <p role="alert">{list.error.message}</p>
      ) : list.isPending ? (
        <p>正在读取模板申请…</p>
      ) : (
        <>
          {(["published", "pending", "declined"] as const).map((state) => {
            const rows = list.data.proposals.filter((r) => r.status === state);
            return (
              rows.length > 0 && (
                <section key={state} className="mt-5">
                  <h3 className="mb-2 font-medium">
                    {
                      {
                        published: "企业岗位模板",
                        pending: "待处理的模板申请",
                        declined: "已退回的模板申请",
                      }[state]
                    }
                  </h3>
                  <div className="divide-y rounded-xl border px-4">
                    {rows.map((row) => (
                      <div key={row.id} className="py-3">
                        <strong>{row.name}</strong>
                        <p className="whitespace-pre-wrap text-muted-foreground">{row.duties}</p>
                        {row.definition ? <details><summary>模板定义 · {row.definition.version}</summary>
                          <dl className="space-y-2 py-3">{roleTemplateFields.map(f=><div key={f.key}><dt>{f.label}</dt><dd className="whitespace-pre-wrap text-muted-foreground">{row.definition?.[f.key] || "未指定"}</dd></div>)}
                          {(["requiredSkills","recommendedSkills"] as const).map(k=><div key={k}><dt>{k==="requiredSkills"?"必需 Skill":"推荐 Skill"}</dt><dd>{row.definition?.[k].map(s=>s.id+"@"+s.version).join("、") || "未指定"}</dd></div>)}</dl>
                        </details> : <p className="text-caption text-muted-foreground">旧版模板仅记录了岗位名称和职责。</p>}
                        {state === "pending" && list.data.canPublish && (
                          <div className="mt-2 flex gap-2">
                            {[true, false].map((publish) => (
                              <Button
                                key={String(publish)}
                                size="sm"
                                variant={publish ? "default" : "outline"}
                                disabled={decision.isPending || (publish && !row.definition)}
                                onClick={() => decision.mutate({ id: row.id, publish })}
                              >
                                {publish ? "发布模板" : "退回申请"}
                              </Button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )
            );
          })}
        </>
      )}
      {decision.isError && <p role="alert">{decision.error.message}</p>}
    </section>
  );
}
export function StandardsReader() {
  return (
    <section className="rk-scroll min-h-0 flex-1 overflow-auto p-4 sm:p-7">
      <h2 className="mb-5 text-heading3 font-semibold">企业规范</h2>
      <BotEnterpriseStandard spaceId={selectedSpaceId() ?? undefined} />
    </section>
  );
}
