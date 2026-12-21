import type { AgentProbe, HarnessTarget, Scope } from "@rakazo/contracts/stage-a";
import { incompatibleRuntime, RuntimeFactsSchema, runtimePolicy } from "@rakazo/contracts/stage-a";
import type { Pool, PoolClient } from "@rakazo/db";
import {
  liveSession,
  RuntimeFailure,
  readProfile,
  requireBindingRole,
  requireHome,
  runtimeDigest,
  runtimeScope,
  tenantKeys,
} from "@rakazo/db/stage-a/runtime";
import { transact } from "../stage-a-composition/status.js";

export async function ownedSpaces(db: PoolClient, s: Scope) {
  await requireHome(db, s);
  const { rows } = await db.query<{ id: string; name: string }>(
    `SELECT space_id AS id,name FROM torchling_governance.ai_organizations WHERE org=$1 AND owner_id=$2 AND service_scope = 'internal' ORDER BY space_id`,
    [s.orgId, s.userId],
  );
  return [{ id: s.spaceId, name: "我的私人 Bot" }, ...rows];
}
// Direct restricted projection. Never widen application grants to see the binding ledger.
export async function ownedBots(db: PoolClient, s: Scope, botId?: string) {
  const { rows } = await db.query<{
    botId: string;
    name: string;
    job: string;
    color: string;
    avatar: string;
  }>(
    `SELECT b.id AS "botId",b.name,coalesce(b.description,'') job,b.color,b."avatarSet"::text avatar
 FROM public.bots b WHERE b."spaceId"=$2 AND b."userId"=$3 AND ($4::text IS NULL OR b.id=$4)
 AND b."archivedAt" IS NULL AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
 AND (EXISTS (SELECT FROM torchling_governance.personal_workspaces h WHERE h.org=$1 AND h.space=$2 AND h.uid=$3)
 OR EXISTS (SELECT FROM torchling_governance.ai_organizations a WHERE a.org=$1 AND a.space_id=$2 AND a.owner_id=$3 AND a.service_scope = 'internal'))
 AND NOT EXISTS(SELECT FROM torchling_governance.representative_posts WHERE bot=b.id)
 AND NOT EXISTS(SELECT FROM torchling_governance.public_bot_resource_spaces WHERE bot=b.id)
 AND NOT EXISTS(SELECT FROM torchling_governance.principals WHERE bot_id=b.id AND platform='rakazo' AND (kind='public_ai' OR status<>'active'))
 ORDER BY b.name,b.id`,
    [...tenantKeys(s), botId ?? null],
  );
  return rows;
}
export async function botScope(db: PoolClient, s: Scope, botId: string) {
  for (const space of await ownedSpaces(db, s)) {
    const scope = { ...s, spaceId: space.id, botId };
    await runtimeScope(db, scope);
    if ((await ownedBots(db, scope, botId)).length === 1) return scope;
  }
  throw new RuntimeFailure("FORBIDDEN");
}
const labels = {
  codex: ["Codex", "OpenAI Codex 本机执行"],
  claude_code: ["Claude Code", "Claude Code ACP"],
  gemini_cli: ["Gemini CLI", "Gemini CLI ACP"],
  cursor: ["Cursor", "Cursor CLI ACP"],
  dsh: ["DeepSeek Harness", "DeepSeek Harness ACP"],
} as const;
export function agentView(
  a: AgentProbe,
  device: {
    platform: string;
    online: boolean;
    enabled: boolean;
    isolationVerified: boolean;
    capabilitiesFresh: boolean;
  },
) {
  const m1 =
    a.protocolVersion === "app-server/stdio" ||
    (!!a.admission && ["acp-v1", "acp-v2"].includes(a.protocolVersion ?? ""));
  const modes = a.supportedPermissionModes.filter(
    (p) => m1 && p === "read_only" && device.isolationVerified,
  );
  const { admission: _pins, ...safe } = a;
  const [displayName, providerLabel] = labels[a.agentId];
  return {
    ...safe,
    displayName,
    providerLabel,
    milestone: m1 ? "m1_ready" : "m2_pending",
    status: !m1 && a.status !== "not_installed" ? "experimental_blocked" : a.status,
    reason: m1 ? a.reason : a.status === "not_installed" ? a.reason : "M2 适配中，暂不可派发",
    dataScopeNote: m1
      ? "仅发送本次授权工作区文件，不含企业规范全文与个人凭据"
      : "M2 适配完成后开放",
    supportedPermissionModes: modes,
    defaultPermissionMode: modes[0] ?? null,
    dispatchable:
      m1 &&
      device.online &&
      device.enabled &&
      device.capabilitiesFresh &&
      device.platform === "win32" &&
      a.status === "available" &&
      a.models.length > 0 &&
      modes.length > 0,
  };
}
export async function runtimeNodes(
  db: PoolClient,
  s: Scope,
  online: (id: string, session: string) => boolean,
  policy = runtimePolicy(),
) {
  const { rows } = await db.query<{
    deviceId: string;
    name: string;
    platform: string;
    sessionId: string;
    nodeKind: "local" | "remote";
    osVersion: string;
    runtimeVersion: string;
    enabled: boolean;
    isolationVerified: boolean;
    fresh: boolean;
    lastHeartbeatAt: Date | null;
    lastCapabilitiesAt: Date | null;
    snapshot: unknown;
    digest: string;
    active: boolean;
  }>(
    `SELECT d.id AS "deviceId",d.name,d.platform,d."sessionId",coalesce(n.node_kind,'local') AS "nodeKind",
 nullif(n.os_version,'') AS "osVersion",nullif(n.runtime_version,'') AS "runtimeVersion",coalesce(n.enabled,false) enabled,coalesce(n.isolation_verified,false) AS "isolationVerified",
 n.last_heartbeat_at AS "lastHeartbeatAt",n.last_capabilities_at AS "lastCapabilitiesAt",n.capabilities_snapshot snapshot,n.capabilities_digest digest,
 n.last_capabilities_at BETWEEN clock_timestamp()-interval '10 minutes' AND clock_timestamp() fresh,
 EXISTS(SELECT 1 FROM public.session se WHERE se.id=d."sessionId" AND se."userId"=$3 AND se."expiresAt">timezone('UTC',clock_timestamp())) active
 FROM public.user_devices d LEFT JOIN torchling_governance.a_runtime_nodes n ON n.org=$1 AND n.space_id=$2 AND n.user_id=$3 AND n.device_id=d.id AND d.platform=n.os_platform
 WHERE d."userId"=$3 AND d.kind='computer' AND d."revokedAt" IS NULL ORDER BY d.name,d.id`,
    tenantKeys(s),
  );
  return rows.map(({ snapshot, digest, fresh, sessionId, active, ...d }) => {
    const facts = RuntimeFactsSchema.safeParse(snapshot);
    const valid =
      facts.success &&
      runtimeDigest(facts.data) === digest &&
      facts.data.os.platform === d.platform &&
      facts.data.isolationVerified === d.isolationVerified;
    const incompatible = d.runtimeVersion ? incompatibleRuntime(1, d.runtimeVersion, policy) : null;
    const node = {
      ...d,
      incompatible,
      minClientVersion: policy.minClientVersion,
      online: !incompatible && active && online(d.deviceId, sessionId),
      capabilitiesFresh: valid && fresh === true,
      boundBotCount: 0,
    };
    return { ...node, agents: valid ? facts.data.agents.map((a) => agentView(a, node)) : [] };
  });
}
type NodeView = Awaited<ReturnType<typeof runtimeNodes>>[number];
const messages = {
  node_revoked: "目标电脑已撤销，请换绑或解绑",
  node_disabled: "目标电脑已停用，已暂停新任务派发",
  node_offline: "目标电脑离线，已暂停新任务派发",
  legacy_binding: "旧版绑定不可用于自有 Runtime，请确认解绑后重绑",
  profile_required: "原绑定缺少智能体与参数配置，请重新确认配置或解绑",
  agent_unavailable: "电脑能力已过期或配置不再可用，请重新探测或换配",
  ready: null,
};
export function bindingHealth(
  node: NodeView | undefined,
  legacy: boolean,
  target: HarnessTarget | null,
) {
  if (!node) return "node_revoked";
  if (!node.enabled) return "node_disabled";
  if (!node.online) return "node_offline";
  if (legacy) return "legacy_binding";
  if (!target) return "profile_required";
  const agent = node.agents.find((x) => x.agentId === target.agentId);
  return agent?.dispatchable &&
    agent.supportedPermissionModes.includes(target.permissionMode) &&
    agent.models.some(
      (m) =>
        m.modelId === target.modelId &&
        m.supportedReasoningEfforts.includes(target.reasoningEffort),
    )
    ? "ready"
    : "agent_unavailable";
}
export async function readBots(
  db: PoolClient,
  s: Scope,
  title: string,
  personal: boolean,
  nodes: NodeView[],
  onlyBot?: string,
) {
  await requireBindingRole(db);
  const bots = [];
  for (const b of await ownedBots(db, s, onlyBot)) {
    const {
      rows: [row],
    } = await db.query(
      `SELECT e.version,b.id,b.device_id,d.name,
 num_nonnulls(b.harness_host_id,b.harness_bot_id,b.instance_key,b.orca_bot_key)>0 legacy
 FROM torchling_governance.device_binding_events e LEFT JOIN torchling_governance.bot_device_binding b
 ON e.new_id=b.id AND b.ends_at IS NULL AND b.binding_version=e.version AND b.device_id=e.device_id
 LEFT JOIN public.user_devices d ON d.id=b.device_id AND d."userId"=$3
 WHERE e.org=$1 AND e.space_id=$2 AND e.user_id=$3 AND e.bot_id=$4 AND e.action<>'prepare-replace' ORDER BY e.version DESC LIMIT 1`,
      [...tenantKeys(s), b.botId],
    );
    const revision = Number(row?.version ?? 0);
    const node = nodes.find((x) => x.deviceId === row?.device_id);
    const target =
      row?.id && !row.legacy
        ? await readProfile(db, s, b.botId, row.id, row.version, row.device_id)
        : null;
    const health = bindingHealth(node, row?.legacy, target);
    bots.push({
      ...b,
      spaceId: s.spaceId,
      spaceKind: personal ? "private" : "ai-organization",
      groupTitle: title,
      revision,
      binding: row?.id
        ? {
            bindingId: row.id,
            deviceId: row.device_id,
            deviceName: row.name ?? "已撤销电脑",
            nodeKind: node?.nodeKind ?? null,
            agentId: target?.agentId ?? null,
            agentName: target ? labels[target.agentId][0] : null,
            modelId: target?.modelId ?? null,
            reasoningEffort: target?.reasoningEffort ?? null,
            permissionMode: target?.permissionMode ?? null,
            revision,
            health,
            healthMessage: messages[health],
          }
        : null,
    });
  }
  return bots;
}
export async function catalog(
  pool: Pool,
  s: Scope,
  session: string,
  nativeDb: Pool | undefined,
  online: (id: string, session: string) => boolean,
  runtimeAvailable: boolean,
  policy = runtimePolicy(),
  admitted: (deviceId: string) => boolean = () => false,
) {
  const { spaces, nodes } = await transact(pool, s, async (db) => {
    if (!(await liveSession(db, s.userId, session))) throw new RuntimeFailure("UNAUTHORIZED");
    return { spaces: await ownedSpaces(db, s), nodes: await runtimeNodes(db, s, online, policy) };
  });
  for (const n of nodes)
    if (!admitted(n.deviceId))
      for (const agent of n.agents) {
        agent.dispatchable = false;
        if (agent.status === "available") agent.reason = "仅可发现，未启用或未准入只读执行";
      }
  const partialErrors = nodes
    .filter((n) => !n.online)
    .map((n) => ({
      scope: "node_probe",
      targetId: n.deviceId,
      code: "NODE_OFFLINE",
      message: `${n.name} 当前离线，展示上次发现结果`,
    }));
  const bots = [];
  if (nativeDb)
    for (const space of spaces) {
      const scope = { ...s, spaceId: space.id };
      try {
        bots.push(
          ...(await transact(nativeDb, scope, (db) =>
            readBots(db, scope, space.name, space.id === s.spaceId, nodes),
          )),
        );
      } catch (error) {
        if (space.id === s.spaceId) throw error;
        partialErrors.push({
          scope: "organization",
          targetId: space.id,
          code: "FORBIDDEN",
          message: `${space.name} 暂时无法读取，请刷新目录重试`,
        });
      }
    }
  for (const node of nodes)
    node.boundBotCount = bots.filter((b) => b.binding?.deviceId === node.deviceId).length;
  const retiredBots = await transact(pool, s, async (db) => {
    const { rows } = await db.query<{ id: string; space: string; catalog: string }>(
      `SELECT c.bot id,c.space,k.catalog
 FROM torchling_governance.public_chat_state c JOIN torchling_governance.public_bot_catalog k ON k.bot=c.bot AND k.org=c.org AND k.space=c.space
 JOIN public.spaces sp ON sp.id=k.catalog AND sp."organizationId"=c.org AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL
 JOIN public.space_members sm ON sm."userId"=$2 AND sm."spaceId"=k.catalog AND sm."organizationId"=c.org
 LEFT JOIN torchling_governance.representative_posts p ON p.bot=c.bot
 LEFT JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=c.org AND w.state='approved' AND w.result_id=c.bot
 WHERE c.org=$1 AND c.reason='retired' AND (p.recipients IS NULL OR $2=ANY(p.recipients) OR w.applicant=$2)
 AND EXISTS(SELECT FROM torchling_governance.bot_dm dm WHERE dm.org=c.org AND dm.bot=c.bot AND dm.member_id=$2)`,
      [s.orgId, s.userId],
    );
    const archive = [];
    for (const x of rows) {
      await runtimeScope(db, { ...s, spaceId: x.space });
      const {
        rows: [bot],
      } = await db.query(
        `SELECT b.name FROM public.bots b JOIN public.spaces sp ON sp.id=b."spaceId"
 WHERE b.id=$1 AND b."spaceId"=$2 AND b."archivedAt" IS NULL AND sp."organizationId"=$3 AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL`,
        [x.id, x.space, s.orgId],
      );
      if (bot)
        archive.push({
          botId: x.id,
          name: bot.name,
          spaceId: x.catalog,
          groupTitle: "公共岗位",
          status: "已卸任",
          lastBoundDeviceName: null,
        });
    }
    return archive;
  });
  const onlineCount = nodes.filter((n) => n.online).length;
  const canMutate = runtimeAvailable && !!nativeDb;
  return {
    uid: s.userId,
    homeSpaceId: s.spaceId,
    runtimeAvailable,
    canMutate,
    readOnlyReason: canMutate ? null : "本机运行服务暂不可用，仅可查看已登记电脑",
    limits: {
      pairedLimit: 10,
      pairedCount: nodes.length,
      onlineLimit: 8,
      onlineCount,
      onlineLimitReached: onlineCount >= 8,
    },
    partialErrors,
    nodes,
    bots,
    retiredBots,
  };
}
