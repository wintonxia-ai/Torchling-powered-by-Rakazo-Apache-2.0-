import { Badge, Button, Input, OptionSelect, Progress, SectionHeading } from "@rakazo/ui-web";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Notice } from "../../components/Notice";
import { useQueryUserId } from "../../lib/query/query";

export class ManagementError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly nonJson = false,
  ) {
    super(message);
  }
}

export function friendlyNonJsonErrorMessage(status: number): string {
  if (status === 401) return "登录状态已失效（HTTP 401），请重新登录后重试";
  if (status === 403) return "服务暂时拒绝了该请求（HTTP 403），请稍后重试或联系管理员";
  if (status === 404) return "请求的接口或资源不存在（HTTP 404），请刷新页面后重试";
  if (status === 429) return "请求过于频繁（HTTP 429），请稍后再试";
  if (status === 502 || status === 503 || status === 504)
    return `服务暂时不可用（HTTP ${status}），请稍后重试`;
  if (status >= 400) return `请求未能完成（HTTP ${status}），请稍后重试或联系管理员`;
  return `服务返回了异常响应（HTTP ${status || "未知"}），请稍后重试或联系管理员`;
}

async function parseManagementResponse(response: Response): Promise<Record<string, unknown>> {
  const raw = await response.text();
  let parsed: unknown;
  try {
    parsed = raw.trim() ? JSON.parse(raw) : null;
  } catch {
    throw new ManagementError(response.status, friendlyNonJsonErrorMessage(response.status), true);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ManagementError(response.status, friendlyNonJsonErrorMessage(response.status), true);
  }
  return parsed as Record<string, unknown>;
}

export function useManagement<T>(
  route: string,
  space: string,
  botId: string,
  onChanged?: () => void,
) {
  const user = useQueryUserId();
  async function request(body?: object, signal?: AbortSignal) {
    const response = await fetch(
      "/api/v1/torchling/" +
        route +
        (!body &&
        (route === "bot-skills" ||
          route === "positions/enterprise" ||
          route === "positions/workflow")
          ? `?bot=${encodeURIComponent(botId)}`
          : ""),
      {
        method: body ? "POST" : "GET",
        cache: "no-store",
        signal,
        headers: { "x-rakazo-space-id": space, "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      },
    );
    const data = await parseManagementResponse(response);
    if (!response.ok) {
      const inUseBots = Array.isArray(data.inUseBots) ? data.inUseBots : undefined;
      const openWorks = Array.isArray(data.openWorks) ? data.openWorks : undefined;
      const workflows = Array.isArray(data.workflows) ? data.workflows : undefined;
      throw new ManagementError(
        response.status,
        [
          typeof data.error === "string" && data.error.trim() ? data.error : "操作失败",
          inUseBots?.join("、"),
          openWorks?.length ? `未结工作单 ${openWorks}` : "",
          workflows?.length ? `引用工作流 ${workflows}` : "",
        ]
          .filter(Boolean)
          .join("， "),
      );
    }
    return data as T;
  }
  const query = useQuery<T>({
    queryKey: ["torchling", route, user, space, botId],
    queryFn: ({ signal }) => request(undefined, signal),
    retry: false,
  });
  const mutation = useMutation({
    mutationFn: (body: object) => request(body),
    onSuccess: async () => {
      await query.refetch();
      onChanged?.();
    },
    onError: () => void query.refetch(),
  });
  return { query, mutation };
}

type Item = {
  skill: string;
  name: string;
  version: string;
  sourceKind: "official" | "custom" | "trained" | "platform_builtin";
};
type Row = Item & {
  role: string;
  kind: "role_required" | "role_optional" | "direct";
  state: string;
  active: boolean;
  canToggle: boolean;
  lockReason?: string;
  reason?: string;
  paramOverrides?: Record<string, unknown>;
  botParams?: Record<string, unknown>;
};
const source = {
  platform_builtin: "岗位默认",
  official: "企业官方",
  trained: "自建",
  custom: "自建",
};
const isMountableBuiltin = (skill: string) => /^builtin:(?:torchling|office):/i.test(skill.trim());
const version = (item: Item) =>
  isMountableBuiltin(item.skill) && item.sourceKind === "official"
    ? "官方内置"
    : source[item.sourceKind];

type ProjectedSkill = {
  skill: string;
  name?: string;
  version?: string;
  reason?: string;
  kind?: Row["kind"];
};
type Projection = {
  active: ProjectedSkill[];
  suspended: ProjectedSkill[];
  governance: ProjectedSkill[];
  limit: number;
  reason?: string;
};
const governance = (item: ProjectedSkill) => item.skill.trim().startsWith("platform:gov:");
const protectedSkill = (item: Item) =>
  item.sourceKind === "platform_builtin" ||
  (/^(?:platform|builtin):/i.test(item.skill.trim()) && !isMountableBuiltin(item.skill));

export function groupSkills(items: Row[], projection?: Projection) {
  const active = projection?.active ?? items.filter((row) => row.active && row.state === "enabled");
  const suspended = projection?.suspended ?? items.filter((row) => row.state === "suspended");
  const activeKeys = new Set(active.filter((row) => !governance(row)).map((row) => row.skill));
  const suspendedById = new Map(suspended.map((row) => [row.skill, row]));
  const bySkill = new Map(items.map((row) => [row.skill, row]));
  const governanceRows = [
    ...new Map(
      [
        ...(projection?.governance ?? items.filter(governance)),
        ...active.filter(governance),
        ...suspended.filter(governance),
      ].map((row) => [row.skill, row]),
    ).values(),
  ];
  // The governance router is an index. Other active governance documents use slots.
  const occupied = new Set(activeKeys);
  for (const row of [...(projection?.governance ?? []), ...active.filter(governance)]) {
    if (row.skill !== "platform:gov:router" && !suspendedById.has(row.skill))
      occupied.add(row.skill);
  }
  // A projection grants visibility, never write access. Only management rows may carry controls.
  const rows = items
    .filter((row) => !governance(row))
    .map((row) => ({
      ...row,
      active: row.active && activeKeys.has(row.skill) && !suspendedById.has(row.skill),
      reason: suspendedById.get(row.skill)?.reason ?? row.reason,
      state: row.state !== "paused" && suspendedById.has(row.skill) ? "suspended" : row.state,
      canToggle: row.canToggle === true && !protectedSkill(row),
    }));
  for (const projected of [...active, ...suspended]) {
    if (governance(projected) || bySkill.has(projected.skill)) continue;
    rows.push({
      skill: projected.skill,
      name: projected.name ?? "岗位技能",
      version: projected.version ?? "",
      role: "岗位默认",
      kind: projected.kind ?? "role_required",
      sourceKind: "official",
      state: suspendedById.has(projected.skill) ? "suspended" : "enabled",
      active: activeKeys.has(projected.skill),
      canToggle: false,
      reason: projected.reason,
    });
  }
  return { count: occupied.size, governanceRows, rows };
}
export function BotSkillControlPanel({ space, botId }: { space: string; botId: string }) {
  const { query, mutation } = useManagement<{
    items: Row[];
    projection?: Projection;
    catalog: Item[];
    revision: number;
    affectedTasks: number;
  }>("bot-skills", space, botId);
  const [dialog, setDialog] = useState<{
    item: Item;
    revision: number;
    action: "mount" | "unbind" | "update_params";
  }>();
  const [params, setParams] = useState("");
  const { data } = query;
  if (query.isError) {
    if (query.error instanceof ManagementError && query.error.nonJson) {
      return <Notice tone="error">{query.error.message}</Notice>;
    }
    return <p role="status">当前 Bot 无可管理的技能</p>;
  }
  if (!data) return <p role="status">读取技能中…</p>;
  const { count, governanceRows, rows } = groupSkills(data.items, data.projection);
  const catalog = data.catalog.filter((row) => !protectedSkill(row));
  const busy = mutation.isPending || query.isFetching;

  const apply = (
    item: Item,
    action: string,
    expectedRevision: number,
    paramOverrides?: unknown,
  ) => {
    if (busy || protectedSkill(item) || expectedRevision !== data.revision) return;
    const { skill, version, sourceKind } = item;
    if (
      action === "mount"
        ? !catalog.some((c) => c.skill === skill && c.version === version)
        : !rows.some((r) => r.skill === skill && r.version === version && r.canToggle)
    )
      return;
    mutation.mutate(
      { botId, action, skill, version, sourceKind, expectedRevision, paramOverrides },
      { onSuccess: () => setDialog(undefined) },
    );
  };
  let parsed: unknown;
  try {
    parsed = JSON.parse(params.trim() || "{}");
  } catch {
    parsed = null;
  }
  const options = catalog.map((x) => ({
    label: `${x.name} · ${version(x)}`,
    value: x.skill,
  }));
  const adding = dialog?.action === "mount";
  const editing = dialog?.action === "update_params";
  const emptyCatalogHint =
    data.projection?.reason === "公共服务"
      ? "暂无可添加的企业官方技能，请先在技能中心启用"
      : "当前暂无可添加的新技能";
  return (
    <section className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <SectionHeading>已激活 {count} / 5 槽</SectionHeading>
          <p className="text-body-sm text-muted-foreground">
            岗位默认技能自动配备，另可按需手动添加单 Bot 技能，最多同时生效 5 项
          </p>
        </div>
        <div className="flex min-w-0 flex-col items-end gap-1">
          <Button
            size="sm"
            disabled={busy || !catalog.length}
            onClick={() => {
              mutation.reset();
              setParams("");
              setDialog({ item: catalog[0]!, action: "mount", revision: data.revision });
            }}
          >
            添加技能
          </Button>
          {!catalog.length && (
            <p className="max-w-xs text-right text-body-sm text-muted-foreground">
              {emptyCatalogHint}
            </p>
          )}
        </div>
      </div>
      {!dialog && mutation.error && <Notice tone="error">{mutation.error.message}</Notice>}
      <Progress className="w-full" aria-label="已激活技能槽位" value={count} max={5} />
      {count > 5 && <Notice tone="warning">技能数量超过五项，请核对生效列表。</Notice>}
      {(["岗位技能", "平台治理", "单 Bot 技能"] as const).map((group) => {
        if (group === "平台治理")
          return (
            <section key={group} className="space-y-2">
              <SectionHeading>平台治理 · 只读</SectionHeading>
              {governanceRows.length ? (
                <ul>
                  {governanceRows.map((row) => (
                    <li key={row.skill}>
                      {row.skill === "platform:gov:router" ? "治理路由" : row.name || "治理技能"}
                      {row.reason && (
                        <p className="text-body-sm text-muted-foreground">暂挂 · {row.reason}</p>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-body-sm text-muted-foreground">暂无治理技能</p>
              )}
            </section>
          );
        const entries = rows.filter((row) =>
          group === "单 Bot 技能" ? row.kind === "direct" : row.kind !== "direct",
        );
        return (
          <section key={group} className="space-y-3">
            <SectionHeading>{group}</SectionHeading>
            {!entries.length && <p className="text-body-sm text-muted-foreground">暂无{group}</p>}
            {entries.map((row) => (
              <article
                key={[row.skill, row.role, row.version].join("/")}
                className="flex flex-wrap items-center justify-between gap-3 border-b pb-3"
              >
                <div>
                  <strong>{row.name}</strong>{" "}
                  <Badge variant="secondary">
                    {row.state === "suspended"
                      ? "暂挂"
                      : row.state === "paused"
                        ? "已停用"
                        : row.active
                          ? "已启用"
                          : "不可用"}
                  </Badge>
                  <p
                    className="text-body-sm text-muted-foreground"
                    title={row.version || undefined}
                  >
                    {row.role}
                    {row.sourceKind && ` · ${version(row)}`}
                  </p>
                  {row.reason && <p className="text-body-sm text-muted-foreground">{row.reason}</p>}
                  {row.lockReason && <p className="text-body-sm">{row.lockReason}</p>}
                  {row.paramOverrides && Object.keys(row.paramOverrides).length > 0 && (
                    <details>
                      <summary>生效参数</summary>
                      <code className="break-all">{JSON.stringify(row.paramOverrides)}</code>
                    </details>
                  )}
                </div>
                {row.canToggle && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy || !row.canToggle}
                      onClick={() =>
                        apply(row, row.state === "paused" ? "resume" : "pause", data.revision)
                      }
                    >
                      {row.state === "paused" ? "启用" : "停用"}
                    </Button>
                    {row.canToggle && row.state === "enabled" && row.active && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          mutation.reset();
                          setParams(JSON.stringify(row.botParams ?? {}));
                          setDialog({
                            item: row,
                            action: "update_params",
                            revision: data.revision,
                          });
                        }}
                      >
                        修改参数
                      </Button>
                    )}
                    {row.kind === "direct" && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy || !row.canToggle}
                        onClick={() => {
                          mutation.reset();
                          setDialog({ item: row, action: "unbind", revision: data.revision });
                        }}
                      >
                        卸载
                      </Button>
                    )}
                  </div>
                )}
              </article>
            ))}
          </section>
        );
      })}
      {dialog && (
        <ConfirmDialog
          title={
            editing ? "当前 Bot 参数" : adding ? "为当前助手添加技能" : `卸载 ${dialog.item.name}`
          }
          variant={adding || editing ? "default" : "destructive"}
          description={
            editing
              ? "同版本同名参数优先使用当前 Bot 的值，重置后恢复岗位设置。"
              : adding
                ? "仅影响当前 Bot。"
                : `影响关联任务 ${data.affectedTasks} 条。不会删除原技能。`
          }
          busy={busy}
          error={mutation.error?.message}
          confirmDisabled={
            dialog.revision !== data.revision ||
            ((adding || editing) &&
              (!parsed || typeof parsed !== "object" || Array.isArray(parsed)))
          }
          confirmLabel={editing ? "保存参数" : adding ? "确认添加" : "确认卸载"}
          onCancel={() => {
            mutation.reset();
            setDialog(undefined);
          }}
          onConfirm={() =>
            apply(
              dialog.item,
              dialog.action,
              dialog.revision,
              adding || editing ? parsed : undefined,
            )
          }
        >
          {dialog.revision !== data.revision && (
            <Notice tone="warning">技能列表已更新，请关闭后重新选择。</Notice>
          )}
          {editing && (
            <div className="space-y-2">
              <label htmlFor="torch-bot-param">Bot 参数（JSON 对象）</label>
              <Input
                id="torch-bot-param"
                value={params}
                onChange={(e) => setParams(e.target.value)}
              />
              {!parsed && <p role="alert">请填写有效 JSON 对象</p>}
              <Button variant="outline" size="sm" disabled={busy} onClick={() => setParams("{}")}>
                重置 Bot 参数
              </Button>
            </div>
          )}
          {adding && (
            <>
              <div title={dialog.item.version}>
                <OptionSelect
                  aria-label="可用技能"
                  options={options}
                  value={dialog.item.skill}
                  onValueChange={(v) =>
                    setDialog({
                      ...dialog,
                      item: catalog.find((x) => x.skill === v) ?? dialog.item,
                    })
                  }
                />
              </div>
              <details>
                <summary>可选参数</summary>
                <label htmlFor="torch-ctl-1">
                  JSON 对象
                  <Input
                    id="torch-ctl-1"
                    value={params}
                    onChange={(e) => setParams(e.target.value)}
                    placeholder='{"language":"zh"}'
                  />
                </label>
                {!parsed && <p role="alert">请填写有效 JSON 对象</p>}
              </details>
            </>
          )}
        </ConfirmDialog>
      )}
    </section>
  );
}
