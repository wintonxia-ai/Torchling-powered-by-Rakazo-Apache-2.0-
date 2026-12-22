import { useLingui } from "@lingui/react/macro";
import { Badge, Button, SectionHeading } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { useContext, useMemo, useState } from "react";
import type { OrgStructureResponse } from "./api";
import {
  aiOrgPaneRows,
  aiOrgTree,
  enterprisePaneRows,
  enterpriseTree,
  findRole,
  paneTitle,
  roleTree,
} from "./model";
import { OrgNavigation } from "./Navigation";
import { OrgMemberPane } from "./OrgMemberPane";
import { OrgRolePane } from "./OrgRolePane";
import { OrgTree } from "./OrgTree";

export type OrgTab = "enterprise" | "ai-orgs" | "roles";
export type OrgAux = "norms" | "bot-templates" | "role-templates" | "ai-org-templates";

export interface OrgSelection {
  id: string;
  title: string;
  kind: string;
}

export function OrgWorkspace({
  structure,
  renderHeaderActions,
  onOpenAux,
  onOpenPersona,
  onOpenRole,
}: {
  structure: OrgStructureResponse;
  renderHeaderActions?: (selection: OrgSelection) => ReactNode;
  onOpenAux?: (target: OrgAux) => void;
  onOpenPersona?: (memberId: string) => void;
  onOpenRole?: (memberId: string) => void;
}) {
  const { t } = useLingui();
  const searchLabels: Record<OrgTab, string> = {
    enterprise: t`搜索成员、部门`,
    "ai-orgs": t`搜索 AI 组织`,
    roles: t`搜索 AI 岗位`,
  };
  const navigation = useContext(OrgNavigation);
  const { tab } = navigation;
  const open =
    onOpenPersona ??
    (navigation.openBot
      ? (memberId: string) => {
          const team = structure.aiOrgs.find((row) => row.members.some((m) => m.id === memberId));
          navigation.openBot?.(memberId.replace(/^bot\//, ""), team?.id.replace(/^team\//, ""));
        }
      : undefined);
  const [local, setLocal] = useState<{ tab: OrgTab; id: string }>();
  const nodes =
    tab === "enterprise"
      ? enterpriseTree(structure)
      : tab === "roles"
        ? roleTree(structure)
        : aiOrgTree(structure);
  const requested =
    tab === "ai-orgs" && navigation.team !== undefined
      ? "team/" + navigation.team
      : navigation.node;
  const selectedId =
    (navigation.selectNode || local?.tab !== tab || !nodes.some((node) => node.id === local.id)
      ? requested
      : local.id) ??
    (tab === "enterprise"
      ? structure.orgId
      : tab === "roles"
        ? (structure.roles[0]?.id ?? "ai-roles")
        : (structure.aiOrgs[0]?.id ?? "ai-orgs"));
  const select = navigation.selectNode ?? ((id: string) => setLocal({ tab, id }));
  const selection = useMemo(
    () => ({ id: selectedId, ...paneTitle(structure, selectedId) }),
    [structure, selectedId],
  );
  if (requested !== undefined && !nodes.some((node) => node.id === selectedId))
    return (
      <section className="space-y-3 p-5">
        <p role="status">所选节点已不可用，请重新选择。</p>
        <Button variant="outline" onClick={() => navigation.selectNode?.()}>
          重新选择
        </Button>
      </section>
    );
  return (
    <section aria-label={t`组织`} className="flex min-w-0 flex-1 flex-col overflow-y-auto">
      <div className="flex w-full flex-col">
        {onOpenAux ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button variant="text" size="sm" onClick={() => onOpenAux("norms")}>
              {t`企业规范`}
            </Button>
            <Button variant="text" size="sm" onClick={() => onOpenAux("bot-templates")}>
              {t`Bot 模板`}
            </Button>
            <Button variant="text" size="sm" onClick={() => onOpenAux("role-templates")}>
              {t`岗位模板`}
            </Button>
            <Button variant="text" size="sm" onClick={() => onOpenAux("ai-org-templates")}>
              {t`AI 组织模板`}
            </Button>
          </div>
        ) : null}
        {tab === "enterprise" && (
          <PaneFrame
            selection={selection}
            headerActions={renderHeaderActions?.(selection)}
            body={
              <div className="flex w-full min-w-0 flex-1 flex-col gap-3 pe-3 md:flex-row md:pe-5">
                <OrgTree
                  nodes={nodes}
                  departmentsOnly
                  selectedId={selectedId}
                  onSelect={select}
                  searchLabel={searchLabels.enterprise}
                />
                <div className="torch-card-elevated min-w-0 flex-1 self-stretch overflow-y-auto rounded-xl">
                  <OrgMemberPane
                    rows={enterprisePaneRows(structure, selectedId)}
                    departments={new Map(structure.nodes.map((node) => [node.id, node.name]))}
                    onOpenPersona={open}
                    onOpenRole={onOpenRole}
                  />
                </div>
              </div>
            }
          />
        )}
        {tab === "ai-orgs" && (
          <PaneFrame
            selection={selection}
            headerActions={renderHeaderActions?.(selection)}
            body={
              <div className="flex min-w-0 flex-col gap-4 pe-3 md:flex-row md:pe-5">
                <OrgTree
                  nodes={nodes}
                  selectedId={selectedId}
                  onSelect={select}
                  searchLabel={searchLabels["ai-orgs"]}
                />
                <div className="min-w-0 flex-1 space-y-4">
                  <div className="torch-card-elevated rounded-xl">
                    <OrgMemberPane
                      group={selection.title}
                      rows={aiOrgPaneRows(structure, selectedId).map((member) => ({
                        type: "member" as const,
                        member,
                        depth: 0,
                      }))}
                      onOpenPersona={open}
                      onOpenRole={onOpenRole}
                    />
                  </div>
                  {navigation.tools?.(selectedId, structure)}
                </div>
              </div>
            }
          />
        )}
        {tab === "roles" && (
          <PaneFrame
            selection={selection}
            headerActions={renderHeaderActions?.(selection)}
            body={
              <div className="flex min-w-0 flex-col gap-4 pe-3 md:flex-row md:pe-5">
                <OrgTree
                  nodes={nodes}
                  selectedId={selectedId}
                  onSelect={select}
                  searchLabel={searchLabels.roles}
                />
                <div className="min-w-0 flex-1 space-y-4">
                  <OrgRolePane role={findRole(structure, selectedId)} onOpenPersona={open} />
                  {navigation.tools?.(selectedId, structure)}
                </div>
              </div>
            }
          />
        )}
      </div>
    </section>
  );
}

function PaneFrame({
  selection,
  headerActions,
  body,
}: {
  selection: OrgSelection;
  headerActions?: ReactNode;
  body: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      <header className="flex min-h-14 flex-wrap items-center justify-between gap-3 px-5 pt-3">
        <div className="flex items-center gap-2.5">
          <SectionHeading as="h2" variant="heading">
            {selection.title}
          </SectionHeading>
          <Badge variant="jade">{selection.kind}</Badge>
        </div>
        {headerActions}
      </header>
      {body}
    </div>
  );
}
