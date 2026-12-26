import { readToolId, toolRegistration } from "@rakazo/contracts/external-ai-org";
import {
  Button,
  Checkbox,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  SectionHeading,
  Textarea,
  toast,
} from "@rakazo/ui-web";
import { Plus, X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useId, useState } from "react";
import { TorchlingModal } from "../../../components/TorchlingModal";
import type { AdminAction, BotChoice, Snapshot } from "./external-services-api";
import { botChoiceLabel, prepareAction, ServiceError } from "./external-services-api";

export type { BotChoice };

const labels = {
  policy: "公共 Bot 策略",
  create: "新建对外服务",
  replace: "补位替换",
  offline: "整组下线",
};
const submits = {
  policy: "保存策略",
  create: "创建草稿",
  replace: "确认补位",
  offline: "确认整组下线",
};
const toolNames = { read_project: "查询项目", verify_site_evidence: "核验场地证据" };
const roleNames = {
  public_user: "公众",
  parttime_bd: "兼职拓展",
  enterprise_readonly: "企业只读",
  enterprise_member: "企业同事",
  enterprise_admin: "企业管理员",
  station_ops_admin: "站点运维管理员",
};
export type ServiceDialog =
  | { action: "policy" }
  | { action: "create" }
  | { action: "offline"; snapshot: Snapshot }
  | { action: "replace"; snapshot: Snapshot; node: Snapshot["nodes"][number] };

export function ServiceInput({
  label,
  ...input
}: ComponentProps<typeof Input> & { label: string }) {
  const id = useId();
  return (
    <Field className="min-w-0 gap-1.5">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input required maxLength={160} {...input} id={id} />
    </Field>
  );
}
function TextField({
  label,
  name,
  limit,
  optional = false,
  children,
}: {
  label: string;
  name: string;
  limit: number;
  optional?: boolean;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <Field className="gap-1.5">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Textarea
        id={id}
        name={name}
        maxLength={limit}
        required={!optional}
        defaultValue={typeof children === "string" ? children : undefined}
        rows={3}
        spellCheck={false}
      />
    </Field>
  );
}

function BotFields({
  bots,
  prefix,
  policy = false,
  onPick,
}: {
  bots: BotChoice[];
  prefix: string;
  policy?: boolean;
  onPick?: (bot: BotChoice | undefined) => void;
}) {
  const [selected, set] = useState("");
  const bot = bots.find((b) => b.id === selected);
  return (
    <>
      {!!bots.length && (
        <Field className="gap-1.5">
          <FieldLabel htmlFor={`${prefix}-pick`}>已授权对外服务 Bot</FieldLabel>
          <OptionSelect
            id={`${prefix}-pick`}
            value={selected}
            options={[
              { value: "", label: "手动填写" },
              ...bots.map((b) => ({ value: b.id, label: botChoiceLabel(b) })),
            ]}
            onValueChange={(value) => {
              set(value);
              onPick?.(bots.find((item) => item.id === value));
            }}
          />
        </Field>
      )}
      {bot ? (
        <>
          <input type="hidden" name={`${prefix}botId`} value={bot.id} />
          <input type="hidden" name={`${prefix}botName`} value={bot.name} />
          {bot.botScope && <input type="hidden" name={`${prefix}botScope`} value={bot.botScope} />}
        </>
      ) : (
        <>
          <ServiceInput name={`${prefix}botId`} label="对外服务 Bot ID" />
          {!policy && <ServiceInput name={`${prefix}botName`} label="Bot 名称" maxLength={120} />}
        </>
      )}
    </>
  );
}

function Policy({ bots }: { bots: BotChoice[] }) {
  const [picked, setPicked] = useState<BotChoice>();
  const skills = picked?.boundSkills ?? [];
  return (
    <>
      <p className="text-body-sm text-muted-foreground">
        严格任务模式常开。请选择已授权对外服务的 Bot（企业公共或项目专属公共），绑定 1 至 2
        个已核验的专属技能。
      </p>
      <BotFields bots={bots} prefix="" policy onPick={setPicked} />
      {picked?.botScope === "project_public" && (
        <p className="text-body-sm text-muted-foreground">
          项目空间 {picked.projectSpaceName || "未命名"}
          {picked.externalPublishAuthorized ? "，已授权对外发布" : "，尚未授权对外发布"}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2" key={picked?.id ?? "manual"}>
        <ServiceInput label="专属技能 ID" name="skill" defaultValue={skills[0]} />
        <ServiceInput
          label="第二个技能 ID（可选）"
          name="second"
          required={false}
          defaultValue={skills[1]}
        />
      </div>
      <Field>
        <FieldLabel>允许的只读工具</FieldLabel>
        <div className="flex flex-wrap gap-5">
          {readToolId.options.map((id) => (
            <FieldLabel key={id}>
              <Checkbox name="allowedTools" value={id} />
              {toolNames[id]}
            </FieldLabel>
          ))}
        </div>
      </Field>
      <TextField name="outOfScopeReply" label="超出范围时的回复" limit={500}>
        我只能处理已授权的任务，请联系负责同事。
      </TextField>
      <details>
        <summary className="cursor-pointer text-body-sm">行为阈值</summary>
        <div className="mt-3 grid grid-cols-3 gap-3">
          <ServiceInput
            type="number"
            name="explorationCap"
            label="探索上限"
            min={0}
            max={2}
            defaultValue={1}
          />
          <ServiceInput
            type="number"
            name="cautionFloor"
            label="谨慎下限"
            min={4}
            max={5}
            defaultValue={5}
          />
          <ServiceInput
            type="number"
            name="verificationFloor"
            label="核验下限"
            min={4}
            max={5}
            defaultValue={5}
          />
        </div>
      </details>
    </>
  );
}
function Tool({ id }: { id: keyof typeof toolNames }) {
  const [enabled, set] = useState(false);
  const [method, choose] = useState(id === "read_project" ? "GET" : "POST");
  return (
    <div className="space-y-3">
      <FieldLabel>
        <Checkbox checked={enabled} onCheckedChange={set} />
        {toolNames[id]}
      </FieldLabel>
      {enabled && (
        <>
          <ServiceInput label="公开 HTTPS 地址" name={id} type="url" maxLength={undefined} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="gap-1.5">
              <FieldLabel htmlFor={`${id}-method`}>请求方法</FieldLabel>
              <OptionSelect
                id={`${id}-method`}
                value={method}
                onValueChange={choose}
                options={["GET", "POST"].map((value) => ({ value, label: value }))}
              />
              <input type="hidden" name={`${id}-method`} value={method} />
            </Field>
            <ServiceInput
              type="number"
              name={`${id}-timeout`}
              label="超时（毫秒）"
              min={1}
              max={15000}
              defaultValue={8000}
            />
          </div>
          <Field>
            <FieldLabel>允许调用的角色（至少一个）</FieldLabel>
            <div className="flex flex-wrap gap-4">
              {toolRegistration.shape.allowedRoles.element.options.map((role) => (
                <FieldLabel key={role}>
                  <Checkbox name={`${id}-roles`} value={role} />
                  {roleNames[role]}
                </FieldLabel>
              ))}
            </div>
          </Field>
        </>
      )}
    </div>
  );
}

function Create({ bots }: { bots: BotChoice[] }) {
  const [rows, set] = useState([0]);
  const [long, retain] = useState(false);
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <ServiceInput name="name" label="对外组织名称" maxLength={60} />
        <ServiceInput name="clientId" label="客户端 ID" />
      </div>
      <TextField name="charter" label="服务职责与边界" limit={4000} />
      <ServiceInput name="keyId" label="公钥标识" />
      <TextField name="publicKey" label="Ed25519 公钥（SPKI PEM）" limit={1024} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading>节点编排</SectionHeading>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={rows.length >= 16}
          onClick={() => set([...rows, Math.max(...rows) + 1])}
        >
          <Plus />
          添加节点
        </Button>
      </div>
      {rows.map((id, index) => (
        <section key={id} className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-body-sm text-muted-foreground">
            {index === 0 ? "首节点 · 负责 Bot" : `节点 ${index + 1}`}
            {rows.length > 1 && (
              <Button
                type="button"
                aria-label={`移除节点 ${index + 1}`}
                variant="ghost"
                size="icon"
                onClick={() => set(rows.filter((row) => row !== id))}
              >
                <X />
              </Button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="rows" value={id} />
            <ServiceInput label="节点 ID" name={`${id}-nodeId`} />
            <ServiceInput label="节点名称" name={`${id}-nodeName`} maxLength={120} />
            <BotFields bots={bots} prefix={`${id}-`} />
          </div>
        </section>
      ))}
      <SectionHeading>预算与限流</SectionHeading>
      <div className="grid gap-3 sm:grid-cols-2">
        <ServiceInput
          type="number"
          name="dailyBudgetMicros"
          label="日预算（微单位）"
          min={0}
          max={Number.MAX_SAFE_INTEGER}
        />
        <ServiceInput
          type="number"
          name="monthlyBudgetMicros"
          label="月预算（微单位）"
          min={0}
          max={Number.MAX_SAFE_INTEGER}
        />
        <ServiceInput
          type="number"
          name="perUserRpm"
          label="每人每分钟请求数"
          min={1}
          max={10000}
          defaultValue={30}
        />
        <ServiceInput
          type="number"
          name="concurrency"
          label="并发上限"
          min={1}
          max={1000}
          defaultValue={5}
        />
        <ServiceInput
          type="number"
          name="canaryPercent"
          label="初始灰度（%）"
          min={0}
          max={100}
          defaultValue={0}
        />
      </div>
      <details>
        <summary className="cursor-pointer text-body-sm">域名、只读工具与回调（可选）</summary>
        <FieldGroup className="mt-4 gap-4">
          <ServiceInput
            label="媒体域名（逗号分隔）"
            name="allowedMediaHosts"
            required={false}
            maxLength={undefined}
          />
          <ServiceInput
            label="工具域名（逗号分隔）"
            name="allowedToolHosts"
            required={false}
            maxLength={undefined}
          />
          {readToolId.options.map((id) => (
            <Tool key={id} id={id} />
          ))}
          <ServiceInput
            label="回调基础地址（公开 HTTPS 地址）"
            type="url"
            name="callbackBase"
            required={false}
            maxLength={undefined}
          />
          <p className="text-body-sm text-muted-foreground">
            回调白名单、审核路由和控制工具由治理负责人单独配置。
          </p>
          <TextField name="offlineNotice" label="默认停服公告" limit={500} optional />
          <FieldLabel>
            <Checkbox checked={long} onCheckedChange={retain} />
            审计保留期从 30 天延长至 90 天
          </FieldLabel>
          <input type="hidden" name="retentionDays" value={long ? 90 : 30} />
        </FieldGroup>
      </details>
    </>
  );
}

function command(dialog: ServiceDialog, data: FormData) {
  const text = (key: string) => String(data.get(key) ?? "").trim();
  const number = (key: string) => (text(key) ? Number(text(key)) : Number.NaN);
  const hosts = (key: string) =>
    text(key)
      .split(/[，,\s]+/u)
      .filter(Boolean);
  const { action } = dialog;
  if (action === "policy") {
    const scope = text("botScope");
    return {
      action,
      botId: text("botId"),
      ...(scope === "enterprise_public" || scope === "project_public" ? { botScope: scope } : {}),
      policy: {
        strictTaskMode: true,
        boundSkillIds: [text("skill"), text("second")].filter(Boolean),
        allowedTools: data.getAll("allowedTools"),
        outOfScopeReply: text("outOfScopeReply"),
        explorationCap: number("explorationCap"),
        cautionFloor: number("cautionFloor"),
        verificationFloor: number("verificationFloor"),
      },
    };
  }
  if (action === "create")
    return {
      action,
      requestId: crypto.randomUUID(),
      name: text("name"),
      charter: text("charter"),
      nodes: data.getAll("rows").map((id) => ({
        nodeId: text(`${id}-nodeId`),
        nodeName: text(`${id}-nodeName`),
        botId: text(`${id}-botId`),
        botName: text(`${id}-botName`),
      })),
      client: {
        clientId: text("clientId"),
        keyId: text("keyId"),
        publicKey: text("publicKey"),
        canaryPercent: number("canaryPercent"),
        dailyBudgetMicros: number("dailyBudgetMicros"),
        monthlyBudgetMicros: number("monthlyBudgetMicros"),
        perUserRpm: number("perUserRpm"),
        concurrency: number("concurrency"),
        allowedMediaHosts: hosts("allowedMediaHosts"),
        allowedToolHosts: hosts("allowedToolHosts"),
        callbackBase: text("callbackBase") || undefined,
        offlineNotice: text("offlineNotice"),
        retentionDays: number("retentionDays"),
        tools: readToolId.options
          .filter((id) => data.has(id))
          .map((id) => ({
            toolId: id,
            method: text(`${id}-method`),
            endpointUrl: text(id),
            timeoutMs: number(`${id}-timeout`),
            allowedRoles: data.getAll(`${id}-roles`),
          })),
      },
    };
  const { clientId, version: expectedVersion } = dialog.snapshot;
  if (action === "offline")
    return { action, clientId, expectedVersion, offlineNotice: text("offlineNotice") || undefined };
  return {
    action,
    clientId,
    expectedVersion,
    botId: dialog.node.botId,
    replacementId: text("botId"),
    replacementName: text("botName"),
  };
}

export function ServiceSetup({
  dialog,
  bots,
  pending,
  close,
  send,
}: {
  dialog: ServiceDialog;
  bots: BotChoice[];
  pending: boolean;
  close: () => void;
  send: (action: AdminAction) => void;
}) {
  const { action } = dialog;
  const offline = action === "offline";
  return (
    <TorchlingModal
      title={labels[action]}
      size={action === "create" ? "md" : "sm"}
      urgent={offline}
      busy={pending}
      onClose={close}
      closeOnBackdrop={false}
    >
      <form
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          try {
            send(prepareAction(command(dialog, new FormData(event.currentTarget))));
          } catch (error) {
            toast.error(error instanceof ServiceError ? error.message : "请核对服务配置。");
          }
        }}
      >
        <fieldset disabled={pending} className="min-w-0">
          <FieldGroup className="gap-5">
            {action === "policy" && <Policy bots={bots} />}
            {action === "create" && <Create bots={bots} />}
            {action === "replace" && (
              <>
                <p>
                  先补位再卸任。由已配置严格任务策略的对外服务 Bot 接替「{dialog.node.botName}
                  」的全部节点。
                </p>
                <BotFields
                  prefix=""
                  bots={bots.filter((b) => !dialog.snapshot.nodes.some((n) => n.botId === b.id))}
                />
              </>
            )}
            {offline && (
              <>
                <p className="wrap-anywhere">
                  确认下线「{dialog.snapshot.clientId}」的全部 {dialog.snapshot.nodes.length}{" "}
                  个节点？下线后所有对外请求将返回 503。
                </p>
                <TextField name="offlineNotice" label="停服公告（可选）" limit={500} optional />
              </>
            )}
          </FieldGroup>
          <div className="mt-6 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={close} disabled={pending}>
              取消
            </Button>
            <Button type="submit" variant={offline ? "destructive" : "default"} disabled={pending}>
              {submits[action]}
            </Button>
          </div>
        </fieldset>
      </form>
    </TorchlingModal>
  );
}
