import { t } from "@lingui/core/macro";
import catalog from "@rakazo/contracts/role-templates.v1.json";
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { z } from "zod";
import publicLibrary from "../../../../../api/src/routes/torchling-org/public-library/data.json";
import { recheckSessionOnUnauthorized } from "../../../lib/query/rpc";
import { errorText } from "../../../lib/query/user-error";
import type {
  NodeAddInput,
  NodeAdjustInput,
  NodeChange,
  NodeDeleteInput,
  OrgMember,
  OrgNode,
  OrgStructure,
  OwnerTransferInput,
  OwnerTransferResult,
  TeamConfirmInput,
  TeamPrepareInput,
} from "./types";

// Wire shapes follow /api/v1/torchling/org: tree/design carry structure
// revision and department nodes; node-add/adjust/delete write the structure.
const root = "/api/v1/torchling/org";

const id = z.string().min(1);
const version = z.number().int().positive();
const composition = z.enum(["human", "mixed", "ai"]);
const wireNode = z.object({
  id,
  parentId: id.nullable(),
  kind: z.enum(["enterprise", "department", "human", "bot", "aiOrg", "position"]),
  name: z.string(),
  composition: composition.nullable().optional(),
  departmentId: id.nullable().optional(),
  businessTitle: z.string().nullable().optional(),
});
const tree = z.object({
  mode: z.literal("readonly"),
  revision: version,
  tabs: z.array(z.string()),
  nodes: z.array(wireNode),
});
const team = z.object({
  teamId: z.uuid(),
  spaceId: id,
  name: z.string(),
  leaderId: id,
  revision: version,
  grantRevision: version,
  candidates: z.array(z.object({ botId: id, name: z.string() })),
});
const design = z.object({
  mode: z.literal("design"),
  revision: version,
  tabs: z.array(z.string()),
  nodes: z.array(wireNode),
  teams: z.array(team),
});
const prepare = z.object({
  confirmationId: z.uuid(),
  teamId: z.uuid(),
  previousLeaderId: id,
  nextLeaderId: id,
  revision: version,
  grantRevision: version,
  expiresAt: z.iso.datetime(),
});
const confirm = z.object({
  teamId: z.uuid(),
  leaderId: id,
  revision: version,
  grantRevision: version,
  effectiveAt: z.iso.datetime(),
});
const entry = z.object({
  teamId: z.uuid(),
  leaderId: id,
  revision: version,
  grantRevision: version,
  messages: z.array(
    z.object({ role: z.enum(["user", "bot"]), text: z.string(), createdAt: z.iso.datetime() }),
  ),
});
const nodeChange = z.object({ nodeId: id, revision: version, replayed: z.boolean() });
const refusal = z.object({ code: id, error: id });

export type TreeResponse = z.infer<typeof tree>;
export type DesignResponse = z.infer<typeof design>;
export type WireNode = z.infer<typeof wireNode>;
export type WireTeam = z.infer<typeof team>;
export type PrepareResponse = z.infer<typeof prepare>;
export type ConfirmResponse = z.infer<typeof confirm>;
export type EntryResponse = z.infer<typeof entry>;
export type NodeChangeResponse = z.infer<typeof nodeChange>;

export class OrgRefusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

let activeSpaceId: string | null = null;

export function setActiveSpaceId(id: string | null) {
  if (id === activeSpaceId) return;
  activeSpaceId = id;
  for (const notify of listeners) notify();
}

const listeners = new Set<() => void>();
export function subscribeSpace(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

export function getActiveSpaceId() {
  return activeSpaceId ?? new URLSearchParams(window.location.search).get("spaceId");
}

async function request(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
  spaceId = getActiveSpaceId(),
) {
  const headers = new Headers();
  if (spaceId) headers.set("X-Rakazo-Space-Id", spaceId);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const deadline = deadlineSignal(20_000, signal);
  const response = await fetch(root + path, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
    mode: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal: deadline,
  });
  if (response.status === 401) {
    recheckSessionOnUnauthorized(401);
    throw new OrgRefusal(401, t`登录已失效，请重新登录。`);
  }
  if (response.status === 503) throw new OrgRefusal(503, t`组织服务暂不可用，请稍后重新读取。`);
  if (response.status >= 400 && response.status < 500) {
    const failure = refusal.safeParse(
      await response.json().catch((cause: unknown) => {
        if (cause instanceof SyntaxError) return null;
        throw cause;
      }),
    );
    const fallback =
      response.status === 403
        ? t`当前账号无权查看或调整组织结构。`
        : response.status === 409
          ? t`确认已过期、已使用或版本已变化，请重新读取后预览。`
          : response.status === 404
            ? t`组织、成员或岗位不可用。`
            : t`组织操作被拒绝。`;
    throw new OrgRefusal(
      response.status,
      failure.success ? errorText(failure.data.error, fallback) : fallback,
    );
  }
  if (response.status !== 200) throw new Error(t`未收到有效的组织响应。`);
  return readBoundedJsonResponse<unknown>(response, 4 * 1024 * 1024, deadline);
}

export async function getTree(signal?: AbortSignal): Promise<TreeResponse> {
  const data = tree.safeParse(await request("/tree", undefined, signal));
  if (!data.success) throw new Error(t`未能核实当前组织树。`);
  return data.data;
}

export async function getDesign(signal?: AbortSignal): Promise<DesignResponse> {
  const data = design.safeParse(await request("/design", undefined, signal));
  if (!data.success) throw new Error(t`未能核实组织设计视图。`);
  return data.data;
}

/** Step one of owner transfer (A03-3): records the asked side, nothing takes effect yet. */
export async function prepareTransfer(
  input: TeamPrepareInput,
  spaceId?: string,
): Promise<PrepareResponse> {
  const data = prepare.safeParse(
    await request(
      "/transfer/prepare",
      {
        teamId: input.teamId,
        nextLeaderId: input.nextLeaderId,
        expectedRevision: input.expectedRevision,
        expectedGrantRevision: input.expectedGrantRevision,
      },
      undefined,
      spaceId,
    ),
  );
  if (
    !data.success ||
    data.data.teamId !== input.teamId ||
    data.data.nextLeaderId !== input.nextLeaderId ||
    data.data.revision !== input.expectedRevision ||
    data.data.grantRevision !== input.expectedGrantRevision
  )
    throw new Error(t`换任预览尚未核实，请重新读取组织设计。`);
  return data.data;
}

/** Step two of owner transfer: binds operator, session and both versions; one confirmation only. */
export async function confirmTransfer(
  input: TeamConfirmInput,
  spaceId?: string,
): Promise<ConfirmResponse> {
  if (input.confirm !== true) throw new OrgRefusal(400, t`请先确认换任。`);
  const data = confirm.safeParse(
    await request(
      "/transfer/confirm",
      { confirmationId: input.confirmationId, confirm: true },
      undefined,
      spaceId,
    ),
  );
  if (!data.success) throw new Error(t`换任结果尚未核实，请重新读取组织设计。`);
  return data.data;
}

/**
 * The dual-version leader entry: the current tenure's visible messages. An old version is
 * refused with 403 after the transfer, which is how the old entry reads as denied (A03-3).
 */
export async function getTeamLeaderEntry(
  teamId: string,
  revision: number,
  grantRevision: number,
  signal?: AbortSignal,
  spaceId?: string,
): Promise<EntryResponse> {
  const path = `/teams/${encodeURIComponent(teamId)}/leader/${revision}/${grantRevision}`;
  const data = entry.safeParse(await request(path, undefined, signal, spaceId));
  if (
    !data.success ||
    data.data.teamId !== teamId ||
    data.data.revision !== revision ||
    data.data.grantRevision !== grantRevision
  )
    throw new Error(t`未能核实负责人入口。`);
  return data.data;
}

export type OrgStructureResponse = OrgStructure & {
  teams: WireTeam[];
  mode: "readonly" | "design";
  revision: number;
};
export type OwnerTransferResponse = OwnerTransferResult;

// The tree keys are display-only. Transfer candidates and both revisions must come from design.
export async function getStructure(
  signal?: AbortSignal,
  mode: "readonly" | "design" = "readonly",
): Promise<OrgStructureResponse> {
  const view = mode === "design" ? await getDesign(signal) : await getTree(signal);
  const rootNode = view.nodes.find((n) => n.kind === "enterprise" && n.parentId === null);
  if (!rootNode) throw new Error(t`未能核实企业组织。`);
  const byId = new Map(view.nodes.map((n) => [n.id, n]));
  const positions = view.nodes.filter((n) => n.kind === "position");
  const nodes: OrgNode[] = view.nodes
    .filter((n) => n.kind === "department")
    .map((n) => ({
      id: n.id,
      name: n.name,
      kind: "dept" as const,
      composition: n.composition ?? "mixed",
      parentId: n.parentId,
    }));
  const members: OrgMember[] = view.nodes.flatMap((n) =>
    n.kind === "bot" || n.kind === "human"
      ? [
          {
            id: n.id,
            name: n.name,
            kind: n.kind,
            deptId:
              n.departmentId ??
              (n.parentId && byId.get(n.parentId)?.kind === "department" ? n.parentId : null),
            businessTitle: n.businessTitle ?? null,
            role: positions
              .filter((p) => p.parentId === n.id)
              .map((p) => p.name)
              .join("、"),
          },
        ]
      : [],
  );
  const aiOrgs = view.nodes
    .filter((n) => n.kind === "aiOrg")
    .map((n) => ({
      id: n.id,
      name: n.name,
      members: members.filter((m) => byId.get(m.id)?.parentId === n.id),
    }));
  return {
    mode: view.mode,
    teams: view.mode === "design" ? view.teams : [],
    revision: view.revision,
    orgId: rootNode.id,
    orgName: rootNode.name,
    nodes,
    members: members.filter(
      (m) =>
        m.kind === "human" ||
        byId.get(m.id)?.parentId === rootNode.id ||
        byId.get(byId.get(m.id)?.parentId ?? "")?.kind === "department",
    ),
    aiOrgs,
    roles: positions.map((p) => {
      // Older trees used the personal-main alias for the built-in assistant.
      const template = catalog.roles.find(
        (item) =>
          item.name === p.name &&
          (p.id.endsWith(`${JSON.stringify(item.id)}]`) ||
            (item.id === "ROLE-001" && p.id.endsWith('"personal-main"]'))),
      );
      const job = publicLibrary.families["role-templates"].find((j) =>
        p.id.endsWith(`${JSON.stringify(j.id)}]`),
      );
      const holder = members.find((m) => m.id === p.parentId);
      return {
        id: p.id,
        title: p.name,
        duty:
          job?.responsibilities.join("；") ??
          template?.responsibilities.join("；") ??
          t`暂无职责说明`,
        requirement:
          job?.acceptanceCriteria.join("；") ?? template?.deliverables ?? t`暂无要求说明`,
        orgLabel:
          aiOrgs.find((o) => o.members.some((m) => m.id === holder?.id))?.name ?? rootNode.name,
        holder: holder ? { ...holder, roleLabel: p.name } : null,
      };
    }),
  };
}

type LegacyTransferInput = Omit<OwnerTransferInput, "expectedGrantRevision"> & {
  expectedGrantRevision?: number;
};

export function transferOwner(
  input: OwnerTransferInput,
  prepared: PrepareResponse,
  name?: string,
  spaceId?: string,
): Promise<OwnerTransferResponse>;
/** @deprecated Missing previews and grant revisions are refused without making a request. */
export function transferOwner(
  input: LegacyTransferInput,
  prepared?: PrepareResponse,
  name?: string,
): Promise<OwnerTransferResponse>;
export async function transferOwner(
  input: LegacyTransferInput,
  prepared?: PrepareResponse,
  name?: string,
  spaceId?: string,
): Promise<OwnerTransferResponse> {
  const parsed = prepare.safeParse(prepared);
  if (!parsed.success) throw new OrgRefusal(409, t`请先预览并确认换任。`);
  const preview = parsed.data;
  if (
    preview.teamId !== input.orgId ||
    preview.nextLeaderId !== input.newOwnerId ||
    preview.revision !== input.expectedRevision ||
    preview.grantRevision !== input.expectedGrantRevision ||
    Date.parse(preview.expiresAt) <= Date.now()
  )
    throw new OrgRefusal(409, t`预览已失效，请重新读取。`);
  const result = await confirmTransfer(
    { confirmationId: preview.confirmationId, confirm: true },
    spaceId,
  );
  if (
    result.teamId !== preview.teamId ||
    result.leaderId !== preview.nextLeaderId ||
    result.revision !== preview.revision + 1 ||
    result.grantRevision !== preview.grantRevision + 1
  )
    throw new Error(t`未能核实换任结果，请重新读取。`);
  return {
    orgId: result.teamId,
    newOwnerId: result.leaderId,
    newOwnerName: name ?? t`新负责人`,
    revision: result.revision,
    grantRevision: result.grantRevision,
    effectiveAt: result.effectiveAt,
    oldConfirmInvalidated: true,
    historyKept: true,
    memoryInherited: false,
    replayed: false,
  };
}

export async function addNode(input: NodeAddInput): Promise<NodeChange> {
  return checkedChange(await request("/node-add", input));
}

export async function adjustNode(input: NodeAdjustInput): Promise<NodeChange> {
  return checkedChange(await request("/node-adjust", input));
}

export async function deleteNode(input: NodeDeleteInput): Promise<NodeChange> {
  return checkedChange(await request("/node-delete", input));
}

function checkedChange(answer: unknown): NodeChange {
  const parsed = nodeChange.safeParse(answer);
  if (parsed.success) return parsed.data;
  throw new Error(t`操作结果尚未核实，请重新读取组织。`);
}
