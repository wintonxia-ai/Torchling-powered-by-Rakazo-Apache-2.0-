import { useLingui } from "@lingui/react/macro";
import { Badge, Button } from "@rakazo/ui-web";
import { useContext, useState } from "react";
import { Notice } from "../../../components/Notice";
import { Identity } from "../ConversationPanel";
import type { OrgStructureResponse } from "./api";
import { OrgNavigation } from "./Navigation";
import type { NodeActionMode } from "./NodeActionDialog";
import { NodeActionDialog } from "./NodeActionDialog";
import type { OrgAux, OrgSelection } from "./OrgWorkspace";
import { OrgWorkspace } from "./OrgWorkspace";
import { OwnerTransferPanel } from "./OwnerTransferPanel";
import { useStructure } from "./useStructure";

export function AdminOrgStructurePage({
  uid,
  onOpenAux,
  onOpenProjectAdminGrant,
  onOpenPersona,
  onOpenRole,
}: {
  uid: string;
  onOpenAux?: (target: OrgAux) => void;
  onOpenProjectAdminGrant?: () => void;
  onOpenPersona?: (memberId: string) => void;
  onOpenRole?: (memberId: string) => void;
}) {
  const { t } = useLingui();
  const [view, setView] = useState<"structure" | "transfer">("structure");
  const { team: teamId, tab } = useContext(OrgNavigation);
  const [transferTeam, setTransferTeam] = useState<OrgStructureResponse["teams"][number] | null>(
    null,
  );
  const [dialog, setDialog] = useState<{
    mode: NodeActionMode;
    selection: OrgSelection;
  } | null>(null);
  const query = useStructure(uid, "design");
  if (query.isError) {
    return (
      <div className="p-4">
        <Notice tone="error">
          {t`无法读取组织结构。`}
          <Button variant="text" size="sm" className="ms-2" onClick={() => void query.refetch()}>
            {t`重新读取`}
          </Button>
        </Notice>
      </div>
    );
  }
  if (!query.data) {
    return (
      <p role="status" className="p-4 text-body-sm text-muted-foreground">
        {t`正在读取组织结构…`}
      </p>
    );
  }
  const structure = query.data;
  const team =
    tab === "ai-orgs" ? structure.teams.find((item) => item.teamId === teamId) : undefined;
  const leader = structure.aiOrgs
    .flatMap((row) => row.members)
    .concat(structure.members)
    .find((m) => m.id === `bot/${team?.leaderId}`)?.name;
  const eligible = team?.candidates.some((candidate) => candidate.botId !== team.leaderId);
  if (view === "transfer" && transferTeam) {
    const transferLeader = structure.aiOrgs
      .flatMap((row) => row.members)
      .concat(structure.members)
      .find((m) => m.id === `bot/${transferTeam.leaderId}`)?.name;
    return (
      <OwnerTransferPanel
        key={JSON.stringify([
          uid,
          transferTeam.teamId,
          transferTeam.spaceId,
          transferTeam.revision,
          transferTeam.grantRevision,
        ])}
        spaceId={transferTeam.spaceId}
        orgId={transferTeam.teamId}
        revision={transferTeam.revision}
        grantRevision={transferTeam.grantRevision}
        leaderId={transferTeam.leaderId}
        teamName={transferTeam.name}
        currentOwnerName={transferLeader ?? t`当前 Bot`}
        candidates={transferTeam.candidates.map((c) => ({
          id: c.botId,
          name: c.name,
          kind: "bot",
          role: "",
          deptId: null,
        }))}
        onBack={() => {
          setView("structure");
          setTransferTeam(null);
          void query.refetch();
        }}
        onRefresh={() => {
          setView("structure");
          setTransferTeam(null);
          void query.refetch();
        }}
      />
    );
  }
  return (
    <>
      <OrgWorkspace
        structure={structure}
        onOpenAux={onOpenAux}
        onOpenPersona={onOpenPersona}
        onOpenRole={onOpenRole}
        renderHeaderActions={(selection) => {
          const isDepartment = structure.nodes.some(
            (node) => node.kind === "dept" && node.id === selection.id,
          );
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setDialog({ mode: "add-dept", selection })}
              >
                {t`添加部门`}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setDialog({ mode: "add-member", selection })}
              >
                {t`调配成员`}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={!isDepartment}
                onClick={() => setDialog({ mode: "adjust", selection })}
              >
                {t`调整部门`}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!isDepartment}
                onClick={() => setDialog({ mode: "delete", selection })}
              >
                {t`删除部门`}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setDialog({ mode: "add-bot", selection })}
              >{t`添加 Bot`}</Button>
              {team && (
                <>
                  <div className="me-2 ms-1 flex items-center gap-2 rounded-xl border bg-card px-3 py-1.5 text-body-sm">
                    <Identity name={leader ?? team.name} bot />
                    <span>{leader ?? team.name}</span>
                    <Badge variant="gold">{leader ? "负责人" : "换任组织"}</Badge>
                  </div>

                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!eligible || !team}
                    onClick={() => {
                      if (!team) return;
                      setTransferTeam(team);
                      setView("transfer");
                    }}
                  >
                    {t`负责人换任`}
                  </Button>
                  {!eligible && (
                    <span className="text-caption text-muted-foreground">{t`暂无可换任的 Bot`}</span>
                  )}
                </>
              )}
              {onOpenProjectAdminGrant ? (
                <Button variant="secondary" size="sm" onClick={onOpenProjectAdminGrant}>
                  {t`授权项目管理员`}
                </Button>
              ) : null}
            </div>
          );
        }}
      />
      {dialog ? (
        <NodeActionDialog
          key={`${dialog.mode}:${dialog.selection.id}`}
          mode={dialog.mode}
          structure={structure}
          selection={{ id: dialog.selection.id, title: dialog.selection.title }}
          onClose={() => setDialog(null)}
          onSaved={() => {
            void query.refetch();
          }}
        />
      ) : null}
    </>
  );
}
