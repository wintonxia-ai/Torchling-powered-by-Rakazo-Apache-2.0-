import { ENTERPRISE_MEDIA_SLOTS, OPENAI_COMPATIBLE_PROVIDER_ID } from "@rakazo/contracts";
import {
  Button,
  Checkbox,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  toast,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { Notice } from "../../components/Notice";
import { SettingsGroup, SettingsRow } from "../../components/settings/SettingsRows";
import { useSave } from "../../lib/query/query";
import type { RpcClient } from "../../lib/query/rpc";
import { useSpaceRpc } from "../../lib/query/space-rpc";

type Api = RpcClient["models"]["organizationConnections"];
type Pool = Awaited<ReturnType<Api["pool"]>>;
type Command = Parameters<Api["managePool"]>[0];
type Connection = Pool["connections"][number];
type Role = Pool["roles"][number]["role"];
const purposes = {
  main: "主模型",
  approval: "审批",
  computer: "电脑模型",
  image: "生图模型（选填）",
  video: "生视频模型（选填）",
} as const;
type Purpose = keyof typeof purposes;
type Price = NonNullable<Connection["priceCny"]>;
const priceLabels = {
  inputPerMillion: "输入（元 / 百万 Token）",
  outputPerMillion: "输出（元 / 百万 Token）",
  perImage: "每张（元）",
  perSecond: "每秒（元）",
  perMillionVideoTokens: "每百万视频 Token（元）",
};
function priceFields(kind: Connection["mediaKind"]) {
  return (
    kind === "image"
      ? ["perImage"]
      : kind === "video"
        ? ["perSecond", "perMillionVideoTokens"]
        : ["inputPerMillion", "outputPerMillion"]
  ) as (keyof typeof priceLabels)[];
}
function PriceFields({ kind, price }: { kind: Connection["mediaKind"]; price?: Price }) {
  const prefix = useId();
  return (
    <details open={!!price}>
      <summary className="cursor-pointer text-body-sm">人民币单价（选填）</summary>
      <FieldGroup className="mt-3">
        {kind === "video" && (
          <p className="text-body-sm text-muted-foreground">
            按秒或按视频 Token 计价，请只填一项。
          </p>
        )}
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          {priceFields(kind).map((name) => (
            <Field key={name}>
              <FieldLabel htmlFor={prefix + name}>{priceLabels[name]}</FieldLabel>
              <Input
                name={name}
                id={prefix + name}
                type="number"
                min="0"
                step="0.000001"
                max="999999999.999999"
                defaultValue={price?.[name]}
              />
            </Field>
          ))}
        </div>
        <Field>
          <FieldLabel htmlFor={`${prefix}until`}>有效至（当地时间，选填）</FieldLabel>
          <Input
            id={`${prefix}until`}
            name="until"
            type="datetime-local"
            defaultValue={
              price?.validUntil
                ? new Date(
                    Date.parse(price.validUntil) -
                      new Date(price.validUntil).getTimezoneOffset() * 60000,
                  )
                    .toISOString()
                    .slice(0, 16)
                : undefined
            }
          />
        </Field>
      </FieldGroup>
    </details>
  );
}
function readPrice(fields: FormData, kind: Connection["mediaKind"]) {
  const price: Price = {};
  for (const key of priceFields(kind)) {
    const val = fields.get(key);
    if (val) price[key] = Number(val);
  }
  if (!Object.keys(price).length) return;
  const until = fields.get("until");
  if (until) price.validUntil = new Date(String(until)).toISOString();
  return price;
}
const providers = [
  { value: "xiaomi", label: "小米 MiMo" },
  { value: "deepseek", label: "DeepSeek" },
  { value: "openai", label: "OpenAI" },
  { value: "openrouter", label: "OpenRouter" },
  { value: OPENAI_COMPATIBLE_PROVIDER_ID, label: "OpenAI 兼容" },
];
function KeyForm({
  entry,
  pool,
  rotate,
  save,
  cancel,
  busy,
}: {
  entry?: Connection;
  pool: Pool;
  rotate: boolean;
  save: (command: Command) => void;
  cancel: () => void;
  busy: boolean;
}) {
  const id = useId();
  const presets = pool.presets ?? [];
  const [choice, setChoice] = useState(
    entry?.sku ?? entry?.modelId ?? presets[0]?.modelId ?? providers[0]!.value,
  );
  const preset = presets.find((item) => item.modelId === choice);
  const provider = entry?.provider ?? preset?.provider ?? choice;
  const kind = entry?.mediaKind ?? preset?.mediaKind;
  const revision = pool.revision;
  const [premium, setPremium] = useState(entry?.premiumEnabled === true);
  const [images, setImages] = useState(entry?.supportsImages ?? preset?.supportsImages ?? false);
  const [modelId, setModelId] = useState(entry?.modelId ?? preset?.modelId ?? "");
  const [label, setLabel] = useState(entry?.label ?? preset?.modelId ?? "");
  const match = presets.find((p) => p.modelId === modelId.toLowerCase());
  const selected = match ?? preset;
  const defaultPrice = entry
    ? entry.priceCny
    : (match ?? (/^ep-/i.test(modelId) ? preset : undefined))?.priceCny;
  const needsUnlock = !!selected?.premium && (!!match || /^ep-/i.test(modelId) || !!entry?.sku);
  const sku = entry?.sku ?? (match || /^ep-/i.test(modelId) ? selected?.modelId : undefined);
  return (
    <form
      className="min-w-0 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const apiKey = String(fields.get("apiKey") ?? "").trim();
        const key = event.currentTarget.querySelector<HTMLInputElement>('input[name="apiKey"]');
        if (key) key.value = "";
        if (entry && rotate) {
          save({ action: "rotate", revision, id: entry.id, apiKey });
          return;
        }
        const options = {
          mediaKind: kind,
          supportsImages: !kind && images,
          sku,
          priceCny: readPrice(fields, kind),
          premiumEnabled: needsUnlock && premium,
        };
        if (entry) save({ action: "configure", revision, id: entry.id, label, options });
        else
          save({
            action: "create",
            revision,
            connection: {
              ...options,
              provider,
              modelId,
              label,
              apiKey,
              baseUrl:
                preset?.baseUrl ??
                (provider === OPENAI_COMPATIBLE_PROVIDER_ID
                  ? String(fields.get("baseUrl") ?? "").trim()
                  : undefined),
            },
          });
      }}
    >
      <fieldset className="min-w-0" disabled={busy}>
        <FieldGroup>
          {entry && rotate ? (
            <p className="wrap-anywhere text-body-sm">
              更换 {entry.label} 的密钥。
              {entry.groupSize > 1 && `同源的 ${entry.groupSize} 个模型将一起更新。`}
            </p>
          ) : (
            <>
              {!entry && (
                <Field>
                  <FieldLabel htmlFor={`${id}preset`}>官方预设或其他供应商</FieldLabel>
                  <OptionSelect
                    id={`${id}preset`}
                    value={choice}
                    options={[
                      ...presets.map((p) => ({
                        value: p.modelId,
                        label: [
                          p.name,
                          p.mediaKind === "image"
                            ? "生图"
                            : p.mediaKind === "video"
                              ? p.premium
                                ? "高端锁定"
                                : "生视频"
                              : "视觉",
                          p.modelId,
                        ].join(" · "),
                      })),
                      ...providers,
                    ]}
                    onValueChange={(value) => {
                      const next = presets.find((p) => p.modelId === value);
                      setChoice(value);
                      setPremium(false);
                      setImages(next?.supportsImages ?? false);
                      setModelId(next?.modelId ?? "");
                      setLabel(next?.modelId ?? "");
                    }}
                  />
                </Field>
              )}
              <Field>
                <FieldLabel htmlFor={`${id}label`}>显示名称</FieldLabel>
                <Input
                  id={`${id}label`}
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                  maxLength={80}
                  required
                  autoComplete="off"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}model`}>模型 ID 或推理接入点 ID</FieldLabel>
                <Input
                  id={`${id}model`}
                  name="modelId"
                  required
                  readOnly={!!entry}
                  maxLength={512}
                  value={modelId}
                  onChange={(event) => {
                    setModelId(event.target.value);
                    setPremium(false);
                  }}
                  autoComplete="off"
                  placeholder="手动填写模型 ID 或 ep-…"
                />
                {sku && sku !== modelId && (
                  <p className="wrap-anywhere text-body-sm text-muted-foreground">
                    请确认接入点对应 {sku}，实际型号不同请切换预设。
                  </p>
                )}
              </Field>
              {!entry && provider === OPENAI_COMPATIBLE_PROVIDER_ID && (
                <Field>
                  <FieldLabel htmlFor={`${id}url`}>兼容接口地址</FieldLabel>
                  <Input
                    key={choice}
                    type="url"
                    name="baseUrl"
                    id={`${id}url`}
                    defaultValue={preset?.baseUrl}
                    readOnly={!!preset}
                    required
                    placeholder="https://…/v1"
                    autoComplete="off"
                  />
                </Field>
              )}
              {!kind && (
                <Field orientation="horizontal">
                  <Checkbox id={`${id}vision`} checked={images} onCheckedChange={setImages} />
                  <FieldLabel htmlFor={`${id}vision`}>支持图像输入（可用于电脑操作）</FieldLabel>
                </Field>
              )}
              {needsUnlock && (
                <Field orientation="horizontal">
                  <Checkbox id={`${id}unlock`} checked={premium} onCheckedChange={setPremium} />
                  <FieldLabel htmlFor={`${id}unlock`}>管理员解锁高端影视视频档</FieldLabel>
                </Field>
              )}
              <PriceFields
                key={choice + (match?.modelId ?? "custom")}
                kind={kind}
                price={defaultPrice}
              />
            </>
          )}
          {(!entry || rotate) && (
            <Field>
              <FieldLabel htmlFor={`${id}key`}>{entry ? "新密钥" : "API 密钥"}</FieldLabel>
              <Input
                type="password"
                name="apiKey"
                id={`${id}key`}
                minLength={8}
                maxLength={8192}
                required
                autoComplete="new-password"
              />
            </Field>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" onClick={cancel}>
              取消
            </Button>
            <Button type="submit" disabled={!entry && needsUnlock && !premium}>
              {busy ? "正在保存…" : entry ? (rotate ? "确认轮换" : "保存设置") : "验证并添加"}
            </Button>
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
  const defaultId = pool.roles.find((r) => r.role === "main" && r.position === 0)?.id;
  const primary = pool.connections.find(
    (c) => c.id === defaultId && c.enabled && !c.invalid && c.supportsImages,
  );
  return (
    <SettingsGroup title="模型角色与顺位">
      {(Object.keys(purposes) as Purpose[]).map((purpose) => {
        const mediaKind = purpose === "image" || purpose === "video" ? purpose : undefined;
        const role: Role = purpose === "image" || purpose === "video" ? "media" : purpose;
        const rows = pool.roles.filter(
          (r) =>
            r.role === role && (!mediaKind || r.position === ENTERPRISE_MEDIA_SLOTS[mediaKind]),
        );
        const ids = rows.map((row) => row.id);
        const candidates = pool.connections.filter(
          (c) =>
            ids.includes(c.id) ||
            (!c.invalid &&
              c.mediaKind === mediaKind &&
              (!c.media || !!mediaKind) &&
              (role !== "computer" || c.supportsImages)),
        );
        const enabled = candidates.filter((c) => c.enabled && !c.invalid);
        const more = role === "main" && enabled.some((c) => !ids.includes(c.id));
        const count = rows.length + (more || !rows.length ? 1 : 0);
        return (
          <SettingsRow
            key={purpose}
            label={purposes[purpose]}
            description={
              role === "main"
                ? "首位为默认答复，其余作为备用/切换候选。"
                : role === "computer"
                  ? "留空时若默认主模型支持视觉将自动继承。纯文本主模型请另配视觉模型。停用专用连接将关闭电脑操作。"
                  : mediaKind === "video"
                    ? "默认锁 4 秒 720P 极速档。高端影视视频档需管理员显式解锁，仅管理员可用。"
                    : undefined
            }
          >
            <div className="grid min-w-0 grid-cols-1 gap-2">
              {Array.from({ length: count }, (_, index) => {
                const current = rows[index];
                const label =
                  current && role === "main"
                    ? `主模型 · 第 ${current.position + 1} 位`
                    : role === "main" && index
                      ? "添加顺位"
                      : purposes[purpose];
                const available = candidates.filter(
                  (c) => (c.enabled || c.id === current?.id) && (current || !ids.includes(c.id)),
                );
                return (
                  <div
                    key={current?.id ?? "add"}
                    className="flex min-w-0 flex-wrap items-center gap-2"
                  >
                    {role === "main" && (
                      <span className="min-w-24 text-body-sm text-muted-foreground">{label}</span>
                    )}
                    <OptionSelect
                      id={prefix + purpose + index}
                      aria-label={label}
                      className="min-w-0 flex-1"
                      disabled={busy}
                      value={current?.id ?? ""}
                      options={[
                        {
                          value: "",
                          label: current
                            ? role === "computer"
                              ? "清空并恢复继承"
                              : "取消授权"
                            : role === "computer" && primary
                              ? `继承 · ${primary.label}`
                              : "未配置",
                        },
                        ...available.map((c) => ({
                          value: c.id,
                          label: `${c.label} · ${c.modelId}${c.invalid ? "（失效）" : c.enabled ? "" : "（停用）"}`,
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
                        save({
                          action: "assign",
                          revision: pool.revision,
                          role,
                          mediaKind,
                          ids: order,
                        });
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
  const commandRef = useRef<Command | null>(null);
  const read = useQuery({
    queryKey: ["enterprise-pool", userId],
    queryFn: () => api.pool(),
    retry: false,
  });
  const [editing, setEditing] = useState("");
  const [removing, setRemoving] = useState("");
  const [rotate, setRotate] = useState(false);
  const pool = read.data;
  const savePool = useSave({
    // Never keep a key as the hook's last mutation input.
    save: (_, rpc) => {
      const command = commandRef.current!;
      commandRef.current = null;
      return rpc.models.organizationConnections.managePool(command);
    },
    stale: [["enterprise-pool", userId], ["torchling-router"], ["enterprise-chat-model"]],
    failed: "保存失败，请检查权限、连接信息和最新配置。",
    onFailed: () => void read.refetch(),
    onSaved: () => {
      setEditing("");
      setRemoving("");
      toast.success("企业模型配置已更新");
    },
  });
  const busy = savePool.pending;
  function save(command: Command) {
    if (busy) return;
    commandRef.current = command;
    savePool.run();
    commandRef.current = null;
  }
  return (
    <div className="mb-8 min-w-0 space-y-5">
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
                setRotate(false);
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
                key={editing + String(rotate) + pool.revision}
                rotate={rotate}
                entry={pool.connections.find((c) => c.id === editing)}
                pool={pool}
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
                label={<span className="wrap-anywhere">{c.label}</span>}
                description={
                  <span className="wrap-anywhere">
                    {[
                      pool.presets?.find((p) => p.modelId === (c.sku ?? c.modelId))?.name ??
                        pool.presets?.find((p) => p.provider === c.provider && p.mediaKind)?.name ??
                        c.provider,
                      c.modelId === c.label ? "" : c.modelId,
                      c.invalid ? "连接失效" : c.enabled ? "已启用" : "已停用",
                      c.supportsImages ? "支持视觉" : "",
                      c.premiumEnabled ? "高端档已解锁" : "",
                      c.groupSize > 1 ? `同源 ${c.groupSize} 个模型` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                }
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
                            setRotate(true);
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
                          onClick={() => {
                            setRotate(false);
                            setEditing(c.id);
                            setRemoving("");
                          }}
                        >
                          设置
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
                        {editing === c.id && !rotate && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={
                              busy || pool.roles.some((r) => r.id === c.id && r.role === "computer")
                            }
                            onClick={() => {
                              setEditing("");
                              setRemoving(c.id);
                            }}
                          >
                            删除
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                }
              />
            ))}
          </>
        )}
      </SettingsGroup>
      {pool && !read.error && (
        <>
          <Assignments pool={pool} busy={busy} save={save} />
          <SettingsGroup title="企业月预算">
            <SettingsRow
              label="每月上限（人民币元）"
              description="按北京时间自然月计算。设为 0 将禁止付费调用。"
            >
              <form
                key={pool.revision}
                className="mt-2 flex min-w-0 gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  save({
                    action: "budget",
                    revision: pool.revision,
                    monthlyBudgetCny: Number(new FormData(event.currentTarget).get("budget")),
                  });
                }}
              >
                <Input
                  aria-label="企业月预算上限（CNY）"
                  name="budget"
                  type="number"
                  defaultValue={pool.monthlyBudgetCny ?? 0}
                  min="0"
                  max="999999999.999999"
                  step="0.000001"
                  required
                />
                <Button variant="outline" disabled={busy} type="submit">
                  保存预算
                </Button>
              </form>
            </SettingsRow>
          </SettingsGroup>
        </>
      )}
    </div>
  );
}
