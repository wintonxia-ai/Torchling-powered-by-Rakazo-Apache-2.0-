import { Button, Field, FieldGroup, FieldLabel, Input, toast } from "@rakazo/ui-web";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@rakazo/ui-web/components/ui/alert-dialog";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { useSave } from "../../../lib/query/query";
import type { Directory } from "../../../shell-v3/directory";
import { beginDissolveAiOrg, endDissolveAiOrg } from "../../../shell-v3/navigation-cache";
import type { ArchivePreview, ArchiveReceipt, Roster, Team } from "./studio";
import { orgRequest, useStudio } from "./studio";

function dissolvingBotIds(client: ReturnType<typeof useQueryClient>, uid: string, team: Team) {
  const ids = new Set<string>([team.leader]);
  for (const [, data] of client.getQueriesData<Roster>({ queryKey: ["org-studio", uid] })) {
    for (const bot of data?.bots ?? []) {
      if (bot.team === team.id || bot.space === team.space) ids.add(bot.id);
    }
  }
  const directory = client.getQueryData<Directory>(["torchling", "directory", uid]);
  for (const bot of directory?.bots ?? []) {
    if (ids.has(bot.id) || bot.id === team.leader) ids.add(bot.id);
  }
  return ids;
}

function formatArchivedAt(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN");
}

export function ArchiveAiOrgDialog({
  team,
  onClose,
  onDissolved,
}: {
  team: Team;
  onClose: () => void;
  onDissolved?: () => void;
}) {
  const { uid, refreshDirectory } = useStudio();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const leaveDissolvedTeam = () => {
    const next = new URLSearchParams(params);
    next.delete("team");
    next.delete("group");
    const search = next.toString();
    navigate({ pathname: "/w/org/ai-orgs", search: search ? `?${search}` : "" }, { replace: true });
  };
  const releaseDissolve = () => endDissolveAiOrg(uid, team.id);
  const [confirmName, setName] = useState("");
  const [preview, setPreview] = useState<ArchivePreview>();
  const [previewError, setPreviewError] = useState("");
  const [previewing, setPreviewing] = useState(true);
  const [receipt, setReceipt] = useState<ArchiveReceipt>();
  const matches = team.edit && confirmName === team.name.trim() && confirmName.length > 0;
  const retryPreview = useRef<AbortController | null>(null);
  const abortRetryPreview = () => {
    retryPreview.current?.abort();
    retryPreview.current = null;
  };
  const loadPreview = (manualRetry = false) => {
    if (manualRetry) abortRetryPreview();
    const ac = new AbortController();
    if (manualRetry) retryPreview.current = ac;
    setPreviewing(true);
    setPreviewError("");
    void orgRequest<ArchivePreview>(
      "ai-organizations",
      team.space,
      { action: "archive_preview", id: team.id },
      ac.signal,
    )
      .then((next) => {
        if (ac.signal.aborted) return;
        setPreview(next);
        setPreviewing(false);
        if (retryPreview.current === ac) retryPreview.current = null;
      })
      .catch((error: unknown) => {
        if (ac.signal.aborted) return;
        setPreview(undefined);
        setPreviewError(error instanceof Error ? error.message : "无法读取解散影响，请重试。");
        setPreviewing(false);
        if (retryPreview.current === ac) retryPreview.current = null;
      });
    return ac;
  };
  useEffect(() => {
    const ac = loadPreview();
    return () => {
      ac.abort();
      abortRetryPreview();
      endDissolveAiOrg(uid, team.id);
    };
  }, [uid, team.id, team.space]);
  const stale = [
    ["org-studio", uid],
    ["ai-organizations", uid],
    ["torchling", "org-structure", uid],
    ["torchling", "directory", uid],
  ];
  const save = useSave({
    save: () =>
      orgRequest<ArchiveReceipt>("ai-organizations", team.space, {
        action: "archive",
        id: team.id,
        expectedRevision: team.revision,
        expectedMemberRevision: team.memberRevision,
        confirmName,
      }),
    // The workbench reads the owner list. Refreshing it first can unmount this
    // dialog and suppress useSave's onSaved navigation.
    stale: onDissolved ? [] : stale,
    failed: "解散未完成，请刷新后核对组织状态。",
    onSaved: (saved) => {
      if (onDissolved) {
        releaseDissolve();
        onDissolved();
        for (const queryKey of stale) void client.invalidateQueries({ queryKey });
        void refreshDirectory();
        return;
      }
      setReceipt(saved);
      leaveDissolvedTeam();
      void refreshDirectory();
    },
    onFailed: () => {
      releaseDissolve();
    },
  });
  const confirmDissolve = () => {
    beginDissolveAiOrg(uid, team.id, team.space, dissolvingBotIds(client, uid, team));
    if (!onDissolved) leaveDissolvedTeam();
    save.run();
  };
  const finish = () => {
    abortRetryPreview();
    releaseDissolve();
    onClose();
    leaveDissolvedTeam();
    void refreshDirectory();
  };
  const closeDialog = () => {
    abortRetryPreview();
    releaseDissolve();
    onClose();
  };
  if (receipt)
    return (
      <TorchlingModal
        title="解散完成"
        size="sm"
        onClose={finish}
        closeOnBackdrop={false}
        footer={<Button onClick={finish}>完成</Button>}
      >
        <FieldGroup>
          <p className="text-body-sm">「{team.name}」已解散。请核对本次影响：</p>
          <ul className="list-disc space-y-2 ps-5 text-body-sm">
            <li>已归档 Bot {receipt.archivedBotIds.length} 个</li>
            <li>已解绑 Bot {receipt.unlinkedBotIds.length} 个</li>
            <li>已停用工作流 {receipt.disabledWorkflows} 个</li>
            <li>已关闭任务 {receipt.closedTaskStates} 个</li>
            <li>完成时间 {formatArchivedAt(receipt.archivedAt)}</li>
          </ul>
        </FieldGroup>
      </TorchlingModal>
    );
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !save.pending) closeDialog();
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogTitle>解散 AI 组织</AlertDialogTitle>
        <FieldGroup>
          {previewing && <p role="status">正在读取解散影响…</p>}
          {previewError && (
            <Notice tone="error">
              {previewError}
              <Button size="sm" variant="ghost" onClick={() => loadPreview(true)}>
                重试
              </Button>
            </Notice>
          )}
          {preview && (
            <>
              <ul className="list-disc space-y-2 ps-5 text-body-sm">
                <li>涉及活跃 Bot {preview.activeBotCount} 个</li>
                <li>将解绑关联公共 Bot {preview.linkedBotCount} 个</li>
                <li>将停用工作流 {preview.activeWorkflowCount} 个</li>
                <li>将关闭任务状态 {preview.openTaskStateCount} 个</li>
                <li>停用内部工作流，结束尚未完成的流程任务。</li>
                <li>归档负责人及所有专属 Bot。</li>
                <li>外链私人 Bot 仅解除关联，仍可在原空间使用。</li>
                <li>保留全部历史会话、消息、工作单和审计记录。</li>
                <li>解散后不会在登录或升级时自动重建，需要时可手动重新建立。</li>
              </ul>
              {preview.warning && (
                <p className="text-body-sm text-muted-foreground">{preview.warning}</p>
              )}
            </>
          )}
          <Field>
            <FieldLabel htmlFor="archive-team-name" className="wrap-anywhere">
              输入「{team.name.trim()}」以确认解散
            </FieldLabel>
            <Input
              id="archive-team-name"
              autoComplete="off"
              value={confirmName}
              disabled={save.pending || previewing}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
        </FieldGroup>
        <AlertDialogFooter>
          <Button variant="outline" disabled={save.pending} onClick={closeDialog}>
            取消
          </Button>
          <Button
            variant="destructive"
            disabled={!matches || save.pending || previewing || !preview}
            onClick={confirmDissolve}
          >
            {save.pending ? "正在解散…" : "确认解散组织"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function RenameOrganization({ team, close }: { team: Team; close: () => void }) {
  const { uid, home } = useStudio();
  const client = useQueryClient();
  const [original] = useState(team);
  const [draft, setDraft] = useState(original.name);
  const name = draft.trim();
  const size = Array.from(name).length;
  const valid = size > 0 && size <= 60 && !name.includes("\0") && name !== original.name;
  const rosterKey = ["org-studio", uid, home, "roster"];
  const directoryKey = ["torchling", "directory", uid];
  const save = useMutation({
    mutationFn: () =>
      orgRequest<Pick<Team, "name" | "id" | "revision"> & { spaceId: string }>(
        "ai-organizations",
        original.space,
        {
          action: "rename",
          id: original.id,
          expectedRevision: original.revision,
          name,
        },
      ),
    onError: () => client.invalidateQueries({ queryKey: rosterKey }),
    onSuccess: async (updated) => {
      await Promise.all(
        [rosterKey, directoryKey].map((queryKey) =>
          client.cancelQueries({ queryKey, exact: true }),
        ),
      );
      client.setQueryData<Roster>(
        rosterKey,
        (data) =>
          data && {
            ...data,
            teams: data.teams.map((t) =>
              t.id === updated.id && t.revision <= updated.revision
                ? { ...t, name: updated.name, revision: updated.revision }
                : t,
            ),
          },
      );
      client.setQueryData<Directory>(
        directoryKey,
        (data) =>
          data && {
            ...data,
            spaces: data.spaces.map((s) =>
              s.id === updated.spaceId ? { ...s, name: updated.name } : s,
            ),
          },
      );
      for (const queryKey of [
        directoryKey,
        ["torchling", "workbench", uid],
        ["org-studio", uid],
        ["torchling", "org-structure", uid],
        ["ai-organizations", uid],
        ["torchling", "internal-governance", uid],
      ])
        void client.invalidateQueries({ queryKey });
      close();
      toast.success("已修改组织名称");
    },
  });
  return (
    <TorchlingModal
      title="修改组织名称"
      size="sm"
      busy={save.isPending}
      onClose={close}
      footer={
        <>
          <Button variant="outline" disabled={save.isPending} onClick={close}>
            取消
          </Button>
          <Button type="submit" form="rename-organization" disabled={!valid || save.isPending}>
            {save.isPending ? "正在保存…" : "保存"}
          </Button>
        </>
      }
    >
      <form
        id="rename-organization"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid && !save.isPending) save.mutate();
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="team-name">组织名称（最多 60 个字符）</FieldLabel>
            <Input
              id="team-name"
              value={draft}
              disabled={save.isPending}
              onChange={(event) => setDraft(event.target.value)}
            />
          </Field>
          {size > 60 && <Notice tone="error">请将组织名称缩短至 60 个字符以内。</Notice>}
          {save.error && <Notice tone="error">{save.error.message}</Notice>}
        </FieldGroup>
      </form>
    </TorchlingModal>
  );
}

export function EvolutionRebuild() {
  const { home, uid, refreshDirectory } = useStudio();
  const client = useQueryClient();
  const [requestId] = useState(() => crypto.randomUUID());
  const rebuild = useMutation({
    mutationFn: () =>
      orgRequest<{ teamId: string; spaceId: string; evolutionInitState: "active" }>(
        "ai-organizations",
        home,
        { action: "rebuild_evolution", requestId },
      ),
    onSuccess: async () => {
      toast.success("已重新建立我的 AI 进化组织");
      await refreshDirectory();
      await Promise.all(
        [
          ["org-studio", uid],
          ["ai-organizations", uid],
          ["torchling", "directory", uid],
        ].map((queryKey) => client.invalidateQueries({ queryKey })),
      );
    },
  });
  return (
    <div className="rounded-xl bg-muted/60 px-4 py-4">
      <p className="text-body-sm text-muted-foreground">
        我的 AI 进化组织已解散，系统不会自动重建。
      </p>
      <Button className="mt-3" disabled={rebuild.isPending} onClick={() => rebuild.mutate()}>
        {rebuild.isPending ? "正在重新建立…" : "重新建立我的 AI 进化组织"}
      </Button>
      {rebuild.error && (
        <div className="mt-3">
          <Notice tone="error">{rebuild.error.message}</Notice>
        </div>
      )}
    </div>
  );
}
