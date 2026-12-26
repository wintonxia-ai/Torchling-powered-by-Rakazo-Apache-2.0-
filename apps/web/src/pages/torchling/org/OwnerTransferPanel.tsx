import { useLingui } from "@lingui/react/macro";
import { useNow } from "@rakazo/chat-ui/hooks";
import {
  Badge,
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FieldGroup,
  FieldLabel,
  OptionSelect,
  SectionHeading,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import { SpaLink } from "../../../components/SpaLink";
import { useQueryUserId, useSave } from "../../../lib/query/query";
import { Identity } from "../ConversationPanel";
import type { PrepareResponse } from "./api";
import { getTeamLeaderEntry, OrgRefusal, prepareTransfer, transferOwner } from "./api";
import { ownerEntryDeniedCopy, transferConfirmWarning, transferEffectRows } from "./model";
import type { OrgMember, OwnerTransferResult } from "./types";

type Stage = "choose" | "confirm" | "done";

/** A 4xx answer is a definite refusal; transport errors and 5xx results stay unknown. */
function isDefiniteFailure(error: Error): boolean {
  return error instanceof OrgRefusal && error.status >= 400 && error.status < 500;
}

/**
 * Owner transfer (A03-3): choose the new owner, confirm the effects, then keep the result on
 * screen with the old entry's denied state so the before and after can be read continuously.
 */
export function OwnerTransferPanel({
  orgId,
  spaceId,
  revision,
  grantRevision,
  leaderId,
  teamName,
  onRefresh,
  currentOwnerName,
  candidates,
  onBack,
  onTransferred,
}: {
  orgId: string;
  spaceId?: string;
  revision: number;
  grantRevision: number;
  leaderId: string;
  teamName: string;
  onRefresh?: () => void;
  currentOwnerName: string;
  candidates: readonly OrgMember[];
  onBack?: () => void;
  onTransferred?: (result: OwnerTransferResult) => void;
}) {
  const { t } = useLingui();
  const [stage, setStage] = useState<Stage>("choose");
  const [newOwnerId, setNewOwnerId] = useState<string | null>(null);
  const [result, setResult] = useState<OwnerTransferResult | null>(null);
  const [transferUnknown, setTransferUnknown] = useState(false);
  const chosen = candidates.find((c) => c.id === newOwnerId) ?? null;
  const [preview, setPreview] = useState<PrepareResponse | null>(null);
  const now = useNow(stage === "confirm" ? 1000 : null);
  const expired = !!preview && Date.parse(preview.expiresAt) <= now;
  const refresh = () => {
    setPreview(null);
    setNewOwnerId(null);
    setTransferUnknown(false);
    setStage("choose");
    onRefresh?.();
  };
  const prepare = useSave<void, PrepareResponse>({
    save: async () => {
      if (chosen?.kind !== "bot" || chosen.id === leaderId) throw new Error(t`请选择其他 Bot。`);
      const saved = await prepareTransfer(
        {
          teamId: orgId,
          nextLeaderId: chosen.id,
          expectedRevision: revision,
          expectedGrantRevision: grantRevision,
        },
        spaceId,
      );
      if (saved.previousLeaderId !== leaderId || Date.parse(saved.expiresAt) <= Date.now())
        throw new Error(t`预览已失效，请重新读取。`);
      return saved;
    },
    stale: [],
    failed: t`预览未完成，请重新读取组织设计。`,
    onSaved: (saved) => {
      setTransferUnknown(false);
      setPreview(saved);
      setStage("confirm");
    },
    onFailed: refresh,
  });
  const transfer = useSave<void, OwnerTransferResult>({
    save: async () => {
      if (!preview || !chosen) throw new Error(t`请重新预览。`);
      return transferOwner(
        {
          orgId,
          newOwnerId: newOwnerId ?? "",
          expectedRevision: revision,
          expectedGrantRevision: grantRevision,
          requestId: preview.confirmationId,
        },
        preview,
        chosen.name,
        spaceId,
      );
    },
    stale: [["torchling", "org-structure"]],
    failed: t`请重新读取组织设计，核对换任结果。`,
    onFailed: (error) => {
      if (isDefiniteFailure(error)) refresh();
      else setTransferUnknown(true);
    },
    onSaved: (saved) => {
      setTransferUnknown(false);
      setResult(saved);
      setStage("done");
      onTransferred?.(saved);
    },
  });
  const effects = transferEffectRows();
  return (
    <section aria-label={t`负责人换任`} className="flex min-w-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 md:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <SectionHeading as="h2" variant="heading">
            {t`负责人换任`}
          </SectionHeading>
          {onBack ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={prepare.pending || transfer.pending}
              onClick={onBack}
            >
              {t`返回组织设计`}
            </Button>
          ) : null}
        </header>
        <ol aria-label="交接进度" className="flex flex-wrap gap-2">
          {(["choose", "confirm", "done"] as const).map((step, index) => (
            <li
              key={step}
              aria-current={step === stage ? "step" : undefined}
              className="rounded-full border px-4 py-1.5 text-body-sm text-muted-foreground aria-[current=step]:border-tone-jade/30 aria-[current=step]:bg-tone-jade/15 aria-[current=step]:text-tone-jade"
            >
              {index + 1}　{["选择人选", "核实影响", "核验交接"][index]}
            </li>
          ))}
        </ol>
        {stage === "choose" ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>
                  {teamName} / {t`发起换任`}
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <p className="flex items-center gap-2 text-body-sm">
                  <Identity name={currentOwnerName} bot />
                  {t`当前负责人：${currentOwnerName}`}
                </p>
                <FieldGroup>
                  <FieldLabel>{t`新负责人`}</FieldLabel>
                  <OptionSelect
                    aria-label={t`新负责人`}
                    value={newOwnerId}
                    placeholder={t`选择新负责人`}
                    disabled={prepare.pending}
                    options={candidates
                      .filter((c) => c.kind === "bot" && c.id !== leaderId)
                      .map((c) => ({ value: c.id, label: c.name }))}
                    onValueChange={setNewOwnerId}
                  />
                </FieldGroup>
                <Button disabled={!chosen || prepare.pending} onClick={() => void prepare.run()}>
                  {t`下一步确认`}
                </Button>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>{t`将发生`}</CardTitle>
              </CardHeader>
              <CardContent>
                <EffectRows rows={effects} />
              </CardContent>
            </Card>
          </div>
        ) : null}
        {stage === "confirm" ? (
          <div className="grid gap-4 lg:grid-cols-5">
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle>
                  {teamName} / {t`确认步骤`}
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted p-3">
                  <Identity name={currentOwnerName} bot />
                  {currentOwnerName} → <Identity name={chosen?.name ?? ""} bot />
                  {chosen?.name}
                </div>
                {preview && (
                  <p className="text-label text-muted-foreground">
                    组织版本 {preview.revision}　授权版本 {preview.grantRevision}　预检有效至{" "}
                    {new Date(preview.expiresAt).toLocaleString("zh-CN")}
                  </p>
                )}
                <Notice tone="warning">{transferConfirmWarning()}</Notice>
                <Step label={t`核对人选`}>{t`新负责人：${chosen?.name ?? ""}。`}</Step>
                <Step label={t`失效规则`}>{t`旧确认与旧指令在生效时刻起失效。`}</Step>
                <Step label={t`历史保留`}>{t`任务与执行证据按原有权限保留。`}</Step>
                <Step label={t`审计成对`}>{t`换任发起与决定成对记录。`}</Step>
              </CardContent>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>
                  {t`生效预览`} <Badge variant="gold">影响清单</Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <EffectRows rows={effects} />
                {transferUnknown ? (
                  <Notice tone="warning">
                    {t`换任结果尚未确认，请先重新读取组织设计核实是否已生效。`}
                  </Notice>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {transferUnknown ? (
                    <Button disabled={transfer.pending} onClick={() => refresh()}>
                      {t`请先重新读取核实是否已生效`}
                    </Button>
                  ) : expired ? (
                    <Button
                      disabled={prepare.pending || transfer.pending}
                      onClick={() => prepare.run()}
                    >
                      预检已过期，重新核实
                    </Button>
                  ) : (
                    <Button disabled={transfer.pending} onClick={() => transfer.run()}>
                      {t`确认换任`}
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    disabled={transfer.pending}
                    onClick={() => {
                      setPreview(null);
                      setTransferUnknown(false);
                      setStage("choose");
                    }}
                  >
                    {t`返回`}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        ) : null}
        {stage === "done" && result ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{t`换任已生效`}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <Notice tone="success">
                  {t`新负责人：${result.newOwnerName}。旧确认与旧指令已失效。`}
                </Notice>
                <EffectRows rows={effects} />
              </CardContent>
            </Card>
            <LeaderEntries
              spaceId={spaceId}
              revision={revision}
              grantRevision={grantRevision}
              result={result}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}

function LeaderEntries({
  spaceId,
  revision,
  grantRevision,
  result,
}: {
  spaceId?: string;
  revision: number;
  grantRevision: number;
  result: OwnerTransferResult;
}) {
  const { t } = useLingui();
  const uid = useQueryUserId();
  const options = {
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryKey: ["torchling", "leader-entry", uid, spaceId, result.orgId, result.effectiveAt],
  };
  const old = useQuery({
    ...options,
    queryKey: [...options.queryKey, revision, grantRevision],
    queryFn: async ({ signal }) => {
      try {
        await getTeamLeaderEntry(result.orgId, revision, grantRevision, signal, spaceId);
        return false;
      } catch (error) {
        if (error instanceof OrgRefusal && error.status === 403) return true;
        throw error;
      }
    },
  });
  const current = useQuery({
    ...options,
    queryKey: [...options.queryKey, result.revision, result.grantRevision],
    queryFn: async ({ signal }) => {
      const entry = await getTeamLeaderEntry(
        result.orgId,
        result.revision,
        result.grantRevision,
        signal,
        spaceId,
      );
      if (entry.leaderId !== result.newOwnerId) throw new Error(t`新负责人已变化。`);
      return entry.messages;
    },
  });
  const denied = ownerEntryDeniedCopy();
  const newOwnerPath = `/app/${encodeURIComponent(result.newOwnerId)}${
    spaceId ? `?spaceId=${encodeURIComponent(spaceId)}` : ""
  }`;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t`负责人入口`}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {old.isPending || old.isFetching || !old.isFetchedAfterMount ? (
          <p role="status">{t`正在核实旧入口…`}</p>
        ) : old.isError ? (
          <Notice tone="warning">{t`未能核实旧入口，请重新读取组织设计。`}</Notice>
        ) : old.data ? (
          <Notice tone="success">
            <strong>旧入口已撤权（403）</strong> <strong>{denied.title}</strong> {denied.body}
          </Notice>
        ) : (
          <Notice tone="error">{t`旧入口仍可读取，请联系管理员。`}</Notice>
        )}
        {current.isError ? (
          <Notice tone="warning">{t`无法读取新负责人入口。`}</Notice>
        ) : current.isPending || current.isFetching || !current.isFetchedAfterMount ? (
          <p role="status">{t`正在核实新负责人入口…`}</p>
        ) : (
          <>
            <Notice tone="success">
              <strong>新负责人入口已生效（前任私有记忆未继承）</strong>
            </Notice>
            {current.data.length ? (
              <ul className="space-y-2">
                {current.data.map((message, i) => (
                  <li key={`${message.createdAt}-${i}`} className="whitespace-pre-wrap break-words">
                    <strong>{message.role === "user" ? t`我` : result.newOwnerName}</strong>{" "}
                    {message.text}
                  </li>
                ))}
              </ul>
            ) : (
              <p>{t`新任期暂无消息`}</p>
            )}
            <SpaLink
              to={newOwnerPath}
              className={buttonVariants({
                variant: "secondary",
                size: "sm",
                className: "self-start",
              })}
            >
              {t`进入新负责人会话`}
            </SpaLink>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function EffectRows({ rows }: { rows: { key: string; state: string; tone: "ok" | "danger" }[] }) {
  return (
    <dl className="flex flex-col">
      {rows.map((row) => (
        <div
          key={row.key}
          className="flex items-center gap-3 border-b border-border py-2.5 last:border-b-0"
        >
          <dt className="min-w-0 flex-1 text-body-sm text-muted-foreground">{row.key}</dt>
          <dd>
            <Badge variant={row.tone === "danger" ? "destructive" : "secondary"}>{row.state}</Badge>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Step({ label, children }: { label: string; children: string }) {
  return (
    <div className="flex flex-col gap-1">
      <SectionHeading variant="label">{label}</SectionHeading>
      <p className="text-body-sm">{children}</p>
    </div>
  );
}
