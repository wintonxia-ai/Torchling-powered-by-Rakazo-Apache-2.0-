import type { Bot, BotTemplateOrigin, RoleTemplateDefinition } from "@rakazo/contracts";
import { RoleTemplateDefinitionSchema, roleTemplateFields } from "@rakazo/contracts";
import catalog from "@rakazo/contracts/role-templates.v1.json";
import {
  Badge,
  Button,
  Card,
  Empty,
  Input,
  OptionSelect,
  SectionHeading,
  Textarea,
} from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTorchlingConfirm } from "../../components/TorchlingModal";
import { useQueryUserId } from "../../lib/query/query";
import { selectedSpaceId } from "../../lib/query/rpc";
import { useBotOptions } from "../../shell-v3/workspace-context";
import { RoleTemplateCatalog } from "../auth/RoleTemplateCatalog";
import {
  BotEnterpriseStandard,
  EnterpriseStandardsSettings,
} from "../settings/EnterpriseStandardsSettings";

type Ref = Pick<Bot, "id" | "spaceId">;
type Role = { id: string; name: string; duties: string };
type Position = {
  origin?: BotTemplateOrigin | null;
  kind: "private" | "shared";
  roles: string[];
  revision: number;
  options: Role[];
};
type Index = {
  canPublish: boolean;
  proposals: (Role & {
    definition: RoleTemplateDefinition | null;
    status: "pending" | "published" | "declined";
  })[];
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
  const res = await fetch(`/api/v1/torchling/positions${url}`, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal,
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw Error(
      body
        ? res.status === 409
          ? "岗位资料已更新，请核对最新任职后再提交。"
          : "岗位变更未能确认，请检查权限后重试。"
        : (data.error ?? "暂时无法读取岗位资料"),
    );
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
      request<Position>(bot.spaceId, `?bot=${encodeURIComponent(bot.id)}`, undefined, signal),
    retry: false,
  });
}
export function RoleEditor({ bot, data }: { bot: Ref; data: Position }) {
  const { confirmAction, confirmationModal } = useTorchlingConfirm();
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
      {confirmationModal}
      <fieldset
        disabled={mutation.isPending}
        className="torch-card-elevated min-w-0 divide-y divide-border px-4"
      >
        <legend className="rounded-full bg-card px-2 py-1 text-body font-medium">
          选择任职岗位
        </legend>
        {!data.options.length && <Empty className="my-3">暂无可选岗位，可先申请岗位模板。</Empty>}
        {data.options.map((role) => (
          <label
            key={role.id}
            className="flex cursor-pointer items-start gap-3 rounded-lg px-3 py-3.5 transition-colors hover:bg-accent/60 has-checked:bg-accent [&_input]:mt-1 [&_input]:accent-tone-jade"
          >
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
            <span className="min-w-0">
              <span className="font-medium">{role.name}</span>
              {data.roles.includes(role.id) && (
                <Badge variant="jade" className="ms-2">
                  当前任职
                </Badge>
              )}
              {role.duties && (
                <span className="block whitespace-pre-wrap text-body-sm text-muted-foreground">
                  {role.duties}
                </span>
              )}
            </span>
          </label>
        ))}
      </fieldset>
      <div className="sticky bottom-0 z-10 mt-3 flex flex-wrap items-center gap-3 rounded-xl border bg-card p-3 shadow-sm">
        <Button size="sm" disabled={!dirty || mutation.isPending} onClick={() => mutation.mutate()}>
          保存岗位
        </Button>
        {dirty && (
          <Badge variant="warning">{mutation.isPending ? "提交中…" : "有未保存修改"}</Badge>
        )}
        {saved && !dirty && (
          <Badge variant="success" role="status">
            已生效
          </Badge>
        )}
      </div>
      {mutation.isError && (
        <p className="mt-2 rounded-xl bg-warning/10 p-3 text-body-sm" role="alert">
          {mutation.error.message} 当前选择已保留。{" "}
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              confirmAction(
                "放弃本次选择并重新读取岗位？",
                async () => {
                  await cache.invalidateQueries({ queryKey: key });
                  if (cache.getQueryState(key)?.status === "success") {
                    setDraft(null);
                    mutation.reset();
                  }
                },
                dirty,
              )
            }
          >
            重新读取
          </Button>
        </p>
      )}
    </section>
  );
}
function TemplateForm({
  bot,
  onCancel,
  onSubmitted,
}: {
  bot: Bot;
  onCancel: () => void;
  onSubmitted: () => void;
}) {
  const position = usePosition(bot);
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: (body: unknown) => request(bot.spaceId, "", body),
    onSuccess: onSubmitted,
  });
  if (!position.data) return <p role="status">{position.error?.message ?? "正在读取来源 Bot…"}</p>;
  const duties = position.data.options
    .filter((r) => position.data.roles.includes(r.id))
    .map((r) => r.duties)
    .join("\n")
    .slice(0, 1500);
  const sourceRole =
    position.data.roles.length === 1
      ? catalog.roles.find((r) => r.id === position.data?.roles[0])
      : undefined;
  const defaults: Partial<Record<(typeof roleTemplateFields)[number]["key"], string>> = sourceRole
    ? {
        description: sourceRole.description,
        objective: sourceRole.objective,
        boundaries: sourceRole.boundaries.join("\n"),
        deliverables: sourceRole.deliverables,
        quality: sourceRole.quality,
        scope: sourceRole.lifecycle,
      }
    : {};
  return (
    <form
      className="max-w-4xl space-y-5 [&_label]:space-y-2 [&_input]:bg-background [&_textarea]:bg-background"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const value = (key: string) => String(data.get(key) ?? "").trim();
        if (!value("name") || !value("duties")) {
          setError("请填写模板名称和岗位职责。");
          return;
        }
        const skills = (key: string) =>
          value(key)
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean)
            .map((line) => {
              const at = line.lastIndexOf("@");
              return {
                id: at < 0 ? line : line.slice(0, at).trim(),
                version: at < 0 ? "" : line.slice(at + 1).trim(),
              };
            });
        const definition = RoleTemplateDefinitionSchema.safeParse({
          version: "V1.0",
          ...Object.fromEntries(roleTemplateFields.map(({ key }) => [key, value(key)])),
          requiredSkills: skills("requiredSkills"),
          recommendedSkills: skills("recommendedSkills"),
        });
        if (!definition.success) {
          const key = definition.error.issues[0]?.path[0];
          const field = roleTemplateFields.find((f) => f.key === key);
          setError(
            field ? `请检查「${field.label}」。` : "每条技能引用须填写 Skill ID@版本或版本策略。",
          );
          return;
        }
        setError("");
        mutation.mutate({
          action: "propose",
          bot: bot.id,
          name: value("name"),
          duties: value("duties"),
          definition: definition.data,
        });
      }}
    >
      <label className="block" htmlFor="role-name">
        模板名称
        <Input id="role-name" name="name" required maxLength={80} placeholder="例如：研究分析师" />
      </label>
      {["岗位定义", "职责与边界", "成果与验收", "适用与协作", "按需引用"].map((group) => {
        const fields = (
          <fieldset key={group} className="torch-card-elevated min-w-0 space-y-4 p-5">
            <legend className="px-1 font-medium">{group}</legend>
            {group === "职责与边界" && (
              <label className="block" htmlFor="role-duties">
                主要职责
                <Textarea
                  id="role-duties"
                  name="duties"
                  defaultValue={duties}
                  required
                  maxLength={1500}
                />
              </label>
            )}
            {roleTemplateFields
              .filter((f) => f.group === group)
              .map((f) => (
                <label key={f.key} htmlFor={`role-${f.key}`} className="block">
                  {f.label}
                  <Textarea
                    id={`role-${f.key}`}
                    name={f.key}
                    defaultValue={defaults[f.key]}
                    rows={2}
                    required={group !== "按需引用"}
                    maxLength={1500}
                  />
                </label>
              ))}
            {group === "按需引用" && (
              <>
                <p className="text-caption text-muted-foreground">
                  有适用技能时，每行填写一个 Skill
                  ID@版本或版本策略。实际加载由技能中心的有效绑定决定。
                </p>
                <label className="block" htmlFor="role-requiredSkills">
                  必需 Skill
                  <Textarea
                    id="role-requiredSkills"
                    name="requiredSkills"
                    maxLength={10000}
                    rows={2}
                  />
                </label>
                <label className="block" htmlFor="role-recommendedSkills">
                  推荐 Skill
                  <Textarea
                    id="role-recommendedSkills"
                    name="recommendedSkills"
                    maxLength={10000}
                    rows={2}
                  />
                </label>
              </>
            )}
          </fieldset>
        );
        return group === "按需引用" ? (
          <details key={group}>
            <summary className="cursor-pointer">技能、规范与工作流引用（选填）</summary>
            {fields}
          </details>
        ) : (
          fields
        );
      })}
      <p className="text-caption text-muted-foreground">
        首次发布为 V1.0。系统记录申请人和发布人，任职按私人或公共岗位规则办理。
      </p>
      {(error || mutation.error) && <p role="alert">{error || mutation.error?.message}</p>}
      <Button disabled={mutation.isPending} type="submit">
        提交模板申请
      </Button>
      <Button disabled={mutation.isPending} type="button" variant="ghost" onClick={onCancel}>
        取消
      </Button>
    </form>
  );
}
export function RoleLibrary({
  bots,
  botId,
  creating,
  onCreate,
  onClose,
  readOnly = false,
  surface,
}: {
  readOnly?: boolean;
  surface?: "embedded" | "dialog";
  bots: Bot[];
  botId?: string;
  creating: boolean;
  onCreate: (bot?: string) => void;
  onClose: () => void;
}) {
  const botOptions = useBotOptions(bots);
  const bot = botId ? bots.find((b) => b.id === botId) : bots[0];
  const [submitted, setSubmitted] = useState(false);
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
    <section
      data-embedded-content=""
      className="rk-scroll min-h-0 min-w-0 flex-1 overflow-auto p-5 [&_summary]:cursor-pointer [&_summary]:text-body-sm [&_summary]:font-medium"
    >
      {surface !== "embedded" && <SectionHeading className="mb-4">岗位模板库</SectionHeading>}
      {readOnly ? null : creating ? (
        <section aria-label="申请生成岗位模板" className="mb-6 space-y-4">
          <SectionHeading variant="label">申请生成岗位模板</SectionHeading>
          <OptionSelect
            aria-label="来源 Bot"
            placeholder="请选择 Bot"
            value={bot?.id ?? null}
            options={botOptions}
            onValueChange={onCreate}
          />
          {bot ? (
            <TemplateForm
              key={bot.id}
              bot={bot}
              onCancel={onClose}
              onSubmitted={() => {
                void cache.invalidateQueries({ queryKey: ["torchling", "role-library"] });
                setSubmitted(true);
                onClose();
              }}
            />
          ) : (
            <p>请先选择可访问的 Bot。</p>
          )}
        </section>
      ) : (
        <>
          <Button
            className="mb-4"
            onClick={() => {
              setSubmitted(false);
              onCreate(bot?.id);
            }}
          >
            申请生成岗位模板
          </Button>
          {submitted && <p role="status">申请已提交，可在下方查看处理状态。</p>}
        </>
      )}
      <div className="[&>details]:bg-card [&>details]:p-5 [&>details]:shadow-sm">
        <p className="mb-3 text-body-sm text-muted-foreground">
          新版岗位须在组织中确认后生效。现有任职与历史申请保持原版本。
        </p>
        <RoleTemplateCatalog expanded />
      </div>
      {list.isError ? (
        <p role="alert">{list.error.message}</p>
      ) : list.isPending ? (
        <p>正在读取模板申请…</p>
      ) : (
        (["published", "pending", "declined"] as const).map((state) => {
          const rows = list.data.proposals.filter((r) => r.status === state);
          return (
            rows.length > 0 && (
              <section key={state} className="mt-5">
                <SectionHeading variant="label" className="mb-2">
                  {
                    {
                      published: "企业岗位模板",
                      pending: "待处理的模板申请",
                      declined: "已退回的模板申请",
                    }[state]
                  }
                </SectionHeading>
                <div className="torch-card-elevated divide-y px-5">
                  {rows.map((row) => (
                    <div key={row.id} className="py-3">
                      <strong>{row.name}</strong>
                      <p className="whitespace-pre-wrap text-muted-foreground">{row.duties}</p>
                      {row.definition ? (
                        <details>
                          <summary>
                            模板定义{" "}
                            <span className="text-muted-foreground">{row.definition.version}</span>
                          </summary>
                          <dl className="space-y-2 py-3">
                            {roleTemplateFields.map((f) => (
                              <div key={f.key}>
                                <dt>{f.label}</dt>
                                <dd className="whitespace-pre-wrap text-muted-foreground">
                                  {row.definition?.[f.key] || "未指定"}
                                </dd>
                              </div>
                            ))}
                            {(["requiredSkills", "recommendedSkills"] as const).map((k) => (
                              <div key={k}>
                                <dt>{k === "requiredSkills" ? "必需 Skill" : "推荐 Skill"}</dt>
                                <dd>
                                  {row.definition?.[k]
                                    .map((s) => `${s.id}@${s.version}`)
                                    .join("、") || "未指定"}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        </details>
                      ) : (
                        <p className="text-caption text-muted-foreground">
                          旧版模板仅记录了岗位名称和职责。
                        </p>
                      )}
                      {!readOnly && state === "pending" && list.data.canPublish && (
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
        })
      )}
      {decision.isError && <p role="alert">{decision.error.message}</p>}
    </section>
  );
}
export function StandardsReader({ manage = false }: { manage?: boolean } = {}) {
  if (manage)
    return (
      <section data-embedded-content="" className="rk-scroll min-h-0 flex-1 overflow-auto p-5">
        <div className="mx-auto max-w-5xl">
          <EnterpriseStandardsSettings spaceId={selectedSpaceId() ?? undefined} />
        </div>
      </section>
    );
  return (
    <section data-embedded-content="" className="rk-scroll min-h-0 flex-1 overflow-auto p-5">
      <Card className="mx-auto max-w-[760px] gap-4 p-6 text-body leading-relaxed sm:p-8 [&_pre]:whitespace-pre-wrap [&_pre]:wrap-anywhere">
        <SectionHeading>企业规范</SectionHeading>
        <BotEnterpriseStandard spaceId={selectedSpaceId() ?? undefined} />
      </Card>
    </section>
  );
}
