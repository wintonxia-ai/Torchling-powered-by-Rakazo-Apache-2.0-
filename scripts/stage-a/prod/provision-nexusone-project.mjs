import { createPublicKey, randomUUID } from "node:crypto";
import { tsImport } from "tsx/esm/api";
import {
  externalClient,
  externalId,
  externalRoles,
  failed,
  loadBots,
  nativeBot,
  provisionBots,
  runProvision,
  taskPolicy,
  z,
} from "./provision-project-public-bot.mjs";

const { allowedUrl } = await tsImport(
  "../../../packages/adapters/src/stage-a/composition/external-https.ts",
  import.meta.url,
);

const projectName = "NexusOne 项目空间";
export const groups = [
  {
    clientId: "nx-enterprise-v2",
    title: "企业综合与资产包",
    names: ["企业空间综合副驾", "资产包审核岗"],
    skills: ["enterprise-copilot", "asset-pack-review"],
    events: ["asset.pack.submitted"],
    jobs: ["simulation", "pdf_parse"],
    tools: ["read_project"],
  },
  {
    clientId: "nx-parttime-v2",
    title: "兼职场拓与线索审核",
    names: ["兼职场拓采集助手", "兼职线索审核岗"],
    skills: ["parttime-intake", "parttime-lead-review"],
    events: ["parttime.lead.submitted", "parttime.lead.resubmitted"],
    jobs: [],
    tools: ["verify_site_evidence"],
  },
  {
    clientId: "nx-charging-v2",
    title: "商用充电与车位租赁",
    names: ["商用充电问答助手", "停车租赁审核岗"],
    skills: ["charging-qa", "parking-lease-review"],
    events: ["parking.lease.submitted"],
    jobs: [],
    tools: [],
  },
  {
    clientId: "nx-microgrid-v2",
    title: "微网策略与安全调控",
    names: ["微网策略生成助手", "微网安全审核岗"],
    skills: ["microgrid-policy", "microgrid-safety-review"],
    events: ["microgrid.control.requested"],
    jobs: ["microgrid_static_check", "microgrid_simulate"],
    tools: [],
  },
];
const roles = z.array(externalRoles.exclude(["platform_super_admin"])).min(1);
const endpoint = z.strictObject({ endpointUrl: z.string(), allowedRoles: roles });
const configured = externalClient.omit({ canaryPercent: true }).extend({
  allowedCallbackHosts: z.array(z.hostname()).min(1).max(32),
  callbackBase: z.string(),
  jobEndpoints: z.record(z.string(), endpoint),
});
const manifest = z.strictObject({
  actor: externalId,
  members: z.array(externalId).min(1).max(500),
  clients: z.array(configured).length(4),
  skills: z.record(
    externalId,
    z.strictObject({ path: z.string().min(1), internalDiskRead: z.boolean().default(false) }),
  ),
});
function verifyEndpoint(value, hosts) {
  if (allowedUrl(value, hosts).search) throw Error("Invalid endpoint");
}
export async function prepare(input, base, custodian) {
  const plan = manifest.parse(input);
  if (
    new Set(plan.members).size !== plan.members.length ||
    !plan.members.includes(custodian) ||
    Object.keys(plan.skills).length !== 8
  )
    throw Error("Invalid project whitelist");
  const clients = groups.map((group) => {
    const cfg = plan.clients.find((c) => c.clientId === group.clientId);
    if (
      !cfg ||
      cfg.keyId !== `${group.clientId}-k1` ||
      !cfg.publicKey.startsWith("-----BEGIN PUBLIC KEY-----") ||
      createPublicKey(cfg.publicKey).asymmetricKeyType !== "ed25519" ||
      createPublicKey(cfg.publicKey).export({ type: "spki", format: "pem" }).toString().trim() !==
        cfg.publicKey.replaceAll("\r\n", "\n").trim()
    )
      throw Error("Expected new Ed25519 key");
    verifyEndpoint(cfg.callbackBase, cfg.allowedCallbackHosts);
    if (
      Object.keys(cfg.jobEndpoints).length !== group.jobs.length ||
      cfg.tools.length !== group.tools.length
    )
      throw Error("Unexpected service registration");
    for (const t of cfg.tools) {
      if (!group.tools.includes(t.toolId)) throw Error("Invalid tool");
      verifyEndpoint(t.endpointUrl, cfg.allowedToolHosts);
    }
    for (const job of group.jobs) {
      const e = cfg.jobEndpoints[job];
      if (
        !e ||
        (job.startsWith("microgrid_") &&
          e.allowedRoles.some((role) => role !== "station_ops_admin"))
      )
        throw Error("Invalid job roles");
      verifyEndpoint(e.endpointUrl, cfg.allowedToolHosts);
    }
    return { ...cfg, canaryPercent: 0 };
  });
  const bots = await loadBots(
    groups.flatMap((group, g) =>
      group.names.map((name, i) => {
        const id = `nx-${group.skills[i]}-skill`,
          spec = plan.skills[id];
        if (!spec || (spec.internalDiskRead && i === 0 && g !== 0))
          throw Error("Invalid skill or disk grant");
        return {
          name: `NexusOne ${name}`,
          authorizeExternal: true,
          internalDiskRead: spec.internalDiskRead,
          skills: [{ id, name, path: spec.path }],
        };
      }),
    ),
    base,
  );
  return { ...plan, bots, clients };
}

export async function create(db, ctx, plan) {
  const { org, space, custodian, actor } = ctx;
  const { members, clients } = plan;
  if (
    (
      await db.query('SELECT FROM public.spaces WHERE "organizationId"=$1 AND name=$2', [
        org,
        projectName,
      ])
    ).rowCount
  )
    throw Error("Project already exists");
  for (const c of clients)
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1160))", [c.keyId]);
  if (
    (
      await db.query("SELECT WHERE external_identifiers_used($1,$2)", [
        clients.map((c) => c.clientId),
        clients.map((c) => c.keyId),
      ])
    ).rowCount
  )
    throw Error("Client or key already exists");
  const eligible = await db.query(
    `SELECT m."userId" FROM public.member m JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN rakazo_organization_binding k ON k.platform_organization_id=m."organizationId"
 JOIN principals p ON p.organization_id=k.organization_id AND p.platform_account_id=u.id AND p.kind='human' AND p.platform='rakazo' AND p.status='active'
 JOIN appointment_people i ON i.principal_id=p.principal_id AND i.enabled
 WHERE m."organizationId"=$1 AND m."userId"=ANY($2) AND m.role IN ('owner','admin','member') FOR SHARE OF m,u,p,i`,
    [org, members],
  );
  if (eligible.rowCount !== members.length) throw Error("Inactive or unregistered member");
  const request = randomUUID(),
    coordinator = { id: randomUUID(), name: "项目协调助手" },
    computer = randomUUID();
  await db.query('INSERT INTO public.spaces(id,"organizationId",name) VALUES($1,$2,$3)', [
    space,
    org,
    projectName,
  ]);
  await db.query(
    `INSERT INTO workspace_requests(id,org,applicant,kind,source,snapshot,audience,reason,state,result_id,decided_by,decided_at)
 SELECT $1,$2,$3,'project','proposal:['||to_json($3::text)::text||','||to_json(lower($4::jsonb->>'name'))::text||']',$4::jsonb,$5,'NexusOne','approved',$6,$7,now() FROM company_workspaces WHERE org=$2`,
    [request, org, custodian, { name: projectName, origin: "proposal" }, members, space, actor],
  );
  await db.query(
    `INSERT INTO public.space_members(id,"organizationId","spaceId","userId",role,"createdAt")
 SELECT gen_random_uuid()::text,$1,$2,uid,CASE WHEN uid=$3 THEN 'owner' ELSE 'member' END,now() FROM unnest($4::text[]) m(uid)`,
    [org, space, custodian, members],
  );
  // Use both phases of 26. Only the internal coordinator has a dedicated native computer.
  const phase = async (id) =>
    (
      await db.query("SELECT provision_project($1,$2,$3,NULL,$4) AS receipt", [
        org,
        request,
        space,
        id,
      ])
    ).rows[0].receipt;
  const first = await phase(null);
  if (first.bot || first.conflicts || first.membersAdded !== members.length)
    throw Error("Project grant conflict");
  await db.query(
    `INSERT INTO public.computers(id,"spaceId","userId",scope,"scopeKey","homeKey",kind,"updatedAt")
 VALUES($1,$2,$3,'dedicated',$4,$5,'fake',now())`,
    [computer, space, custodian, `bot:${coordinator.id}`, coordinator.id],
  );
  await nativeBot(db, ctx, coordinator, computer);
  if ((await phase(coordinator.id)).bot !== coordinator.id) throw Error("Coordinator not bound");
  const bots = await provisionBots(db, ctx, plan.bots);
  const command = async (x) =>
    (await db.query("SELECT external_service_command($1,$2,$3::jsonb) AS result", [org, actor, x]))
      .rows[0].result;
  const services = [];
  for (const [index, group] of groups.entries()) {
    const client = clients[index],
      nodes = [];
    for (const [i, bot] of bots.slice(index * 2, index * 2 + 2).entries()) {
      const policy = taskPolicy.parse({
        strictTaskMode: true,
        allowedTools: group.tools,
        boundSkillIds: bot.boundSkills,
        outOfScopeReply: "请提交本服务范围内的请求。",
      });
      await command({ action: "policy", botId: bot.botId, policy });
      nodes.push({
        nodeId: i === 0 ? "01" : "02",
        nodeName: group.names[i],
        botName: bot.name,
        botId: bot.botId,
      });
    }
    const reviewRoutes = Object.fromEntries(group.events.map((event) => [event, nodes[1].botId]));
    const name = `NexusOne ${group.title}服务`;
    const result = await command({
      action: "create",
      name,
      charter: name,
      requestId: randomUUID(),
      nodes,
      client: { ...client, reviewRoutes },
    });
    const saved = await db.query(
      `UPDATE a_external_service_clients SET allowed_callback_hosts=$3,job_endpoints=$4::jsonb
 WHERE org_id=$1 AND client_id=$2 AND status='draft' AND canary_percent=0`,
      [org, client.clientId, client.allowedCallbackHosts, client.jobEndpoints],
    );
    if (saved.rowCount !== 1) throw Error("Expected draft client");
    services.push(result);
  }
  return { coordinatorId: coordinator.id, memberCount: members.length, bots, services };
}
if (import.meta.main) runProvision({ prepare, create }).catch(failed);
