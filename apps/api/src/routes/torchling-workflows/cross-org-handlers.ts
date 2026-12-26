import { createHash } from "node:crypto";
import type { ArtifactStore } from "@rakazo/adapter-kit";
import { createAdapterContext } from "@rakazo/adapter-kit";
import type { CrossArtifact, CrossGraph } from "@rakazo/contracts/stage-a";
import { crossPayload, crossWorkflowView } from "@rakazo/contracts/stage-a";
import type { ActorScope, PrismaClient, readCrossWorkflows } from "@rakazo/db";
import { crossArtifact } from "@rakazo/db";
import type { Context } from "hono";

type Source = Awaited<ReturnType<typeof readCrossWorkflows>>;
type Node = CrossGraph["nodes"][number];
export function assembleView({ access: a, flows, uid }: Source) {
  const directory = a.spaces.filter(
    (p) => p.ownedByMe || p.member || (a.admin && p.spaceKind === "space"),
  );
  const dir = (id: string) => directory.find((p) => p.spaceId === id);
  const label = (n: Node) =>
    dir(n.spaceId)?.assignees.find((x) => x.id === (n.assigneeBotId ?? n.assigneeUserId))?.name ??
    "空间成员";
  const canCreate = a.admin || a.spaces.some((p) => p.ownedByMe);
  const spaces = directory.map(
    ({ spaceId, spaceKind, partyKey, name, ownerId, ownerName, ownedByMe, assignees }) => ({
      spaceId,
      spaceKind,
      partyKey,
      name,
      ownerId,
      ownerName,
      ownedByMe,
      assignees,
    }),
  );
  return crossWorkflowView.parse({
    canCreate,
    isEnterpriseAdmin: a.admin,
    spaces,
    flows: flows.map(({ w, runs, consents, grants }) => {
      const manager = a.manage(w),
        g = w.canonical_graph_json;
      const node = (id: string) => g.nodes.find((n) => n.nodeId === id);
      const mine = (id: string) => {
        const sid = node(id)?.spaceId ?? "";
        return w.status === "pending_peer" ? a.owns(sid) : a.member(sid);
      };
      const edges = g.edges
        .filter((e) => manager || mine(e.fromNodeId) || mine(e.toNodeId))
        .map((e) => ({ ...e, grantActive: grants.includes(e.edgeId) }));
      const nodes = g.nodes.filter(
        (n) =>
          manager ||
          mine(n.nodeId) ||
          edges.some((e) => e.fromNodeId === n.nodeId || e.toNodeId === n.nodeId),
      );
      const point = (id: string) => w.layout_json[id] ?? { x: 0, y: 0 };
      const upstream = (id: string) => edges.some((e) => e.fromNodeId === id && mine(e.toNodeId));
      const title = (id: string) =>
        manager || mine(id)
          ? (node(id)?.title ?? "交接节点")
          : upstream(id)
            ? "上游交接节点"
            : "下游验收节点";
      const graph = manager
        ? {
            involvedSpaceIds: w.involved_space_ids,
            graph: {
              nodes: nodes.map((n) => ({
                ...n,
                ...point(n.nodeId),
                spaceName: dir(n.spaceId)?.name ?? "不可用空间",
                assigneeLabel: label(n),
              })),
              edges,
            },
          }
        : {
            viewScope: "participant_subgraph",
            readonlySubgraph: {
              nodes: nodes.map((n) => {
                const id = n.nodeId,
                  member = mine(id);
                return {
                  nodeId: id,
                  ...point(id),
                  isAuthorizedMemberNode: member,
                  title: title(id),
                  ...(member
                    ? {
                        spaceId: n.spaceId,
                        spaceLabel: dir(n.spaceId)?.name ?? "当前空间",
                        assigneeLabel: label(n),
                        duty: n.duty,
                      }
                    : {
                        spaceLabel: upstream(id) ? "上游发起空间（脱敏）" : "下游接收空间（脱敏）",
                        assigneeLabel: upstream(id) ? "授权发起方" : "授权验收方",
                        duty: upstream(id) ? "按连线白名单提交" : "接收约定交付",
                      }),
                };
              }),
              edges: edges.map(({ conditionLabel: _label, ...edge }) => edge),
            },
          };
      const pendingSpaces =
        w.status === "pending_peer"
          ? w.involved_space_ids
              .filter((id) => manager || a.owns(id))
              .filter((id) => !consents.some((c) => c.space_id === id && c.valid))
              .map((spaceId) => ({
                spaceId,
                spaceName: dir(spaceId)?.name ?? "不可用空间",
                ownerName: dir(spaceId)?.ownerName ?? "待指定",
              }))
          : [];
      const myPendingSpaces = pendingSpaces.map((p) => p.spaceId).filter(a.owns);
      const confirm =
        !!myPendingSpaces.length &&
        !!w.peer_expires_at &&
        w.peer_expires_at.getTime() > Date.now() &&
        consents.every((c) => c.valid);
      const live = w.status === "active" && grants.length === g.edges.length && grants.length > 0;
      const canStart =
        live &&
        nodes.some(
          (n) =>
            !g.edges.some((e) => e.toNodeId === n.nodeId) &&
            (a.admin ||
              (n.initiatorPolicy?.mode === "designated_principals"
                ? n.initiatorPolicy.principalIds.some(
                    (k) =>
                      k === uid ||
                      (a.owns(n.spaceId) &&
                        dir(n.spaceId)?.assignees.some(
                          (x) => x.kind === "bot" && x.isLeader && x.id === k,
                        )),
                  )
                : a.member(n.spaceId))),
        );
      const permissions = {
        canEdit: manager && w.status !== "archived",
        canEnable:
          manager && w.status !== "pending_peer" && w.status !== "archived" && !!edges.length,
        canConfirmPeer: confirm,
        canRejectPeer: confirm,
        canPause: manager && w.status === "active",
        canStart,
        canViewAudit: manager,
        canArchive: manager && w.status !== "archived",
      };
      const activeRuns = runs.map(({ r, deliveries, version }) => {
        const participant = (id: string) => manager || mine(id);
        const ds = deliveries.filter(
          (d) => d.delivered_payload_json && edges.some((e) => e.edgeId === d.edge_id),
        );
        const availableActions: object[] = [];
        if (live && r.state !== "paused_by_revoke") {
          for (const e of edges) {
            const from = node(e.fromNodeId),
              to = node(e.toNodeId);
            const d = deliveries.find(
              (x) =>
                x.edge_id === e.edgeId &&
                x.workflow_auth_version === r.effective_auth_version &&
                x.delivery_state !== "cancelled",
            );
            if (
              !d &&
              from &&
              r.active_node_ids.includes(e.fromNodeId) &&
              (a.admin ||
                (a.member(from.spaceId) &&
                  (!from.assigneeUserId || from.assigneeUserId === uid || a.owns(from.spaceId))))
            )
              availableActions.push({
                kind: "advance",
                edgeId: e.edgeId,
                fromNodeId: e.fromNodeId,
                toNodeId: e.toNodeId,
                toNodeTitle: title(e.toNodeId),
                requiresReview: e.requireReview,
              });
            if (d?.delivery_state === "pending_review" && to && (a.admin || a.owns(to.spaceId)))
              availableActions.push({ kind: "approve", edgeId: e.edgeId, deliveryId: d.id });
          }
          for (const n of nodes)
            if (
              r.active_node_ids.includes(n.nodeId) &&
              !g.edges.some((e) => e.fromNodeId === n.nodeId) &&
              (a.admin ||
                (mine(n.nodeId) &&
                  (!n.assigneeUserId || n.assigneeUserId === uid || a.owns(n.spaceId))))
            )
              availableActions.push({ kind: "complete_node", nodeId: n.nodeId });
        } else if (manager && r.state === "paused_by_revoke") {
          if (live && r.artifact_status !== "revoked")
            availableActions.push({ kind: "resume_run" });
          availableActions.push({ kind: "cancel_run" });
        }
        return {
          id: r.id,
          title: r.title,
          state: r.state,
          pauseReason: r.pause_reason,
          workflowAuthVersion: r.effective_auth_version,
          activeNodeIds: r.active_node_ids.filter(participant),
          completedNodeIds: r.completed_node_ids.filter(participant),
          startedByName: manager ? (r.started_by ?? "授权发起人") : "授权发起人",
          startedAt: r.created_at.toISOString(),
          revision: r.revision,
          artifactVersion:
            r.artifact_status === "attached"
              ? (version ?? ds.find((d) => d.artifact_version)?.artifact_version ?? null)
              : null,
          canRevokeArtifact:
            r.artifact_status === "attached" && (r.starter_user_id === uid || a.admin),
          deliveries: ds.map((d) => ({
            deliveryId: d.id,
            artifactVersion: d.artifact_version,
            canDownload:
              live &&
              r.artifact_status === "attached" &&
              r.state !== "paused_by_revoke" &&
              d.delivery_state === "delivered" &&
              (a.admin || a.member(d.target_space_id) || a.owns(d.target_space_id)),
            edgeId: d.edge_id,
            fromNodeId: d.from_node_id,
            toNodeId: d.to_node_id,
            ...(participant(d.to_node_id) ? { targetSpaceId: d.target_space_id } : {}),
            deliveryState: d.delivery_state,
            approvalState: d.approval_state,
            deliveredPayload: crossPayload.parse(d.delivered_payload_json),
          })),
          availableActions,
        };
      });
      return {
        id: w.id,
        name: w.name,
        description: w.description,
        status: w.status,
        authVersion: w.auth_version,
        layoutRevision: w.layout_revision,
        graphDigest: w.graph_digest,
        consents: manager
          ? consents.map((c) => ({
              spaceId: c.space_id,
              decision: c.decision,
              signerName: c.signer_name ?? "原负责人",
              signerAuthority: c.signer_authority,
              signedAt: c.signed_at.toISOString(),
            }))
          : [],
        pendingSpaces,
        myPendingSpaces,
        activeGrantCount: edges.filter((e) => e.grantActive).length,
        permissions,
        ...graph,
        activeRuns,
        updatedAt: w.updated_at.toISOString(),
      };
    }),
  });
}

export async function download(
  c: Context,
  db: PrismaClient,
  actor: ActorScope,
  q: CrossArtifact,
  artifacts: ArtifactStore,
  verify = crossArtifact,
) {
  const open = await verify(db, actor, q);
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(
      await artifacts.get(
        open.storageKey,
        createAdapterContext(
          { spaceId: open.spaceId, userId: open.owner },
          open.botId ?? "",
          `workflow:${q.runId}`,
        ),
      ),
    );
  } catch {
    return c.body(null, 403);
  }
  const hash = createHash("sha256").update(bytes).digest("hex");
  const confirm = await verify(db, actor, q, hash);
  if (
    hash !== open.hash ||
    hash !== confirm.hash ||
    open.id !== confirm.id ||
    open.version !== confirm.version ||
    open.storageKey !== confirm.storageKey
  )
    return c.body(null, 403);
  c.header("Content-Type", "application/octet-stream");
  c.header("X-Content-Type-Options", "nosniff");
  c.header(
    "Content-Disposition",
    `attachment; filename*=UTF-8''${encodeURIComponent(confirm.name).replaceAll("'", "%27")}`,
  );
  return c.body(new Uint8Array(bytes));
}
