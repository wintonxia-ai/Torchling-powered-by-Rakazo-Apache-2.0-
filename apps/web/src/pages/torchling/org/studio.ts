import catalog from "@rakazo/contracts/role-templates.v1.json";
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { useQuery } from "@tanstack/react-query";
import { recheckSessionOnUnauthorized } from "../../../lib/query/rpc";
import { authorizedList, keepScopedData } from "../../../shell-v3/navigation-cache";
import { useWorkspace } from "../../../shell-v3/workspace-context";

export type Family = "norms" | "bot-templates" | "role-templates" | "ai-org-templates";
export type Design = {
  name: string;
  body: string;
  notes: string;
  base: string;
  members: { template: string; name: string }[];
};

import published from "../../../../../api/src/routes/torchling-org/public-library/data.json";
export const publishedLibrary = published;
export type Persona = (typeof published.families)["bot-templates"][number];
export type Job = (typeof published.families)["role-templates"][number];
export type Blueprint = (typeof published.families)["ai-org-templates"][number] & {
  members: { position: Job; personality: Persona; revision: number }[];
};
export type Payload = Job | Persona | Blueprint | (typeof published.families.norms)[number];
export type Template = {
  readonly reviewRuleMatched?: boolean;
  kind: "platform" | "enterprise";
  payload?: Payload;
  pack?: string;
  teamCompatible?: boolean;
  edition?: string;
  digest?: string;
  id: string;
  revision: number;
  family: Family;
  design: Design;
  archived?: boolean;
  origin?: { id: string; name: string; version: number } | null;
};
export type Library = {
  edition: string;
  digest: string;
  writes: boolean;
  reviewGates: boolean;
  editable: boolean;
  platform: Template[];
  items: Template[];
};
export type Instance = {
  id: string;
  kind: "private" | "public" | "project" | "team";
  name: string;
  color: string;
  avatarSet?: "organic" | "rakazo";
  voiceId?: string | null;
  autoSpeak?: boolean;
  main: boolean;
  space: string;
  edit: boolean;
  team: string | null;
  pending: boolean;
  linked?: boolean;
  roles: string[];
  roleNames?: string[];
  positionRevision: number;
  subject: string | null;
  projectProfile?: {
    skills: { id: string; version: string; state: string }[];
    workflows: { id: string; revision: number }[];
    routines: number;
    bound: boolean;
  } | null;
};
export type EvolutionInitState = "active" | "paused" | "dissolved";
export type TeamKind = "custom" | "evolution" | "coding";
export type Team = {
  isDefault?: boolean;
  id: string;
  space: string;
  name: string;
  leader: string;
  edit: boolean;
  revision: number;
  memberRevision: number;
  pausedAt?: string | null;
  kind?: TeamKind;
};
export type AiOrgIndexItem = {
  id: string;
  pausedAt?: string | null;
  kind?: TeamKind;
  isDefault?: boolean;
};
export type AiOrgIndex = {
  items?: AiOrgIndexItem[];
  teams?: AiOrgIndexItem[];
  evolutionInitState?: EvolutionInitState;
};
export type ArchivePreview = {
  teamId: string;
  name: string;
  isDefaultEvolution: boolean;
  activeBotCount: number;
  linkedBotCount: number;
  activeWorkflowCount: number;
  openTaskStateCount: number;
  warning: string;
};
export type ArchiveReceipt = {
  archived: true;
  teamId: string;
  spaceId: string;
  archivedBotIds: string[];
  unlinkedBotIds: string[];
  archivedAt: string;
  disabledWorkflows: number;
  closedTaskStates: number;
  evolutionInitState?: EvolutionInitState;
};
export type RetiredService = {
  id: string;
  space: string;
  kind: "project" | "public";
  name: string;
  retirement: string;
};
export type Roster = {
  bots: Instance[];
  teams: Team[];
  retired?: RetiredService[];
  evolutionInitState?: EvolutionInitState;
};
export function pausedAtOf(team: Pick<Team, "pausedAt">) {
  return team.pausedAt ?? null;
}
export function isTeamPaused(team: Pick<Team, "pausedAt">) {
  return Boolean(pausedAtOf(team));
}
export function isEvolutionOrg(team: Pick<Team, "kind" | "isDefault">) {
  return team.kind === "evolution" || team.isDefault === true;
}
/** Pause, resume and dissolve follow roster owner `edit`. Enterprise admin-only actions stay elsewhere on the page. */
export function canManageOrgLifecycle(team: Pick<Team, "edit"> | undefined) {
  return team?.edit === true;
}
export function mergeOrgIndex(roster: Roster, index?: AiOrgIndex | null): Roster {
  const extras = new Map((index?.items ?? index?.teams ?? []).map((item) => [item.id, item]));
  return {
    ...roster,
    evolutionInitState: index?.evolutionInitState ?? roster.evolutionInitState,
    teams: roster.teams.map((team) => {
      const extra = extras.get(team.id);
      return {
        ...team,
        kind: extra?.kind ?? team.kind,
        isDefault: team.isDefault ?? extra?.isDefault,
        pausedAt: extra && extra.pausedAt !== undefined ? extra.pausedAt : (team.pausedAt ?? null),
      };
    }),
  };
}
export type Publication = {
  title: string;
  scope: string;
  content: string;
  revision: number;
  version: string;
  publishedAt: string;
  enabled: boolean;
};
export const families: Record<Family, string> = {
  norms: "企业规范",
  "bot-templates": "Bot 模板",
  "role-templates": "岗位模板",
  "ai-org-templates": "AI 组织模板",
};
export function roleName(instance: Instance) {
  if (instance.pending) return "待负责人确认";
  const label =
    instance.roleNames?.join("、") ||
    instance.roles
      .map((id) => catalog.roles.find((r) => r.id === id)?.name)
      .filter(Boolean)
      .join("、") ||
    (instance.roles.length ? "自定义岗位" : "");
  if (instance.kind === "public") return label ? `公共服务 · ${label}` : "公共服务岗";
  if (instance.kind === "project") return label ? `项目岗 · ${label}` : "项目服务岗";
  if (instance.kind === "private") {
    if (instance.main) return `主 Bot · ${label || "私人主助手"}`;
    return label || (instance.edit ? "通用协助" : "岗位未公开");
  }
  return (
    (instance.main ? "负责人 · " : "") + (label || (instance.edit ? "待配置岗位" : "岗位未公开"))
  );
}
export class StudioAccessDenied extends Error {}
export async function orgRequest<T>(
  path: string,
  space: string,
  op?: object,
  signal?: AbortSignal,
  receipt?: string,
): Promise<T> {
  if (!space) throw Error("工作空间不可用");
  const deadline = deadlineSignal(30000, signal);
  const r = await fetch(`/api/v1/torchling/${path}`, {
    method: op ? "POST" : "GET",
    body: op ? JSON.stringify(op) : undefined,
    credentials: "same-origin",
    cache: "no-store",
    mode: "same-origin",
    redirect: "error",
    signal: deadline,
    headers: {
      "X-Rakazo-Space-Id": space,
      ...(receipt ? { "Idempotency-Key": receipt } : {}),
      ...(op ? { "Content-Type": "application/json" } : {}),
    },
  }).catch((e: unknown) => {
    if (e instanceof TypeError || (e instanceof Error && e.name === "TimeoutError"))
      throw Error("网络连接异常，请重试。");
    throw e;
  });
  if (
    path === "ai-organizations" &&
    op &&
    "action" in op &&
    (op.action === "archive" ||
      op.action === "rename" ||
      op.action === "pause" ||
      op.action === "resume" ||
      op.action === "archive_preview" ||
      op.action === "rebuild_evolution") &&
    (r.status === 409 || r.status === 400)
  ) {
    const failure = await readBoundedJsonResponse<{ error?: string }>(r, 4096, deadline);
    throw Error(failure.error || "请刷新组织状态后重试。");
  }
  if (r.status === 403) throw new StudioAccessDenied("无权查看或更改此对象。");
  if (r.status === 401) recheckSessionOnUnauthorized(401);
  if (!r.ok)
    throw Error(
      r.status === 409
        ? "资料已变化，请重新打开后再提交。"
        : r.status === 400
          ? "请核对内容与岗位适用范围。"
          : "服务暂不可用，请重试。",
    );
  return readBoundedJsonResponse<T>(r, 4 * 1024 * 1024, deadline);
}
export function studio<T>(space: string, op: object, signal?: AbortSignal) {
  return orgRequest<T>("org/studio", space, op, signal);
}
export function useStudio() {
  const { data, refreshDirectory } = useWorkspace();
  const home = data.spaces.find((s) => s.kind === "private")?.id ?? "";
  const catalog = data.admin
    ? data.spaces.find((s) => s.kind === "shared" && s.manager)?.id
    : undefined;
  return { home, catalog, uid: data.uid, admin: data.admin === true, refreshDirectory };
}
// Studio also serves project details. Only the independent directory excludes project services.
export function directoryRoster(roster: Roster, spaces: readonly { id: string; kind: string }[]) {
  const projectSpaces = new Set(
    spaces.filter((space) => space.kind === "project").map((space) => space.id),
  );
  return {
    ...roster,
    bots: roster.bots.filter(
      (b) =>
        b.kind !== "project" &&
        !projectSpaces.has(b.space) &&
        !("serviceScope" in b && b.serviceScope === "project") &&
        !("spaceKind" in b && b.spaceKind === "project") &&
        !("projectId" in b && b.projectId),
    ),
  };
}

export function useRoster() {
  const { home, uid } = useStudio();
  return useQuery({
    queryKey: ["org-studio", uid, home, "roster"],
    queryFn: async ({ signal }) => {
      const roster = await studio<Roster>(home, { action: "roster" }, signal);
      try {
        const index = await orgRequest<AiOrgIndex>("ai-organizations", home, undefined, signal);
        return mergeOrgIndex(roster, index);
      } catch (error) {
        if (signal.aborted) throw error;
        return mergeOrgIndex(roster);
      }
    },
    ...authorizedList,
    placeholderData: keepScopedData(uid, home),
  });
}
/** Only for editing a saved v1 design or looking up its historical member keys. */
export function useLegacyCatalog(enabled: boolean) {
  const { home, uid } = useStudio();
  return useQuery({
    queryKey: ["org-studio", uid, home, "catalog", "legacy"],
    enabled,
    queryFn: ({ signal }) => studio<{ platform: Template[] }>(home, { action: "catalog" }, signal),
    ...authorizedList,
  });
}
export function useLibrary() {
  const { home, uid } = useStudio();
  return useQuery({
    queryKey: ["org-studio", uid, home, "catalog", published.edition],
    queryFn: ({ signal }) => studio<Library>(home, { action: "catalogV2" }, signal),
    ...authorizedList,
  });
}
export const botPath = (id: string) => `/w/org/ai-orgs/bots/${encodeURIComponent(id)}`;
export const groupPath = (team?: string | null, kind?: string) =>
  `/w/org/ai-orgs?${new URLSearchParams(team ? { team } : { group: kind ?? "private" })}`;

export function lockedRef({ kind, id, family, revision, digest, edition }: Template) {
  if (!digest || edition !== published.edition) throw Error("目录已更新，请刷新后重新选择。");
  return { kind, id, family, revision, digest, edition };
}
export type Preview = {
  previewDigest: string;
  preview: {
    readonly reviewRuleMatched?: boolean;
    diff?: { label: string; before: string; after: string }[];
    team?: string;
    leader?: string;
    version?: number;
    count?: number;
    assignee?: string;
    pending?: string;
    enabled?: boolean;
    workflow?: string;
    stage?: string;
    input?: {
      targetBotId?: string;
      changes?: object;
      nodes?: { nodeId: string; name: string; assigneeBotId: string }[];
    };
  };
};
export function previewTemplate(space: string, t: Template, target: object) {
  return studio<Preview>(space, { action: "previewV2", ref: lockedRef(t), target });
}
export function saveTemplate<T>(
  space: string,
  t: Template,
  target: object,
  requestId: string,
  previewDigest: string,
  action = "applyV2",
) {
  return studio<T>(space, {
    action,
    requestId,
    previewDigest,
    ref: lockedRef(t),
    target,
    confirm: true,
  });
}
