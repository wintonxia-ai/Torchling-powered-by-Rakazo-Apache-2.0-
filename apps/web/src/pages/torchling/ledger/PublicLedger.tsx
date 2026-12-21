import { Button, SectionHeading } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useIdentityConfirmation } from "../../../components/account/ConfirmIdentityDialog";
import { useSave } from "../../../lib/query/query";
import type { Roster } from "../org/studio";
import { studio } from "../org/studio";
import type { Catalog, Linked, Policy, Post, Settings } from "./api";
import { keys, ledger, postKey, Refusal, read, sources, useMounts, useRead, write } from "./api";
import { Drafts } from "./Drafts";
import { Entries } from "./Entries";
import { LedgerSettings, LedgerSnapshot, settingsOf, validSettings } from "./LedgerSettings";
import { Drive } from "./ReadOnly";

export function PublicLedger({ ctx, profile = false }: { ctx: Post; profile?: boolean }) {
  const membership = useRead<Catalog>(ctx, "workspaces");
  const account = membership.data;
  const record = account?.requests?.find(
    (r) => r.kind === "bot" && r.result_id === ctx.bot && r.state === "approved",
  );
  const manager =
    !!account &&
    account.uid === ctx.uid &&
    !membership.error &&
    (account.admin || record?.applicant === ctx.uid);
  const configure =
    profile && account?.admin && account.canDecideBot && !!record && record.applicant !== ctx.uid;
  const policy = useRead<Policy>(ctx, ledger(ctx.bot) + "?action=policy", manager);
  if (!manager || !membership.isFetchedAfterMount || !policy.isFetchedAfterMount) return null;
  if (policy.error instanceof Refusal && [401, 403, 404].includes(policy.error.status)) return null;
  if (policy.error)
    return (
      <p role="alert">
        {policy.error.message}
        <Button size="sm" variant="ghost" onClick={() => void policy.refetch()}>
          重试
        </Button>
      </p>
    );
  if (!policy.data) return null;
  return (
    <>
      {configure ? (
        <Configure key={`policy-${policy.data.version}`} ctx={ctx} policy={policy.data} />
      ) : (
        profile && (
          <section className="p-4">
            <LedgerSnapshot value={policy.data} />
          </section>
        )
      )}
      {policy.data.writeMode === "scoped_ledger_write" && (
        <Board key={`board-${policy.data.version}`} ctx={ctx} policy={policy.data} />
      )}
    </>
  );
}
function Configure({ ctx, policy }: { ctx: Post; policy: Policy }) {
  const [value, set] = useState(() => settingsOf(policy));
  const client = useQueryClient();
  const { identityDialog, withIdentityConfirmation } = useIdentityConfirmation();
  const save = useSave<
    Settings,
    { version: number; spaceId: string; writeMode: Settings["writeMode"] }
  >({
    save: (settings) =>
      withIdentityConfirmation(() =>
        write(ledger(ctx.bot), {
          action: "configure",
          version: policy.version,
          ...(settings.writeMode === "none"
            ? { ...settingsOf(policy), writeMode: "none" }
            : settings),
        }),
      ),
    stale: [postKey(ctx)],
    failed: "配置未保存，请核对审批权限与版本。",
  });
  const changed = JSON.stringify(value) !== JSON.stringify(settingsOf(policy));
  return (
    <section className="shrink-0 space-y-3 p-4">
      <LedgerSettings value={value} change={set} />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          disabled={!validSettings(value) || !changed || save.pending}
          onClick={() => save.run(value)}
        >
          {save.pending ? "正在核验…" : "保存岗位权限"}
        </Button>
        <span className="text-body-sm text-muted-foreground">
          当前版本 {policy.version} · 变更需近期身份确认
        </span>
      </div>
      {save.error && (
        <p role="alert">
          {save.error.message}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void client.invalidateQueries({ queryKey: postKey(ctx) })}
          >
            刷新版本
          </Button>
        </p>
      )}
      {identityDialog}
    </section>
  );
}
// A policy does not grant file access. Match only an explicit link to an authorized catalog entry.
function useSource(ctx: Post) {
  const mounts = useMounts(ctx, true);
  const allowed = mounts.data?.map((m) => m.id) ?? [];
  const match = useQuery({
    queryKey: [...keys(ctx), "mounted", ctx.bot, allowed],
    enabled: allowed.length > 0,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const groups = await studio<Roster>(ctx.home, { action: "roster" }, signal);
      for (const team of groups.teams) {
        const data = await read<{ items: Linked[] }>(sources(team.id) + "?action=list", signal);
        const disk = data.items.find(
          (i) =>
            i.status === "active" &&
            i.publicBotId === ctx.bot &&
            allowed.includes(i.sourceFileSpaceId),
        );
        if (disk) return disk.sourceFileSpaceId;
      }
      return null;
    },
  });
  return !mounts.error && !match.error && match.data && allowed.includes(match.data)
    ? match.data
    : undefined;
}
export function Board({ ctx, policy }: { ctx: Post; policy: Policy }) {
  const [message, receipt] = useState("");
  const [archive, showArchive] = useState(false);
  const space = useSource(ctx);
  const canRecord = policy.allowedFolders.includes("ledgers");
  return (
    <section aria-label="本岗专属微盘" className="min-w-0 shrink-0 space-y-4 p-4 md:p-5">
      <header className="flex flex-wrap items-center gap-3">
        <SectionHeading variant="heading">本岗专属微盘</SectionHeading>
        <span className="text-body-sm text-muted-foreground">
          受控写入 · 原始记录只追加，定稿后锁版
        </span>
      </header>
      {message && (
        <p role="status" className="max-h-24 overflow-auto break-all text-body-sm text-link">
          {message}
        </p>
      )}
      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <div className="min-w-0 space-y-3 border-t pt-4">
          <SectionHeading>草稿区</SectionHeading>
          <Drafts ctx={ctx} receipt={receipt} canRecord={canRecord} />
        </div>
        <div className="min-w-0 space-y-3 border-t pt-4">
          <SectionHeading>台账区</SectionHeading>
          {canRecord ? (
            <Entries key={space ?? "local"} ctx={ctx} space={space} receipt={receipt} />
          ) : (
            <p>本岗未开放台账写入。</p>
          )}
          <details
            className="min-w-0 space-y-3 border-t pt-3"
            onToggle={(e) => showArchive(e.currentTarget.open)}
          >
            <summary className="cursor-pointer font-medium">定稿与凭证区 · 只读</summary>
            {archive && space ? (
              <Drive ctx={ctx} space={space} zone="finalized" fixed />
            ) : (
              <p className="text-body-sm text-muted-foreground">
                定稿与凭证原件已锁版。查阅原件需对应微盘读取权限。
              </p>
            )}
          </details>
        </div>
      </div>
    </section>
  );
}
