import { Button, Input, SectionHeading } from "@rakazo/ui-web";
import { Check, ChevronRight, CirclePause, Monitor, Plus, ShieldCheck, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { useWorkspace } from "../../../shell-v3/workspace-context";
import type { OrgSettings } from "./client";
import { modeName, usePolicy } from "./client";

const connectorNames = new Map([
  ["local-calendar", "本机日历"],
  ["local-mail", "本机邮箱"],
]);

type RulesProps = {
  title: string;
  items: string[];
  disabled: boolean;
  change: (values: string[]) => void;
  connectors?: string[];
};
function Rules({ title, items, disabled, change, connectors }: RulesProps) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const label = (value: string) => (connectors ? (connectorNames.get(value) ?? value) : value);
  function add(value: string) {
    if (value.trim() && !items.includes(value.trim())) change([...items, value.trim()]);
    setText("");
    setAdding(false);
  }
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-body-sm font-medium">
          {title === "先询问" ? <CirclePause size={16} /> : <Check size={16} />}
          {title}
        </span>
        {!disabled && (
          <Button
            size="sm"
            variant="ghost"
            type="button"
            aria-expanded={adding}
            onClick={() => setAdding(!adding)}
          >
            <Plus size={14} />
            {connectors ? "添加连接器" : "添加规则"}
          </Button>
        )}
        {disabled && items.length === 0 && <span className="text-muted-foreground">无</span>}
      </div>
      {connectors && (
        <p className="text-caption text-muted-foreground">
          账户已授权的外部连接器由 Bot 按本策略继承使用
        </p>
      )}
      {items.map((value) => (
        <div
          key={value}
          className="flex items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-1 text-body-sm"
        >
          <span className="wrap-anywhere">{label(value)}</span>
          {!disabled && (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`删除${label(value)}`}
              onClick={() => change(items.filter((i) => i !== value))}
            >
              <X size={14} />
            </Button>
          )}
        </div>
      ))}
      {adding &&
        !disabled &&
        (connectors ? (
          <div className="flex flex-wrap gap-1">
            {connectors.every((x) => items.includes(x)) && (
              <span className="text-muted-foreground">暂无可添加的连接器</span>
            )}
            {connectors
              .filter((x) => !items.includes(x))
              .map((v) => (
                <Button type="button" key={v} size="sm" variant="outline" onClick={() => add(v)}>
                  {label(v)}
                </Button>
              ))}
          </div>
        ) : (
          <div className="flex gap-1">
            <Input
              size="sm"
              autoFocus
              aria-label={title + "规则"}
              placeholder="输入工具名或终端操作关键词"
              maxLength={100}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.stopPropagation();
                  add(text);
                }
              }}
            />
            <Button type="button" size="sm" disabled={!text.trim()} onClick={() => add(text)}>
              添加
            </Button>
          </div>
        ))}
    </div>
  );
}
function Modes({
  value,
  disabled,
  options,
  change,
}: {
  value: string;
  disabled: boolean;
  options: string[];
  change: (mode: string) => void;
}) {
  return (
    <div className="flex gap-1 rounded-xl bg-muted p-1">
      {options.map((mode) => (
        <Button
          type="button"
          key={mode}
          variant={value === mode ? "outline" : "ghost"}
          size="sm"
          className="flex-1 rounded-lg"
          aria-pressed={value === mode}
          disabled={disabled}
          onClick={() => change(mode)}
        >
          {modeName[mode]}
        </Button>
      ))}
    </div>
  );
}
export function HarnessControls({
  botId,
  expand,
  attempt,
}: {
  botId: string;
  expand?: () => void;
  attempt?: string;
}) {
  const { query, save, saving, error } = usePolicy(
    "bots/" + encodeURIComponent(botId) + "/harness-auth",
  );
  const terminal = query.data?.terminal;
  if (!terminal)
    return (
      <p className="text-body-sm text-muted-foreground">
        {query.isPending ? "正在读取终端…" : "当前无可用绑定"}
      </p>
    );
  const { host, target, mode, ask, never, binding, revision, pending } = terminal;
  const disabled = saving || !query.data?.canEdit;
  const update = (values: object) => void save({ mode, ask, never, binding, revision, ...values });
  return (
    <div className="space-y-3 text-body-sm">
      <div className="flex items-center gap-2">
        <Monitor size={17} />
        <strong className="wrap-anywhere">
          {host}，{target}
        </strong>
      </div>
      <p className="text-caption text-muted-foreground">
        终端 Harness 已绑定{!query.data?.canEdit ? "，只读" : ""}
      </p>
      <Modes
        options={["ask_first", "inherit_auto_review", "terminal_run_all"]}
        value={mode}
        disabled={disabled}
        change={(mode) => update({ mode })}
      />
      <p className="text-caption text-muted-foreground">
        {mode === "ask_first"
          ? "每次派发终端工作单前请你批准。"
          : mode === "terminal_run_all"
            ? "在已授权工作区内运行并留存审计记录。"
            : "遵循组织规则，风险操作先询问。"}
      </p>
      <Rules title="先询问" items={ask} disabled={disabled} change={(ask) => update({ ask })} />
      <Rules
        title="从不询问"
        items={never}
        disabled={disabled}
        change={(never) => update({ never })}
      />
      {terminal.recent && (!attempt || attempt === terminal.recent.attempt) && (
        <p role="status" className="rounded-lg bg-muted px-2 py-1.5 text-body-sm">
          {terminal.recent.decision === "approved"
            ? "已批准，请重试原工作单派发"
            : "已拒绝，本次未派发"}{" "}
          <span className="ml-2 text-muted-foreground">{terminal.recent.workId.slice(0, 8)}</span>
        </p>
      )}
      {pending
        .filter((item) => !attempt || item.attempt === attempt)
        .map((item) => (
          <section key={item.attempt} className="space-y-1 rounded-xl border p-2">
            <p className="font-medium">
              待人工批准<span className="ml-2">{item.title}</span>
            </p>
            <p className="wrap-anywhere text-caption text-muted-foreground">
              终端执行<span className="ml-2">{item.objective}</span>
            </p>
            <div className="flex items-center gap-1">
              {query.data?.spaceId ? (
                <Link
                  className="flex-1 underline"
                  to={`/w/tasks/list?${new URLSearchParams({ spaceId: query.data.spaceId, workId: item.workId })}`}
                >
                  工作单 {item.workId.slice(0, 8)}
                </Link>
              ) : (
                <span className="flex-1">工作单 {item.workId.slice(0, 8)}</span>
              )}
              {["approved", "rejected"].map((decision) => (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  key={decision}
                  disabled={disabled}
                  onClick={() => void save({ binding, attempt: item.attempt, decision })}
                >
                  {decision === "approved" ? "批准" : "拒绝"}
                </Button>
              ))}
            </div>
          </section>
        ))}
      {error && <Notice tone="error">{error}</Notice>}
      {expand && (
        <Button type="button" variant="ghost" size="sm" onClick={expand}>
          组织与终端权限设置
          <ChevronRight size={14} />
        </Button>
      )}
    </div>
  );
}
export function GrokOrgPermissionsPanel({ close }: { close?: () => void }) {
  const { data } = useWorkspace();
  const space = data.spaces.find((s) => s.kind === "shared")?.id;
  const { query, save, saving, error } = usePolicy<OrgSettings>(
    `spaces/${encodeURIComponent(space ?? "")}/permissions`,
    !!space,
  );
  const { policy, canManage, connectors, companyName } =
    !query.isError && query.data?.kind === "shared" && query.data.spaceId === space
      ? query.data
      : {};
  const disabled = !canManage || saving;
  const update = (v: object) => void save({ ...policy, ...v });
  const subtitle = (
    <span className="flex flex-wrap items-baseline gap-2 wrap-anywhere text-body-sm">
      {companyName && <strong className="text-foreground">{companyName}</strong>}
      <span className="text-muted-foreground">全企业统一授权策略</span>
    </span>
  );
  const body = (
    <section
      className="space-y-5 text-body-sm text-foreground [&_button]:min-h-9 [&_button:disabled]:opacity-100 [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-foreground [&_input]:min-h-9 [&_.text-muted-foreground]:text-foreground"
      aria-label="组织权限"
    >
      {space && query.isPending && <p role="status">正在读取企业授权策略…</p>}
      {(!space || (!query.isPending && !policy)) && (
        <Notice tone="error">无法读取企业授权策略</Notice>
      )}
      {policy && (
        <>
          <div className="space-y-3">
            <SectionHeading variant="label">审批</SectionHeading>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <strong>审核模式</strong>
              <Modes
                value={policy.mode}
                disabled={disabled}
                options={["auto_review", "run_all"]}
                change={(mode) => update({ mode })}
              />
            </div>
            <p className="text-muted-foreground">
              {policy.mode === "auto_review"
                ? "智能体将检查每项操作，并在需要你同意时询问你。"
                : "智能体在组织已授权范围内运行，先询问规则仍有效。"}
              {!canManage && " 由企业管理员统一配置。"}
            </p>
          </div>
          <div className="space-y-3 border-t pt-4">
            <SectionHeading variant="label">例外规则</SectionHeading>
            <Rules
              title="先询问"
              disabled={disabled}
              items={policy.ask}
              change={(ask) => update({ ask })}
            />
            <Rules
              title="从不询问"
              disabled={disabled}
              items={policy.never}
              change={(never) => update({ never })}
            />
            <Rules
              title="免询问连接器"
              disabled={disabled}
              items={policy.connectors}
              connectors={connectors ?? []}
              change={(connectors) => update({ connectors })}
            />
          </div>
        </>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </section>
  );
  if (!close)
    return (
      <div className="mx-auto w-full max-w-5xl space-y-5 px-4 pt-5 pb-5 sm:px-6">
        {subtitle}
        {body}
      </div>
    );
  return (
    <TorchlingModal title="组织与终端权限设置" subtitle={subtitle} size="md" onClose={close}>
      {body}
    </TorchlingModal>
  );
}
export function PermissionDialog({ close }: { close: () => void }) {
  return <GrokOrgPermissionsPanel close={close} />;
}
export function PermissionShortcut() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        <ShieldCheck size={15} />
        权限
      </Button>
      {open && <PermissionDialog close={() => setOpen(false)} />}
    </>
  );
}
