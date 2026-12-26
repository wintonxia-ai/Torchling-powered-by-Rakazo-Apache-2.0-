import type { SkillDisplayLane, SkillMountPolicy } from "@rakazo/contracts";
import { classifySkillDisplay, ORG_SKILL_PACKS } from "@rakazo/contracts";
import { Badge, Button, Input, OptionSelect, Progress, SectionHeading } from "@rakazo/ui-web";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Notice } from "../../components/Notice";
import { SpaLink } from "../../components/SpaLink";
import { useQueryUserId } from "../../lib/query/query";
import { SkillBadges } from "../space/skill-card";

function OrganizationSkills({ hideOrgLink = false }: { hideOrgLink?: boolean }) {
  return (
    <details className="space-y-2 rounded-md border p-3 text-body-sm">
      <summary className="cursor-pointer font-medium">
        多 Bot 组织技能（{ORG_SKILL_PACKS.length} 项，随 AI 组织成套加载，不占 5 槽）
      </summary>
      <p>
        组织技能由多席协作完成，不支持单 Bot 散挂。
        {!hideOrgLink && (
          <SpaLink to="/w/org/ai-orgs" className="underline">
            查看 AI 组织
          </SpaLink>
        )}
      </p>
      <ul className="list-disc space-y-1 ps-5 text-muted-foreground">
        {ORG_SKILL_PACKS.map((pack) => (
          <li key={pack.id}>{pack.name}</li>
        ))}
      </ul>
    </details>
  );
}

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

type LifecycleState = "active" | "paused" | "overflow_suspended";
type SlotSummary = {
  used: number;
  limit: number;
  remaining: number;
};
type Item = {
  skill: string;
  name: string;
  version: string;
  mountPolicy?: SkillMountPolicy;
  sourceKind: "official" | "custom" | "trained" | "platform_builtin";
};
type Row = Item & {
  role: string;
  kind: "role_required" | "role_optional" | "direct";
  state: string;
  active: boolean;
  canToggle: boolean;
  lifecycleState?: LifecycleState;
  canEvict?: boolean;
  lockReason?: string;
  reason?: string;
  paramOverrides?: Record<string, unknown>;
  botParams?: Record<string, unknown>;
};
type GroupedRow = Row & {
  lifecycleState: LifecycleState;
  canEvict: boolean;
};
const isMountableBuiltin = (skill: string) => /^builtin:(?:torchling|office):/i.test(skill.trim());
const display = (item: Item) =>
  classifySkillDisplay({
    id: item.skill,
    name: item.name,
    sourceKind: item.sourceKind,
    source: item.sourceKind === "custom" || item.sourceKind === "trained" ? "user" : "builtin",
    restrictedRoleOnly: item.mountPolicy === "role_restricted",
  });
const LANE_ORDER: SkillDisplayLane[] = ["official", "enterprise", "custom", "trained"];
const LANE_TITLE: Record<SkillDisplayLane, string> = {
  official: "官方技能",
  enterprise: "企业技能",
  custom: "自建技能",
  trained: "Bot 自训练",
};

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
  !display(item).consumesSlot ||
  (/^(?:platform|builtin):/i.test(item.skill.trim()) && !isMountableBuiltin(item.skill));

export function groupSkills(items: Row[], projection?: Projection, slotSummary?: SlotSummary) {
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
  const occupied = [...activeKeys].filter((id) => classifySkillDisplay({ id }).consumesSlot);
  const limit = slotSummary?.limit ?? projection?.limit ?? 5;
  const count = slotSummary?.used ?? occupied.length;
  const remaining = slotSummary?.remaining ?? Math.max(0, limit - count);
  const evaluator = limit === 3;
  // A projection grants visibility, never write access. Only management rows may carry controls.
  const rows: GroupedRow[] = items
    .filter((row) => !governance(row))
    .map((row) => {
      const isLiveActive =
        row.state !== "paused" &&
        row.active &&
        activeKeys.has(row.skill) &&
        !suspendedById.has(row.skill);
      const nextState =
        row.state !== "paused" && suspendedById.has(row.skill) ? "suspended" : row.state;
      const lifecycleState: LifecycleState =
        row.lifecycleState ??
        (nextState === "paused" ? "paused" : isLiveActive ? "active" : "overflow_suspended");
      const canToggle = row.canToggle === true && !protectedSkill(row);
      const canEvict =
        typeof row.canEvict === "boolean"
          ? row.canEvict && lifecycleState === "active" && !protectedSkill(row) && !evaluator
          : lifecycleState === "active" && canToggle && !evaluator;
      return {
        ...row,
        active: isLiveActive,
        reason: suspendedById.get(row.skill)?.reason ?? row.reason,
        state: nextState,
        canToggle,
        lifecycleState,
        canEvict,
      };
    });
  for (const projected of [...active, ...suspended]) {
    if (governance(projected) || bySkill.has(projected.skill)) continue;
    const isSuspended = suspendedById.has(projected.skill);
    const isActive = activeKeys.has(projected.skill) && !isSuspended;
    rows.push({
      skill: projected.skill,
      name: projected.name ?? "岗位技能",
      version: projected.version ?? "",
      role: "岗位默认",
      kind: projected.kind ?? "role_required",
      sourceKind: "official",
      state: isSuspended ? "suspended" : "enabled",
      active: isActive,
      canToggle: false,
      lifecycleState: isActive ? "active" : "overflow_suspended",
      canEvict: false,
      reason: projected.reason,
    });
  }
  const activeRows = rows.filter((row) => row.lifecycleState === "active");
  const inactiveRows = rows.filter((row) => row.lifecycleState !== "active");
  const evictableRows = activeRows.filter((row) => row.canEvict);
  return {
    count,
    limit,
    remaining,
    governanceRows,
    rows,
    activeRows,
    inactiveRows,
    evictableRows,
  };
}

type DialogState =
  | {
      action: "mount";
      item: Item;
      revision: number;
      strategy: "mount_active" | "swap" | "mount_paused";
      evictSkill: string;
    }
  | {
      action: "swap_resume";
      item: GroupedRow;
      revision: number;
      evictSkill: string;
    }
  | {
      action: "update_params";
      item: GroupedRow;
      revision: number;
    }
  | {
      action: "unbind";
      item: GroupedRow;
      revision: number;
    };

export function BotSkillControlPanel({
  space,
  botId,
  hideOrgLink = false,
  embeddedInWorkbench = false,
}: {
  space: string;
  botId: string;
  hideOrgLink?: boolean;
  embeddedInWorkbench?: boolean;
}) {
  const hideJump = hideOrgLink || embeddedInWorkbench;
  const { query, mutation } = useManagement<{
    items: Row[];
    projection?: Projection;
    slotSummary?: SlotSummary;
    catalog: Item[];
    revision: number;
    affectedTasks: number;
  }>("bot-skills", space, botId);
  const [dialog, setDialog] = useState<DialogState>();
  const [params, setParams] = useState("");
  const { data } = query;
  if (query.isError) {
    if (
      query.error instanceof ManagementError &&
      (query.error.nonJson || query.error.status === 403)
    ) {
      return <Notice tone="error">{query.error.message}</Notice>;
    }
    return <p role="status">当前 Bot 无可管理的技能</p>;
  }
  if (!data) return <p role="status">读取技能中…</p>;
  const { count, limit, remaining, governanceRows, rows, activeRows, inactiveRows, evictableRows } =
    groupSkills(data.items, data.projection, data.slotSummary);
  const isFull = remaining === 0;
  const catalog = data.catalog.filter(
    (row) => !protectedSkill(row) && !display(row).hiddenInCatalog,
  );
  const busy = mutation.isPending || query.isFetching;

  const apply = (
    item: Item,
    action: string,
    expectedRevision: number,
    paramOverrides?: unknown,
    initialState?: "enabled" | "paused",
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
      {
        botId,
        action,
        skill,
        version,
        sourceKind,
        expectedRevision,
        ...(paramOverrides !== undefined ? { paramOverrides } : {}),
        ...(action === "mount" && initialState ? { initialState } : {}),
      },
      { onSuccess: () => setDialog(undefined) },
    );
  };

  const applySwap = (
    evict: GroupedRow,
    target: Item,
    mode: "mount" | "resume",
    expectedRevision: number,
    paramOverrides?: unknown,
  ) => {
    if (
      busy ||
      protectedSkill(evict) ||
      protectedSkill(target) ||
      !evict.canEvict ||
      expectedRevision !== data.revision
    )
      return;
    if (
      mode === "mount"
        ? !catalog.some((c) => c.skill === target.skill && c.version === target.version)
        : !rows.some((r) => r.skill === target.skill && r.version === target.version && r.canToggle)
    )
      return;
    mutation.mutate(
      {
        botId,
        action: "swap",
        expectedRevision,
        evict: {
          skill: evict.skill,
          version: evict.version,
          sourceKind: evict.sourceKind,
        },
        target: {
          skill: target.skill,
          version: target.version,
          sourceKind: target.sourceKind,
          mode,
          ...(mode === "mount" && paramOverrides !== undefined ? { paramOverrides } : {}),
        },
      },
      { onSuccess: () => setDialog(undefined) },
    );
  };

  const openMountDialog = (item: Item) => {
    mutation.reset();
    setParams("");
    const defaultEvict = evictableRows[0]?.skill ?? "";
    const strategy = isFull ? (defaultEvict ? "swap" : "mount_paused") : "mount_active";
    setDialog({
      action: "mount",
      item,
      revision: data.revision,
      strategy,
      evictSkill: defaultEvict,
    });
  };

  let parsed: unknown;
  try {
    parsed = JSON.parse(params.trim() || "{}");
  } catch {
    parsed = null;
  }
  const validParams = !!parsed && typeof parsed === "object" && !Array.isArray(parsed);
  const options = catalog.map((x) => ({
    label: `${x.name}，${display(x).badge}`,
    value: x.skill,
  }));
  const catalogGroups = LANE_ORDER.map((lane) => ({
    lane,
    title: LANE_TITLE[lane],
    items: catalog.filter((item) => display(item).lane === lane),
  })).filter((group) => group.items.length);
  const adding = dialog?.action === "mount";
  const editing = dialog?.action === "update_params";
  const swappingResume = dialog?.action === "swap_resume";
  const selectedEvict =
    dialog && (dialog.action === "mount" || dialog.action === "swap_resume")
      ? evictableRows.find((r) => r.skill === dialog.evictSkill)
      : undefined;
  const needsEvict =
    swappingResume || (adding && dialog.action === "mount" && dialog.strategy === "swap");

  const emptyCatalogHint =
    data.projection?.reason === "公共服务"
      ? "暂无可添加的技能，请先在技能中心启用"
      : "当前暂无可添加的新技能";

  const dialogTitle = editing
    ? "当前 Bot 参数"
    : adding
      ? "为当前助手添加技能"
      : swappingResume
        ? `替换进槽 · 启用 ${dialog.item.name}`
        : dialog
          ? `卸载 ${dialog.item.name}`
          : "";

  const dialogDescription = editing
    ? "同版本同名参数优先使用当前 Bot 的值，重置后恢复岗位设置。"
    : adding
      ? isFull
        ? `常驻激活槽已满（${count} / ${limit} 槽），请选择替换一项活跃技能进槽，或仅安装并保持停用（不占槽）。`
        : `仅影响当前 Bot。当前剩余 ${remaining} 个槽位可用。`
      : swappingResume
        ? `常驻激活槽已满（${count} / ${limit} 槽），请选择要移出槽位的活跃技能（移出后保留参数、不会卸载），再将「${dialog.item.name}」启用进槽。`
        : `影响关联任务 ${data.affectedTasks} 条。不会删除原技能。`;

  const dialogConfirmLabel = editing
    ? "保存参数"
    : swappingResume
      ? "确认替换并启用"
      : adding
        ? dialog.strategy === "swap"
          ? "替换并启用进槽"
          : dialog.strategy === "mount_paused"
            ? "仅安装并保持停用"
            : "确认添加"
        : "确认卸载";

  const confirmDialogAction = () => {
    if (!dialog) return;
    if (dialog.action === "update_params") {
      apply(dialog.item, "update_params", dialog.revision, parsed);
      return;
    }
    if (dialog.action === "unbind") {
      apply(dialog.item, "unbind", dialog.revision);
      return;
    }
    if (dialog.action === "swap_resume") {
      if (!selectedEvict) return;
      applySwap(selectedEvict, dialog.item, "resume", dialog.revision);
      return;
    }
    if (dialog.strategy === "swap") {
      if (!selectedEvict) return;
      applySwap(selectedEvict, dialog.item, "mount", dialog.revision, parsed);
      return;
    }
    apply(
      dialog.item,
      "mount",
      dialog.revision,
      parsed,
      dialog.strategy === "mount_paused" ? "paused" : "enabled",
    );
  };

  return (
    <section className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <SectionHeading>
            常驻激活槽（{count} / {limit} 槽）
          </SectionHeading>
          <p className="text-body-sm text-muted-foreground">
            岗位默认技能自动配备，另可按需手动添加单 Bot 技能，最多同时生效 {limit} 项
          </p>
          <p className="text-body-sm text-muted-foreground">
            {remaining > 0
              ? `剩余 ${remaining} 槽可用`
              : "槽位已满，新增或启用技能时可替换现有活跃项或先停用备选"}
          </p>
        </div>
        <div className="flex min-w-0 flex-col items-end gap-1">
          <Button
            size="sm"
            disabled={busy || !catalog.length}
            onClick={() => openMountDialog(catalog[0]!)}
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
      <Progress
        className="w-full"
        aria-label="已激活技能槽位"
        value={Math.min(count, limit)}
        max={limit}
      />
      {count > limit && <Notice tone="warning">技能数量超过 {limit} 项，请核对生效列表。</Notice>}

      <section className="space-y-3" aria-label="常驻激活槽技能列表">
        <SectionHeading>常驻激活槽 · 生效中（{activeRows.length}）</SectionHeading>
        {!activeRows.length && (
          <p className="text-body-sm text-muted-foreground">暂无生效中的常驻技能</p>
        )}
        {activeRows.map((row) => (
          <article
            key={[row.skill, row.role, row.version].join("/")}
            className="flex flex-wrap items-center justify-between gap-3 border-b pb-3"
          >
            <div>
              <strong>{row.name}</strong> <Badge variant="secondary">生效中</Badge>
              <p className="text-body-sm text-muted-foreground" title={row.version || undefined}>
                {row.role} <SkillBadges meta={display(row)} />
              </p>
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
                  title="移出槽位、保留参数"
                  disabled={busy || !row.canToggle}
                  onClick={() => apply(row, "pause", data.revision)}
                >
                  停用
                </Button>
                {(row.kind === "direct" || row.botParams !== undefined) && (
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

      <section className="space-y-3" aria-label="已装按需停用技能列表">
        <SectionHeading>已装 · 按需停用（不占槽）</SectionHeading>
        {!inactiveRows.length && (
          <p className="text-body-sm text-muted-foreground">暂无已停用或超槽暂挂技能</p>
        )}
        {inactiveRows.map((row) => (
          <article
            key={[row.skill, row.role, row.version].join("/")}
            className="flex flex-wrap items-center justify-between gap-3 border-b pb-3"
          >
            <div>
              <strong>{row.name}</strong>{" "}
              <Badge variant="secondary">
                {row.lifecycleState === "overflow_suspended" ? "超槽暂挂" : "已停用 · 不占槽"}
              </Badge>
              <p className="text-body-sm text-muted-foreground" title={row.version || undefined}>
                {row.role} <SkillBadges meta={display(row)} />
              </p>
              {row.reason && <p className="text-body-sm text-muted-foreground">{row.reason}</p>}
              {row.lockReason && <p className="text-body-sm">{row.lockReason}</p>}
              {row.paramOverrides && Object.keys(row.paramOverrides).length > 0 && (
                <details>
                  <summary>已保留参数</summary>
                  <code className="break-all">{JSON.stringify(row.paramOverrides)}</code>
                </details>
              )}
            </div>
            {row.canToggle && (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={
                    busy ||
                    !row.canToggle ||
                    (!isFull && row.lifecycleState === "overflow_suspended")
                  }
                  onClick={() => {
                    if (!isFull && row.lifecycleState === "paused") {
                      apply(row, "resume", data.revision);
                      return;
                    }
                    mutation.reset();
                    setDialog({
                      action: "swap_resume",
                      item: row,
                      revision: data.revision,
                      evictSkill: evictableRows[0]?.skill ?? "",
                    });
                  }}
                >
                  启用进槽
                </Button>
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

      <section className="space-y-3" aria-label="添加技能候选目录">
        <SectionHeading>添加技能候选目录</SectionHeading>
        {!catalog.length ? (
          <p className="text-body-sm text-muted-foreground">{emptyCatalogHint}</p>
        ) : (
          <div className="space-y-4">
            {catalogGroups.map((group) => (
              <section key={group.lane} className="space-y-2" aria-label={group.title}>
                <SectionHeading>{group.title}</SectionHeading>
                {group.items.map((item) => (
                  <article
                    key={[item.skill, item.version].join("/")}
                    className="flex flex-wrap items-center justify-between gap-3 border-b pb-2"
                  >
                    <div>
                      <strong>{item.name}</strong> <SkillBadges meta={display(item)} />
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => openMountDialog(item)}
                    >
                      {isFull ? "替换或停用安装" : "安装"}
                    </Button>
                  </article>
                ))}
              </section>
            ))}
          </div>
        )}
      </section>

      <details className="space-y-2 rounded-md border p-3">
        <summary className="cursor-pointer font-medium">
          平台治理 · 只读（{governanceRows.length}）
        </summary>
        {governanceRows.length ? (
          <ul className="mt-2 space-y-1">
            {governanceRows.map((row) => (
              <li key={row.skill} className="text-body-sm">
                {row.skill === "platform:gov:router" ? "治理路由" : row.name || "治理技能"}{" "}
                <SkillBadges meta={classifySkillDisplay({ id: row.skill })} />
                {row.reason && (
                  <p className="text-body-sm text-muted-foreground">暂挂 · {row.reason}</p>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-body-sm text-muted-foreground">暂无治理技能</p>
        )}
      </details>

      <OrganizationSkills hideOrgLink={hideJump} />
      {dialog && (
        <ConfirmDialog
          title={dialogTitle}
          variant={dialog.action === "unbind" ? "destructive" : "default"}
          description={dialogDescription}
          busy={busy}
          error={mutation.error?.message}
          confirmDisabled={
            dialog.revision !== data.revision ||
            ((adding || editing) && !validParams) ||
            (needsEvict && !selectedEvict)
          }
          confirmLabel={dialogConfirmLabel}
          onCancel={() => {
            mutation.reset();
            setDialog(undefined);
          }}
          onConfirm={confirmDialogAction}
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
              {!validParams && <p role="alert">请填写有效 JSON 对象</p>}
              <Button variant="outline" size="sm" disabled={busy} onClick={() => setParams("{}")}>
                重置 Bot 参数
              </Button>
            </div>
          )}
          {adding && (
            <div className="space-y-3">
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
              <SkillBadges meta={display(dialog.item)} />
              {isFull ? (
                <fieldset className="space-y-2 rounded-md border p-3">
                  <legend className="px-1 text-body-sm font-medium">满槽处理方式</legend>
                  <label className="flex items-start gap-2 text-body-sm">
                    <input
                      type="radio"
                      name="torch-mount-strategy"
                      value="swap"
                      disabled={busy || evictableRows.length === 0}
                      checked={dialog.strategy === "swap"}
                      onChange={() =>
                        setDialog({
                          ...dialog,
                          strategy: "swap",
                          evictSkill: dialog.evictSkill || (evictableRows[0]?.skill ?? ""),
                        })
                      }
                    />
                    <span>
                      <strong>替换某项进槽</strong>
                      <span className="block text-muted-foreground">
                        将选中的活跃技能移出槽位（保留参数、不卸载），同时启用当前新技能
                      </span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2 text-body-sm">
                    <input
                      type="radio"
                      name="torch-mount-strategy"
                      value="mount_paused"
                      disabled={busy}
                      checked={dialog.strategy === "mount_paused"}
                      onChange={() => setDialog({ ...dialog, strategy: "mount_paused" })}
                    />
                    <span>
                      <strong>仅安装并保持停用（不占槽）</strong>
                      <span className="block text-muted-foreground">
                        归入「已装 · 按需停用」区，不影响当前生效的 {limit} 项技能
                      </span>
                    </span>
                  </label>
                </fieldset>
              ) : (
                <fieldset className="space-y-2 rounded-md border p-3">
                  <legend className="px-1 text-body-sm font-medium">安装后状态</legend>
                  <label className="flex items-center gap-2 text-body-sm">
                    <input
                      type="radio"
                      name="torch-mount-strategy"
                      value="mount_active"
                      disabled={busy}
                      checked={dialog.strategy === "mount_active"}
                      onChange={() => setDialog({ ...dialog, strategy: "mount_active" })}
                    />
                    <span>立即启用进槽（剩余 {remaining} 槽）</span>
                  </label>
                  <label className="flex items-center gap-2 text-body-sm">
                    <input
                      type="radio"
                      name="torch-mount-strategy"
                      value="mount_paused"
                      disabled={busy}
                      checked={dialog.strategy === "mount_paused"}
                      onChange={() => setDialog({ ...dialog, strategy: "mount_paused" })}
                    />
                    <span>仅安装并保持停用（不占槽）</span>
                  </label>
                </fieldset>
              )}
              {dialog.strategy === "swap" && (
                <fieldset className="space-y-2 rounded-md border p-3">
                  <legend className="px-1 text-body-sm font-medium">
                    选择要移出槽位的活跃技能
                  </legend>
                  {evictableRows.length === 0 ? (
                    <Notice tone="warning">
                      当前活跃槽位均为不可替换项，请选择「仅安装并保持停用（不占槽）」。
                    </Notice>
                  ) : (
                    evictableRows.map((ev) => (
                      <label
                        key={ev.skill}
                        className="flex items-start gap-2 text-body-sm"
                        title={ev.version || undefined}
                      >
                        <input
                          type="radio"
                          name="torch-evict-skill"
                          value={ev.skill}
                          disabled={busy}
                          checked={dialog.evictSkill === ev.skill}
                          onChange={() => setDialog({ ...dialog, evictSkill: ev.skill })}
                        />
                        <span>
                          <strong>{ev.name}</strong>
                          <span className="block text-muted-foreground">
                            {ev.role}，{display(ev).badge}（移出槽位、保留参数）
                          </span>
                        </span>
                      </label>
                    ))
                  )}
                </fieldset>
              )}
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
                {!validParams && <p role="alert">请填写有效 JSON 对象</p>}
              </details>
              <OrganizationSkills hideOrgLink={hideJump} />
            </div>
          )}
          {swappingResume && (
            <fieldset className="space-y-2 rounded-md border p-3">
              <legend className="px-1 text-body-sm font-medium">选择要移出槽位的活跃技能</legend>
              {evictableRows.length === 0 ? (
                <Notice tone="warning">当前活跃槽位均为不可替换项，无法替出进槽。</Notice>
              ) : (
                evictableRows.map((ev) => (
                  <label
                    key={ev.skill}
                    className="flex items-start gap-2 text-body-sm"
                    title={ev.version || undefined}
                  >
                    <input
                      type="radio"
                      name="torch-evict-skill"
                      value={ev.skill}
                      disabled={busy}
                      checked={dialog.evictSkill === ev.skill}
                      onChange={() => setDialog({ ...dialog, evictSkill: ev.skill })}
                    />
                    <span>
                      <strong>{ev.name}</strong>
                      <span className="block text-muted-foreground">
                        {ev.role}，{display(ev).badge}（移出槽位、保留参数）
                      </span>
                    </span>
                  </label>
                ))
              )}
            </fieldset>
          )}
        </ConfirmDialog>
      )}
    </section>
  );
}
