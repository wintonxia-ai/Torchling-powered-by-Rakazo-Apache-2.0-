import { OPENAI_COMPATIBLE_PROVIDER_ID } from "@rakazo/contracts";
import { Button, Field, FieldGroup, FieldLabel, Input, OptionSelect, toast } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Notice } from "../../components/Notice";
import { SettingsGroup, SettingsRow } from "../../components/settings/SettingsRows";
import type { RpcClient } from "../../lib/query/rpc";
import { useSpaceRpc } from "../../lib/query/space-rpc";

type Api = RpcClient["models"]["organizationConnections"];
type Pool = Awaited<ReturnType<Api["pool"]>>;
type Command = Parameters<Api["managePool"]>[0];
type Connection = Pool["connections"][number];
type Role = Pool["roles"][number]["role"];
const purposes = { main: "主模型", approval: "审批", computer: "电脑", media: "媒体" } as const;
const providers = [
  { value: "xiaomi", label: "小米 MiMo" },
  { value: "deepseek", label: "DeepSeek" },
  { value: "openai", label: "OpenAI" },
  { value: "openrouter", label: "OpenRouter" },
  { value: OPENAI_COMPATIBLE_PROVIDER_ID, label: "OpenAI 兼容" },
];
function KeyForm({
  entry,
  revision,
  save,
  cancel,
  busy,
}: {
  entry?: Connection;
  revision: number;
  save: (command: Command) => void;
  cancel: () => void;
  busy: boolean;
}) {
  const id = useId();
  const [provider, setProvider] = useState(entry?.provider ?? providers[0]!.value);
  return (
    <form
      className="p-4"
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const apiKey = String(fields.get("apiKey") ?? "").trim();
        const modelId = String(fields.get("modelId") ?? "").trim();
        const baseUrl =
          provider === OPENAI_COMPATIBLE_PROVIDER_ID
            ? String(fields.get("baseUrl") ?? "").trim()
            : undefined;
        event.currentTarget.reset();
        save(
          entry
            ? { action: "rotate", revision, id: entry.id, apiKey, baseUrl }
            : {
                action: "create",
                revision,
                connection: { provider, apiKey, modelId, label: modelId, baseUrl },
              },
        );
      }}
    >
      <fieldset disabled={busy}>
        <FieldGroup>
          {entry ? (
            <p className="wrap-anywhere text-body-sm">
              更换 {entry.label} 的密钥。
              {entry.groupSize > 1 && `同源的 ${entry.groupSize} 个模型将一起更新。`}
            </p>
          ) : (
            <>
              <Field>
                <FieldLabel htmlFor={`${id}-provider`}>供应商</FieldLabel>
                <OptionSelect
                  id={`${id}-provider`}
                  value={provider}
                  options={providers}
                  onValueChange={setProvider}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-model`}>模型 ID</FieldLabel>
                <Input
                  id={`${id}-model`}
                  name="modelId"
                  required
                  maxLength={120}
                  autoComplete="off"
                />
              </Field>
            </>
          )}
          {provider === OPENAI_COMPATIBLE_PROVIDER_ID && (
            <Field>
              <FieldLabel htmlFor={`${id}-url`}>兼容接口地址</FieldLabel>
              <Input
                type="url"
                name="baseUrl"
                id={`${id}-url`}
                required
                placeholder="https://…/v1"
                autoComplete="off"
              />
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor={`${id}-key`}>{entry ? "新密钥" : "API 密钥"}</FieldLabel>
            <Input
              type="password"
              name="apiKey"
              id={`${id}-key`}
              minLength={8}
              required
              autoComplete="new-password"
            />
          </Field>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" onClick={cancel}>
              取消
            </Button>
            <Button type="submit">{busy ? "正在验证…" : entry ? "确认轮换" : "验证并添加"}</Button>
          </div>
        </FieldGroup>
      </fieldset>
    </form>
  );
}

function Assignments({
  pool,
  busy,
  save,
}: {
  pool: Pool;
  busy: boolean;
  save: (command: Command) => void;
}) {
  const prefix = useId();
  return (
    <SettingsGroup title="模型角色与顺位">
      {(Object.keys(purposes) as Role[]).map((role) => {
        const rows = pool.roles.filter((r) => r.role === role);
        const ids = rows.map((row) => row.id);
        const candidates = pool.connections.filter((c) => Boolean(c.media) === (role === "media"));
        const enabled = candidates.filter((c) => c.enabled);
        const more = role === "main" && enabled.some((c) => !ids.includes(c.id));
        const count = rows.length + (more || !rows.length ? 1 : 0);
        return (
          <SettingsRow
            key={role}
            label={purposes[role]}
            description={
              role === "main"
                ? "首位为默认答复，其余作为备用/切换候选。"
                : role === "computer"
                  ? "用于看懂电脑屏幕并操作点击与输入（选填：未启用云电脑或桌面视觉操控时可留空，不影响日常对话与审批）。"
                  : role === "media"
                    ? "用于生成图片或视频（选填：未启用 AI 生图/生视频时可留空，具体能力取决于所选模型）。支持 OpenAI 的 gpt-image-2、gpt-image-1、gpt-image-1-mini，以及 OpenRouter 的 openai/gpt-image-2、google/veo-3.1-lite。"
                    : "仅使用此角色已授权的连接。"
            }
          >
            <div className="grid gap-2">
              {Array.from({ length: count }, (_, index) => {
                const current = rows[index];
                const label =
                  current && role === "main"
                    ? `主模型 · 第 ${current.position + 1} 位`
                    : role === "main" && index
                      ? "添加顺位"
                      : purposes[role];
                const available = candidates.filter(
                  (c) => (c.enabled || c.id === current?.id) && (current || !ids.includes(c.id)),
                );
                return (
                  <div key={current?.id ?? "add"} className="flex flex-wrap items-center gap-2">
                    <span className="min-w-24 text-body-sm text-muted-foreground">{label}</span>
                    <OptionSelect
                      id={prefix + role + index}
                      aria-label={label}
                      className="min-w-0 flex-1"
                      disabled={busy}
                      value={current?.id ?? ""}
                      options={[
                        { value: "", label: current ? "取消授权" : "未配置" },
                        ...available.map((c) => ({
                          value: c.id,
                          label: `${c.provider} · ${c.modelId}${c.enabled ? "" : "（停用）"}`,
                        })),
                      ]}
                      onValueChange={(next) => {
                        const order = [...ids];
                        if (!next) order.splice(index, 1);
                        else {
                          const previous = order.indexOf(next);
                          if (previous >= 0) {
                            if (!current) return;
                            order[previous] = current.id;
                          }
                          order[index] = next;
                        }
                        save({ action: "assign", revision: pool.revision, role, ids: order });
                      }}
                    />
                    {role === "main" && current && current.position > 0 && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy || !enabled.some((c) => c.id === current.id)}
                        onClick={() =>
                          save({
                            action: "assign",
                            revision: pool.revision,
                            role,
                            ids: [
                              current.id,
                              ...ids.filter(
                                (id) => id !== current.id && enabled.some((c) => c.id === id),
                              ),
                            ],
                          })
                        }
                      >
                        设为首选
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </SettingsRow>
        );
      })}
    </SettingsGroup>
  );
}

export function EnterpriseModelPool({ userId }: { userId: string }) {
  const api = useSpaceRpc().models.organizationConnections;
  const client = useQueryClient();
  const read = useQuery({
    queryKey: ["enterprise-pool", userId],
    queryFn: () => api.pool(),
    retry: false,
  });
  const [editing, setEditing] = useState("");
  const [removing, setRemoving] = useState("");
  const [busy, setBusy] = useState(false);
  const pool = read.data;
  // Key material never enters the query cache or a persisted mutation.
  async function save(command: Command) {
    if (busy) return;
    setBusy(true);
    try {
      await api.managePool(command);
      setEditing("");
      setRemoving("");
      toast.success("企业模型配置已更新");
      for (const key of ["torchling-router", "enterprise-chat-model"])
        void client.invalidateQueries({ queryKey: [key] });
    } catch {
      toast.error("保存失败，请检查权限、连接信息和最新配置。");
    } finally {
      await read.refetch();
      setBusy(false);
    }
  }
  return (
    <div className="mb-8 space-y-5">
      <SettingsGroup
        title="企业云模型管理"
        action={
          pool &&
          !read.error &&
          (!editing || (editing !== "new" && !pool.connections.some((c) => c.id === editing))) ? (
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                setRemoving("");
                setEditing("new");
              }}
            >
              新增连接
            </Button>
          ) : undefined
        }
      >
        <p className="px-4 py-3 text-body-sm text-muted-foreground">
          云模型用量计入企业。使用个人模型，请绑定本机 Harness。
        </p>
        {read.error ? (
          <Notice tone="error">
            无法读取企业模型。
            <Button size="sm" variant="ghost" onClick={() => void read.refetch()}>
              重试
            </Button>
          </Notice>
        ) : !pool ? (
          <p className="p-4" role="status">
            正在读取企业模型…
          </p>
        ) : (
          <>
            {editing && (editing === "new" || pool.connections.some((c) => c.id === editing)) && (
              <KeyForm
                key={editing}
                entry={pool.connections.find((c) => c.id === editing)}
                revision={pool.revision}
                save={save}
                cancel={() => setEditing("")}
                busy={busy}
              />
            )}
            {!pool.connections.length && !editing && (
              <p className="p-4 text-body-sm">添加连接后，请在下方指定主模型。</p>
            )}
            {pool.connections.map((c) => (
              <SettingsRow
                key={c.id}
                label={c.modelId}
                description={`${c.provider} · ${c.enabled ? "已启用" : "已停用"}${c.groupSize > 1 ? ` · 同源 ${c.groupSize} 个模型` : ""}`}
                control={
                  <div className="flex flex-wrap gap-2">
                    {removing === c.id ? (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => setRemoving("")}
                        >
                          取消
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={busy}
                          onClick={() =>
                            void save({ action: "remove", id: c.id, revision: pool.revision })
                          }
                        >
                          确认删除并撤销授权
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => {
                            setEditing(c.id);
                            setRemoving("");
                          }}
                        >
                          轮换密钥
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void save({
                              action: "toggle",
                              id: c.id,
                              enabled: !c.enabled,
                              revision: pool.revision,
                            })
                          }
                        >
                          {c.enabled ? "停用" : "启用"}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => {
                            setEditing("");
                            setRemoving(c.id);
                          }}
                        >
                          删除
                        </Button>
                      </>
                    )}
                  </div>
                }
              />
            ))}
          </>
        )}
      </SettingsGroup>
      {pool && !read.error && <Assignments pool={pool} busy={busy} save={save} />}
    </div>
  );
}
