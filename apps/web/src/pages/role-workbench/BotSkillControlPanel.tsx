import { Badge, Button, Input, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Notice } from "../../components/Notice";
import { useQueryUserId } from "../../lib/query/query";

export class ManagementError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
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
    const data = await response.json();
    if (!response.ok)
      throw new ManagementError(
        response.status,
        [
          data.error ?? "操作失败",
          data.inUseBots?.join("、"),
          data.openWorks?.length ? `未结工作单 ${data.openWorks}` : "",
          data.workflows?.length ? `引用工作流 ${data.workflows}` : "",
        ]
          .filter(Boolean)
          .join("， "),
      );
    return data;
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
  sourceKind: "official" | "custom" | "trained";
};
type Row = Item & {
  role: string;
  kind: "role_required" | "role_optional" | "direct";
  state: string;
  active: boolean;
  canToggle: boolean;
  lockReason?: string;
  paramOverrides?: Record<string, unknown>;
  botParams?: Record<string, unknown>;
};
const source = { official: "官方", trained: "训练", custom: "自建" };
const version = (item: Item) => `${source[item.sourceKind]}， ${item.version.slice(0, 12)}`;
export function BotSkillControlPanel({ space, botId }: { space: string; botId: string }) {
  const { query, mutation } = useManagement<{
    items: Row[];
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
  if (!data)
    return <p role="status">{query.isError ? "当前 Bot 无可管理的技能" : "读取技能中…"}</p>;
  const busy = mutation.isPending || query.isFetching;
  const apply = (
    item: Item,
    action: string,
    expectedRevision: number,
    paramOverrides?: unknown,
  ) => {
    const { skill, version, sourceKind } = item;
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
  const options = data.catalog.map((x) => ({ label: `${x.name}， ${version(x)}`, value: x.skill }));
  const adding = dialog?.action === "mount";
  const editing = dialog?.action === "update_params";
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <SectionHeading>当前 Bot 的技能</SectionHeading>
        <Button
          size="sm"
          disabled={busy || !data.catalog.length}
          onClick={() => {
            mutation.reset();
            setParams("");
            setDialog({ item: data.catalog[0]!, action: "mount", revision: data.revision });
          }}
        >
          挂载技能
        </Button>
      </div>
      {!dialog && mutation.error && <Notice tone="error">{mutation.error.message}</Notice>}
      {data.items.length === 0 && <p>当前 Bot 尚无挂载技能</p>}
      {data.items.map((row) => (
        <article
          key={[row.skill, row.role, row.version].join("/")}
          className="flex flex-wrap items-center justify-between gap-3 border-b pb-3"
        >
          <div>
            <strong>{row.name}</strong>{" "}
            <Badge variant="secondary">
              {row.state === "paused" ? "已停用" : row.active ? "已启用" : "不可用"}
            </Badge>
            <p className="text-body-sm text-muted-foreground" title={row.version}>
              {row.role}， {version(row)}
            </p>
            {row.lockReason && <p className="text-body-sm">{row.lockReason}</p>}
            {row.paramOverrides && Object.keys(row.paramOverrides).length > 0 && (
              <details>
                <summary>生效参数</summary>
                <code className="break-all">{JSON.stringify(row.paramOverrides)}</code>
              </details>
            )}
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !row.canToggle}
              onClick={() => apply(row, row.state === "paused" ? "resume" : "pause", data.revision)}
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
                  setDialog({ item: row, action: "update_params", revision: data.revision });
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
        </article>
      ))}
      {dialog && (
        <ConfirmDialog
          title={editing ? "当前 Bot 参数" : adding ? "挂载到当前 Bot" : `卸载 ${dialog.item.name}`}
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
            (adding || editing) && (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
          }
          confirmLabel={editing ? "保存参数" : adding ? "确认挂载" : "确认卸载"}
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
              <OptionSelect
                aria-label="可用技能"
                options={options}
                value={dialog.item.skill}
                onValueChange={(v) =>
                  setDialog({
                    ...dialog,
                    item: data.catalog.find((x) => x.skill === v) ?? dialog.item,
                  })
                }
              />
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
