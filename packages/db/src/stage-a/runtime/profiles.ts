import { createHash, randomBytes, randomUUID } from "node:crypto";
import type {
  HarnessTarget,
  LocalRuntimeProtocol,
  RuntimeFacts,
  Scope,
} from "@rakazo/contracts/stage-a";
import {
  DigestSchema,
  FullAccessAdmissionSchema,
  HarnessTargetSchema,
  IsolationEvidenceSchema,
  isWriteMode,
  PairExchangeSchema,
  RuntimeFactsSchema,
  supportsProtocol,
  validInstallation,
} from "@rakazo/contracts/stage-a";
import type { Pool, PoolClient } from "pg";

const failures = {
  UNAUTHORIZED: [401, "请先登录炬灵"],
  FORBIDDEN: [403, "当前账号无权管理此电脑或 Bot 的 Harness 绑定"],
  NODE_OFFLINE: [409, "目标电脑当前离线，请恢复连接后再绑定"],
  NODE_DISABLED: [409, "目标电脑已停用，请先开启启用开关"],
  CAPABILITIES_STALE: [409, "该电脑能力信息已过期，请先点击「重新探测」"],
  AGENT_NOT_DISPATCHABLE: [409, "该智能体或所选模型/推理强度/权限在目标电脑暂不可用"],
  BINDING_IN_USE: [409, "该 Bot 仍有未结束的本机任务，请先停止或核对后再变更绑定"],
  VERSION_CONFLICT: [409, "绑定状态已更新，请刷新后重新确认"],
  REQUEST_CONFLICT: [409, "请求参数与原预览不一致，请重新预览"],
  CONFIRMATION_INVALID: [409, "预览确认已过期或失效，请重新预览"],
  PAIR_TOKEN_LIMIT: [429, "当前有效配对码已达 3 个上限，请等待旧码过期后再生成"],
  PROBE_TIMEOUT: [504, "远程探测超时，请检查目标电脑运行状态后重试"],
  INVALID_PAIR_INPUT: [400, "配对参数格式无效"],
  SESSION_EXPIRED: [401, "签发该配对码的登录会话已退出或失效，请重新登录并生成新配对码"],
  PAIR_CODE_UNAVAILABLE: [404, "配对码无效、已使用或已过期，请返回页面重新生成"],
  DEVICE_LIMIT_REACHED: [409, "已配对电脑数量已达 10 台上限，请先撤销不再使用的电脑"],
  PAIR_RATE_LIMITED: [429, "配对尝试过于频繁，请稍后再试"],
  DIRECTORY_FORBIDDEN: [403, "请确认本次工作单的目录授权"],
  RUNTIME_UNAVAILABLE: [503, "本机运行服务暂不可用"],
} as const;
export class RuntimeFailure extends Error {
  readonly code: keyof typeof failures;
  readonly status: (typeof failures)[keyof typeof failures][0];
  readonly retryAfterSeconds?: number;
  constructor(code: keyof typeof failures, retryAfterSeconds?: number) {
    const [status, message] = failures[code];
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
  body() {
    return { code: this.code, message: this.message, retryAfterSeconds: this.retryAfterSeconds };
  }
}
type Tenant = Pick<Scope, "orgId" | "spaceId" | "userId">;
export const tenantKeys = (s: Tenant) => [s.orgId, s.spaceId, s.userId];
export function runtimeDigest(input: unknown) {
  return createHash("sha256")
    .update(
      JSON.stringify(input, (_, v) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest("hex");
}
export const profileDigest = (target: HarnessTarget) =>
  runtimeDigest(HarnessTargetSchema.parse(target));
const hash = (s: string) => createHash("sha256").update(s).digest();
export function newPairCode() {
  const chars = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let id = BigInt("0x" + randomBytes(16).toString("hex")),
    out = "";
  for (let j = 0; j < 26; j++) {
    out = chars.charAt(Number(id % 32n)) + out;
    id >>= 5n;
  }
  return ["TLP", out.slice(0, 7), out.slice(7, 14), out.slice(14, 20), out.slice(20)].join("-");
}
export async function requireBindingRole(db: PoolClient) {
  const role = await db.query(
    "SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolname='tl_runtime_binding' AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole",
  );
  if (role.rowCount !== 1) throw new RuntimeFailure("FORBIDDEN");
}
export async function bindingTransaction<T>(pool: Pool, fn: (db: PoolClient) => Promise<T>) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await requireBindingRole(db);
    const result = await fn(db);
    await db.query("COMMIT");
    return result;
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
  }
}
export async function runtimeScope(db: PoolClient, s: Tenant) {
  await db.query(
    "SELECT set_config('app.org_id',$1,true),set_config('app.space_id',$2,true),set_config('app.user_id',$3,true),set_config('app.rls_bypass','off',true)",
    tenantKeys(s),
  );
}
const ownerLock = (db: PoolClient, uid: string) =>
  db.query("SELECT pg_advisory_xact_lock(hashtextextended('user-devices:' || $1,0))", [uid]);
export async function liveSession(db: PoolClient, user: string, session: string) {
  return (
    (
      await db.query(
        `SELECT 1 FROM public.session WHERE id=$1 AND "userId"=$2 AND "expiresAt">timezone('UTC',clock_timestamp())`,
        [session, user],
      )
    ).rowCount === 1
  );
}
export async function requireHome(db: PoolClient, s: Tenant) {
  if (
    (
      await db.query(
        "SELECT 1 FROM torchling_governance.personal_workspaces WHERE org=$1 AND space=$2 AND uid=$3",
        tenantKeys(s),
      )
    ).rowCount !== 1
  )
    throw new RuntimeFailure("FORBIDDEN");
}
export async function issuePair(
  db: PoolClient,
  s: Tenant,
  session: string,
  kind: "local" | "remote",
  label: string,
) {
  await ownerLock(db, s.userId);
  if (!(await liveSession(db, s.userId, session))) throw new RuntimeFailure("UNAUTHORIZED");
  await requireHome(db, s);
  const keys = tenantKeys(s);
  const {
    rows: [row],
  } = await db.query(
    `SELECT count(*)::int n,ceil(extract(epoch FROM min(expires_at)-clock_timestamp()))::int wait
 FROM torchling_governance.a_runtime_pair_tokens WHERE org=$1 AND space_id=$2 AND user_id=$3 AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp()`,
    keys,
  );
  if (row.n >= 3) throw new RuntimeFailure("PAIR_TOKEN_LIMIT", Math.max(1, row.wait));
  const code = newPairCode();
  const result = await db.query(
    `INSERT INTO torchling_governance.a_runtime_pair_tokens
 (org,space_id,user_id,token_hash,session_id,session_digest,node_kind,node_label,expires_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,statement_timestamp()+interval '5 minutes') RETURNING expires_at`,
    [...keys, hash(code).toString("hex"), session, hash(session), kind, label],
  );
  return { code, expiresAt: result.rows[0].expires_at as Date };
}
// PG15 also checks the SELECT policy against the new tuple when UPDATE directly
// reads a target column. Keep the explicit precondition in an independent read.
// The mutually exclusive UPDATE USING predicates restrict the write to that same key.
export async function invalidatePairs(pool: Pool, user: string, session: string) {
  return bindingTransaction(pool, async (db) => {
    await ownerLock(db, user);
    await db.query(
      "SELECT set_config('app.rls_bypass','off',true),set_config('app.pair_token_hash','',true),set_config('app.revoking_session_id',$1,true)",
      [session],
    );
    return (
      await db.query(
        `UPDATE torchling_governance.a_runtime_pair_tokens SET revoked_at=clock_timestamp()
    WHERE current_setting('app.revoking_session_id',true)=$1 AND EXISTS (
      SELECT FROM torchling_governance.a_runtime_pair_tokens WHERE session_id=$1 AND user_id=$2 AND consumed_at IS NULL AND revoked_at IS NULL)`,
        [session, user],
      )
    ).rowCount;
  });
}
export async function exchangePair(pool: Pool, raw: unknown, limit: number) {
  const parsed = PairExchangeSchema.safeParse(raw);
  if (!parsed.success) throw new RuntimeFailure("INVALID_PAIR_INPUT");
  const { code, name, platform, osVersion = "", runtimeVersion = "" } = parsed.data;
  const digest = hash(code).toString("hex");
  return bindingTransaction(pool, async (db) => {
    await db.query(
      "SELECT set_config('app.rls_bypass','off',true),set_config('app.pair_token_hash',$1,true),set_config('app.revoking_session_id','',true)",
      [digest],
    );
    const lookup = async (lock: boolean) => {
      const {
        rows: [row],
      } = await db.query<{
        org: string;
        space_id: string;
        user_id: string;
        session_id: string;
        session_digest: Buffer;
        node_kind: string;
        node_label: string;
      }>(
        `SELECT org,space_id,user_id,session_id,session_digest,node_kind,node_label,expires_at FROM torchling_governance.a_runtime_pair_tokens WHERE token_hash=$1` +
          (lock ? " FOR UPDATE" : ""),
        [digest],
      );
      if (!row) throw new RuntimeFailure("PAIR_CODE_UNAVAILABLE");
      return row;
    };
    const first = await lookup(false);
    const { org: orgId, user_id: userId, space_id: spaceId } = first;
    const scope = { orgId, userId, spaceId };
    await runtimeScope(db, scope);
    await ownerLock(db, userId);
    const tok = await lookup(true);
    if (
      tok.org !== orgId ||
      tok.user_id !== userId ||
      tok.space_id !== spaceId ||
      !hash(tok.session_id).equals(tok.session_digest) ||
      !(await liveSession(db, userId, tok.session_id))
    )
      throw new RuntimeFailure("SESSION_EXPIRED");
    await requireHome(db, scope);
    const {
      rows: [count],
    } = await db.query(
      `SELECT count(*)::int n FROM public.user_devices WHERE "userId"=$1 AND kind='computer' AND "revokedAt" IS NULL`,
      [userId],
    );
    if (count.n >= limit) throw new RuntimeFailure("DEVICE_LIMIT_REACHED");
    const token = randomBytes(32).toString("hex"),
      deviceId = randomUUID();
    await db.query(
      `INSERT INTO public.user_devices(id,"userId",name,platform,kind,"tokenHash","sessionId")
 VALUES ($1,$2,$3,$4,'computer',$5,$6)`,
      [
        deviceId,
        userId,
        tok.node_label || name,
        platform,
        hash(token).toString("hex"),
        tok.session_id,
      ],
    );
    await db.query(
      `INSERT INTO torchling_governance.a_runtime_nodes(org,space_id,user_id,device_id,node_kind,enabled,os_platform,os_version,runtime_version,hostname)
 VALUES ($1,$2,$3,$4,$5,true,$6,$7,$8,$9)`,
      [...tenantKeys(scope), deviceId, tok.node_kind, platform, osVersion, runtimeVersion, name],
    );
    const changed = await db.query(
      `UPDATE torchling_governance.a_runtime_pair_tokens SET consumed_at=clock_timestamp(),issued_device_id=$2
 WHERE current_setting('app.pair_token_hash',true)=$1 AND EXISTS (
 SELECT FROM torchling_governance.a_runtime_pair_tokens WHERE token_hash=$1 AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp())`,
      [digest, deviceId],
    );
    if (changed.rowCount !== 1) throw new RuntimeFailure("PAIR_CODE_UNAVAILABLE");
    return { deviceId, userId, spaceId, token };
  });
}
export async function disableNode(db: PoolClient, s: Tenant, device: string) {
  await runtimeScope(db, s);
  await db.query(
    `UPDATE torchling_governance.a_runtime_nodes SET enabled=false,updated_at=clock_timestamp()
 WHERE org=$1 AND space_id=$2 AND user_id=$3 AND device_id=$4 AND enabled`,
    [...tenantKeys(s), device],
  );
}
export async function revokeRuntimeDevice(db: PoolClient, s: Tenant, device: string) {
  const result = await db.query(
    `UPDATE public.user_devices SET "revokedAt"=timezone('UTC',clock_timestamp()),"revokedBy"='owner'
 WHERE "userId"=$1 AND id=$2 AND kind='computer' AND "revokedAt" IS NULL`,
    [s.userId, device],
  );
  if (result.rowCount !== 1) throw new RuntimeFailure("FORBIDDEN");
  await disableNode(db, s, device);
}
export type Observation = Extract<
  LocalRuntimeProtocol,
  { kind: "inventory" | "inventory_ack" | "heartbeat" }
>;
export function inventoryFacts(frame: Extract<Observation, { kind: "inventory" }>) {
  const { os, runtimeVersion, isolationVerified, agents } = frame;
  const facts = RuntimeFactsSchema.parse({ os, runtimeVersion, isolationVerified, agents });
  if (runtimeDigest(facts) !== frame.capabilitiesDigest) throw Error("invalid inventory");
  return facts;
}
export async function recordObservation(db: PoolClient, scope: Tenant, f: Observation) {
  const args = [...tenantKeys(scope), f.deviceId];
  const base = " WHERE org=$1 AND space_id=$2 AND user_id=$3 AND device_id=$4";
  if (f.kind === "heartbeat") {
    return (
      (
        await db.query(
          "UPDATE torchling_governance.a_runtime_nodes SET last_heartbeat_at=clock_timestamp(),updated_at=clock_timestamp()" +
            base,
          args,
        )
      ).rowCount === 1
    );
  }
  const fields =
    "UPDATE torchling_governance.a_runtime_nodes SET last_capabilities_at=clock_timestamp(),updated_at=clock_timestamp()";
  if (f.kind === "inventory_ack")
    return (
      (
        await db.query(fields + base + " AND capabilities_digest=$5", [
          ...args,
          f.capabilitiesDigest,
        ])
      ).rowCount === 1
    );
  const facts = inventoryFacts(f);
  const result = await db.query(
    fields +
      `,capabilities_digest=$5,capabilities_snapshot=$6,os_version=$7,runtime_version=$8,hostname=$9,isolation_verified=$10` +
      base +
      " AND os_platform=$11" +
      (facts.agents.some((a) => a.fullAccessAdmission)
        ? " AND node_kind='local' AND octet_length(($6::jsonb)::text)<=262144"
        : ""),
    [
      ...args,
      f.capabilitiesDigest,
      JSON.stringify(facts),
      f.os.release + " (" + f.os.arch + ")",
      f.runtimeVersion,
      f.hostname,
      f.isolationVerified,
      f.os.platform,
    ],
  );
  return result.rowCount === 1;
}
export function supportsTarget(facts: RuntimeFacts, target: HarnessTarget) {
  const agent = facts.agents.find((a) => a.agentId === target.agentId);
  return (
    facts.os.platform === "win32" &&
    !!agent &&
    (target.permissionMode === "read_only"
      ? !!agent.admission && !agent.fullAccessAdmission && facts.isolationVerified
      : isWriteMode(target.permissionMode)
        ? !!agent.admission &&
          !agent.fullAccessAdmission &&
          facts.isolationVerified &&
          !!agent.isolation &&
          IsolationEvidenceSchema.safeParse(agent.isolation).success &&
          agent.isolation.deviceId === target.deviceId &&
          agent.isolation.agentId === target.agentId &&
          agent.isolation.runtimeVersion === facts.runtimeVersion &&
          agent.isolation.binaryVersion === agent.binaryVersion &&
          agent.isolation.mode === target.permissionMode &&
          agent.isolation.protocolVersion === agent.protocolVersion &&
          agent.isolation.sourceRootRef === agent.admission.rootRef &&
          Date.parse(agent.isolation.expiresAt) > Date.now()
        : target.permissionMode === "full_access" &&
          !facts.isolationVerified &&
          !agent.admission &&
          !!agent.fullAccessAdmission &&
          FullAccessAdmissionSchema.safeParse(agent.fullAccessAdmission).success &&
          validInstallation(agent.agentId, agent.protocolVersion, agent.fullAccessAdmission)) &&
    supportsProtocol(agent.agentId, agent.protocolVersion) &&
    agent.supportedPermissionModes.length === 1 &&
    agent.status === "available" &&
    facts.os.arch === "x64" &&
    agent.supportedPermissionModes.includes(target.permissionMode) &&
    agent.models.some(
      (m) =>
        m.modelId === target.modelId &&
        m.supportedReasoningEfforts.includes(target.reasoningEffort),
    )
  );
}
export async function lockRuntimeTarget(
  db: PoolClient,
  s: Tenant,
  target: HarnessTarget,
  peer: { sessionId: string } | undefined,
  expectedProof?: string,
) {
  const id = target.deviceId;
  await runtimeScope(db, s);
  await requireHome(db, s);
  const {
    rows: [d],
  } = await db.query(
    `SELECT id,name,"sessionId",platform,'user_devices/'||id||'/'||extract(epoch FROM "createdAt")::text AS proof_ref
 FROM public.user_devices WHERE id=$1 AND "userId"=$2 AND kind='computer' AND platform IN ('win32','darwin','linux') AND "revokedAt" IS NULL FOR SHARE`,
    [id, s.userId],
  );
  if (!d || (expectedProof !== undefined && expectedProof !== d.proof_ref))
    throw new RuntimeFailure("FORBIDDEN");
  if (!peer || d.sessionId !== peer.sessionId || !(await liveSession(db, s.userId, peer.sessionId)))
    throw new RuntimeFailure("NODE_OFFLINE");
  const {
    rows: [n],
  } = await db.query(
    `SELECT enabled,os_platform,node_kind,isolation_verified,capabilities_digest,capabilities_snapshot,
  (last_capabilities_at BETWEEN clock_timestamp()-interval '10 minutes' AND clock_timestamp()) fresh FROM torchling_governance.a_runtime_nodes
 WHERE org=$1 AND space_id=$2 AND user_id=$3 AND device_id=$4 FOR SHARE`,
    [...tenantKeys(s), id],
  );
  if (!n) throw new RuntimeFailure("FORBIDDEN");
  if (!n.enabled) throw new RuntimeFailure("NODE_DISABLED");
  if (!n.fresh) throw new RuntimeFailure("CAPABILITIES_STALE");
  const facts = RuntimeFactsSchema.safeParse(n.capabilities_snapshot);
  if (
    !facts.success ||
    d.platform !== n.os_platform ||
    facts.data.os.platform !== n.os_platform ||
    n.isolation_verified !== facts.data.isolationVerified ||
    runtimeDigest(facts.data) !== n.capabilities_digest ||
    (target.permissionMode !== "read_only" && n.node_kind !== "local") ||
    !supportsTarget(facts.data, target)
  )
    throw new RuntimeFailure("AGENT_NOT_DISPATCHABLE");
  return { proofRef: String(d.proof_ref), deviceName: String(d.name), facts: facts.data };
}
export async function saveProfile(
  db: PoolClient,
  s: Tenant,
  bot: string,
  id: string,
  version: string,
  target: HarnessTarget,
  fullAccessRef?: string,
) {
  const full = target.permissionMode === "full_access";
  if (full ? !DigestSchema.safeParse(fullAccessRef).success : fullAccessRef !== undefined)
    throw new RuntimeFailure("DIRECTORY_FORBIDDEN");
  await db.query(
    `INSERT INTO torchling_governance.a_bot_harness_profiles(org,space_id,user_id,bot_id,binding_id,binding_version,device_id,agent_id,model_id,reasoning_effort,permission_mode,profile_digest${full ? ",full_access_ref" : ""})
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12${full ? ",$13" : ""})`,
    [
      ...tenantKeys(s),
      bot,
      id,
      version,
      target.deviceId,
      target.agentId,
      target.modelId,
      target.reasoningEffort,
      target.permissionMode,
      profileDigest(target),
      ...(full ? [fullAccessRef] : []),
    ],
  );
}
export async function readProfile(
  db: PoolClient,
  s: Tenant,
  bot: string,
  id: string,
  version: string,
  device: string,
) {
  const {
    rows: [row],
  } = await db.query(
    `SELECT agent_id AS "agentId",device_id AS "deviceId",model_id AS "modelId",reasoning_effort AS "reasoningEffort",permission_mode AS "permissionMode",profile_digest
 FROM torchling_governance.a_bot_harness_profiles WHERE org=$1 AND space_id=$2 AND user_id=$3 AND bot_id=$4 AND binding_id=$5 AND binding_version=$6 AND device_id=$7`,
    [...tenantKeys(s), bot, id, version, device],
  );
  if (!row) return null;
  const { profile_digest, ...values } = row;
  const target = HarnessTargetSchema.parse(values);
  if (profileDigest(target) !== profile_digest) throw new RuntimeFailure("AGENT_NOT_DISPATCHABLE");
  if (target.permissionMode !== "full_access") return { target, fullAccessRef: undefined };
  const {
    rows: [pin],
  } = await db.query(
    `SELECT full_access_ref FROM torchling_governance.a_bot_harness_profiles WHERE org=$1 AND space_id=$2 AND user_id=$3 AND bot_id=$4 AND binding_id=$5 AND binding_version=$6 AND device_id=$7`,
    [...tenantKeys(s), bot, id, version, device],
  );
  return { target, fullAccessRef: DigestSchema.parse(pin?.full_access_ref) };
}
