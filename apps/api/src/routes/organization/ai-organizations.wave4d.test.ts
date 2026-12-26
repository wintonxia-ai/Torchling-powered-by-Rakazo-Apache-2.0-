import { generateKeyPairSync, randomUUID } from "node:crypto";
import type { SecretStore } from "@rakazo/adapter-kit";
import { runtimeBot, runtimePosition } from "@rakazo/adapters/stage-a";
import { createDb, createPool, runAsTenant } from "@rakazo/db";
import { append, bindScope, liveSkillProjection } from "@rakazo/db/stage-a";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Docs } from "../torchling-documents/acl-and-tickets.js";
import { install } from "../torchling-documents/acl-and-tickets.js";
import { mountFileSpaces } from "../torchling-file-spaces/index.js";
import { mountTorchlingGroups } from "../torchling-groups/index.js";
import { send } from "../torchling-groups/messages.js";
import { authorize, bots, lockGroup } from "../torchling-groups/store.js";
import { mountAiOrganizations } from "./ai-organizations.js";

// Same disposable PG15 fixture as ai-organizations.archive, through increment 53.
const port = process.env.TAF_PG_TEST_PORT;
describe.runIf(port)("Wave 4D tenant routes", () => {
  const url = (role: string) => {
    if (!port || !/^62\d{3}$/.test(port)) throw Error("需要隔离的 PG15 数据库");
    return "postgres://" + role + "@127.0.0.1:" + port + "/taf";
  };
  const org = randomUUID(),
    uid = randomUUID(),
    sid = randomUUID(),
    other = randomUUID(),
    home = randomUUID(),
    disk = randomUUID();
  const actor = {
    userId: uid,
    spaceId: home,
    email: "fixture@example.invalid",
    isDeploymentOwner: false,
  };
  const origin = "https://fixture.invalid";
  const app = new Hono();
  let admin: ReturnType<typeof createPool>,
    runtime: ReturnType<typeof createDb>,
    engine: ReturnType<typeof createPool>;
  const q = async (sql: string, ...args: unknown[]) => (await admin.query(sql, args)).rows;
  const privateKey = generateKeyPairSync("ed25519")
    .privateKey.export({ format: "pem", type: "pkcs8" })
    .toString();
  function env() {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
    vi.stubEnv("TORCHLINK_BFF_BASE_URL", origin);
    vi.stubEnv("TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM", privateKey);
  }
  beforeEach(env);
  beforeAll(async () => {
    env();
    admin = createPool(url("postgres"));
    engine = createPool(url("rakazo_doc_engine"));
    const appUrl = new URL(url("rakazo_app"));
    appUrl.password = process.env.TAF_PG_TEST_APP_PASSWORD ?? "";
    runtime = createDb(appUrl.href, { encryptContent: false });
    await q(
      `INSERT INTO public.organization(id,name,slug,"createdAt") VALUES($1,'Test',$1,now())`,
      org,
    );
    for (const user of [uid, other]) {
      await q(
        `INSERT INTO public."user"(id,name,email,"updatedAt") VALUES($1,'Test',$1||'@example.invalid',now())`,
        user,
      );
      await q(
        "INSERT INTO public.member VALUES($1,$2,$3,$4,now())",
        randomUUID(),
        org,
        user,
        user === uid ? "owner" : "member",
      );
      await q(
        `INSERT INTO public.session(id,"userId","activeOrganizationId","updatedAt","expiresAt",token) VALUES($1,$2,$3,now(),now()+interval '1 hour',$1)`,
        user === uid ? sid : other,
        user,
        org,
      );
    }
    await q(
      `INSERT INTO public.spaces(id,"organizationId",name,"isDefault","createdByUserId") VALUES($1,$1,'Shared',true,$2),($3,$1,'Home',false,$2)`,
      org,
      uid,
      home,
    );
    await q("INSERT INTO torchling_governance.company_workspaces VALUES($1,$1)", org);
    await q(
      `INSERT INTO public.space_members(id,"spaceId","organizationId","userId","createdAt",role) VALUES($1,$2,$3,$4,now(),'owner'),($5,$3,$3,$6,now(),'member')`,
      randomUUID(),
      home,
      org,
      uid,
      randomUUID(),
      other,
    );
    await q("SELECT torchling_governance.ensure_workspaces($1,$2)", org, uid);
    await q(
      "INSERT INTO torchling_governance.file_spaces(id,org,kind,name) VALUES($1,$2,'company','测试盘')",
      disk,
      org,
    );
    await q(
      "INSERT INTO torchling_governance.space_grants(space_id,subject_type,subject_id,role) VALUES($1,'user',$2,'access')",
      disk,
      other,
    );
    await q("SELECT torchling_governance.ensure_workspaces($1,$2)", org, other);
    const [reader] = await q(
      "SELECT space FROM torchling_governance.personal_workspaces WHERE org=$1 AND uid=$2",
      org,
      other,
    );
    const session = async (req: Request) =>
      req.headers.has("x-test-anon")
        ? null
        : req.headers.has("x-test-reader")
          ? {
              actor: {
                ...actor,
                userId: other,
                spaceId: req.headers.get("x-rakazo-space-id") ?? reader.space,
              },
              sessionId: other,
            }
          : {
              actor: { ...actor, spaceId: req.headers.get("x-rakazo-space-id") ?? home },
              sessionId: sid,
            };
    mountAiOrganizations(app, runtime.prisma, origin, session, runtime.pool);
    mountFileSpaces(app, org, origin, runtime.prisma, {} as SecretStore, session);
  });
  afterAll(async () => {
    await Promise.all([admin?.end(), engine?.end(), runtime?.pool.end()]);
  });
  const post = (path: string, data: object, headers: Record<string, string> = {}) =>
    runAsTenant(actor, () =>
      app.request("/api/v1/torchling/" + path, {
        method: "POST",
        headers: { origin, "content-type": "application/json", ...headers },
        body: JSON.stringify(data),
      }),
    );
  const create = async (count: number) => {
    const input = {
      action: "create",
      kind: "custom",
      name: "协作组" + count,
      requestId: randomUUID(),
      charter: "协作交付",
      members: Array.from({ length: count }, (_, i) => ({
        template: "BOT-00" + (2 + (i % 4)),
        name: "岗位" + (i + 1),
      })),
    };
    const res = await post("ai-organizations", input);
    const data = await res.json();
    expect(res.status, JSON.stringify(data)).toBe(200);
    const [team] = await q(
      "SELECT a.id,a.space_id,a.leader,w.nodes FROM torchling_governance.ai_organizations a JOIN torchling_governance.ai_org_internal_workflows w ON w.team=a.id WHERE a.org=$1 AND a.id=$2",
      org,
      data.id,
    );
    const seats = (
      await q("SELECT bot FROM torchling_governance.ai_org_members WHERE ai_org=$1", team.id)
    ).map((s) => s.bot);
    return { input, team, seats };
  };
  it("scopes organization packs to the owner, live seats and team space", async () => {
    const { team, seats } = await create(3);
    const solo = await create(1);
    const path = "ai-organizations";
    const bid = "builtin:org:bid-dissection-audit";
    const review = "builtin:torchling:dual-bot-red-blue-review";
    const set = (
      skillIds: string[],
      target = team,
      space = target.space_id,
      reader = false,
      expectedSkillIds?: string[],
    ) => {
      const principal = reader
        ? { ...actor, userId: other, spaceId: space }
        : { ...actor, spaceId: space };
      return runAsTenant(principal, () =>
        app.request("/api/v1/torchling/" + path, {
          method: "POST",
          headers: {
            origin,
            "content-type": "application/json",
            "x-rakazo-space-id": space,
            ...(reader ? { "x-test-reader": "1" } : {}),
          },
          body: JSON.stringify({
            action: "set_org_skills",
            id: target.id,
            skillIds,
            expectedSkillIds,
          }),
        }),
      );
    };
    expect((await set([bid], solo.team)).status).toBe(403);
    expect((await set([bid], team, home)).status).toBe(403);
    expect((await set([bid], team, team.space_id, true)).status).toBe(403);
    const retired = [
      "builtin:org:multi-seat-handoff-acceptance",
      "builtin:org:ppt-outline-deck",
      "builtin:org:sales-visit-review",
      "builtin:org:resume-screen-interview",
    ];
    for (const invalid of [
      ...retired,
      "builtin:office:ppt-publication-deck",
      "builtin:office:sales-visit-review",
      "builtin:office:resume-screen-interview",
      "builtin:org:unknown",
      "builtin:org:evolution-regression-loop",
      "builtin:office:live-meeting",
      "builtin:evolution:independent-eval",
      bid,
    ]) {
      expect((await set([bid, invalid])).status, invalid).toBe(403);
    }
    const events = () =>
      q(
        "SELECT object_ref,detail_ref FROM torchling_governance.a_event WHERE org=$1 AND space_id=$2 AND stream_id=$3 AND kind='org-skill' ORDER BY seq",
        org,
        team.space_id,
        "org-skills:" + team.id,
      );
    expect(await events()).toHaveLength(0);
    const saved = await set([bid, review]);
    const data = await saved.json();
    expect(saved.status, JSON.stringify(data)).toBe(200);
    expect(data.orgSkillIds).toEqual([review, bid]);
    expect(data.availableOrgSkillIds).toEqual([
      review,
      bid,
      "builtin:org:contract-diff-redline",
      "builtin:org:finance-expense-audit",
    ]);
    expect((await set([bid, review])).status).toBe(200);
    expect(await events()).toHaveLength(2);
    expect((await set([], team, team.space_id, false, [])).status).toBe(409);
    const res = await runAsTenant(actor, () => app.request("/api/v1/torchling/" + path));
    const listing = await res.json();
    expect(res.status, JSON.stringify(listing)).toBe(200);
    expect(listing.items.find((row: { id: string }) => row.id === team.id).orgSkillIds).toEqual([
      review,
      bid,
    ]);
    const live = async () => {
      const tx = await runtime.pool.connect();
      try {
        await tx.query("BEGIN");
        const scope = {
          orgId: org,
          spaceId: team.space_id,
          userId: uid,
          botId: seats[0],
          threadId: team.id,
          channel: "native" as const,
        };
        await bindScope(tx, scope);
        const projection = await liveSkillProjection(tx, scope);
        const runtimeSkills = (await runtimePosition(tx, scope, await runtimeBot(tx, scope)))
          .skills;
        for (const pack of projection.projection.orgSkills) {
          expect(
            runtimeSkills.some((x) => x.skill === pack.skill && x.version === pack.version),
          ).toBe(true);
        }
        expect(runtimeSkills.filter((x) => x.skill === review || x.skill === bid)).toHaveLength(
          projection.projection.orgSkills.filter((x) => x.skill === review || x.skill === bid)
            .length,
        );
        return projection;
      } finally {
        await tx.query("ROLLBACK");
        tx.release();
      }
    };
    const legacy = await admin.connect();
    try {
      const scope = {
        orgId: org,
        userId: uid,
        spaceId: team.space_id,
        botId: team.id,
        threadId: team.id,
        channel: "native" as const,
      };
      for (const id of retired)
        await append(
          legacy,
          scope,
          "org-skills:" + team.id,
          randomUUID(),
          "org-skill",
          { id, rev: "1", digest: "a".repeat(64) },
          JSON.stringify({ state: "enabled" }),
        );
    } finally {
      legacy.release();
    }
    const loaded = await live();
    expect(loaded.projection.orgSkills.map((x) => x.skill)).toEqual([review, bid]);
    expect(loaded.readable.some((x) => x.skill === bid)).toBe(true);
    const cleaned = await set([review, bid], team, team.space_id, false, [review, bid, ...retired]);
    expect(cleaned.status).toBe(200);
    const closed = (await events()).slice(6);
    expect(closed.map((e) => [e.object_ref, JSON.parse(e.detail_ref).state])).toEqual(
      retired.map((id) => [id, "disabled"]),
    );
    expect((await set([])).status).toBe(200);
    expect((await events()).slice(10).map((x) => JSON.parse(x.detail_ref).state)).toEqual([
      "disabled",
      "disabled",
    ]);
    expect((await live()).projection.orgSkills).toEqual([]);
    // A new blueprint supplies defaults, but earlier explicit opt-outs still win.
    await q(
      `INSERT INTO torchling_governance.public_library_bindings
      (org,space,owner_id,object_kind,object_id,slot,revision,request_id,source_space,template_ref,payload_snapshot,snapshot_digest,effective_state)
      VALUES($1,$2,$3,'team',$4,'blueprint',1,$5,$6,$7::jsonb,'{}'::jsonb,$8,'active')`,
      org,
      team.space_id,
      uid,
      team.id,
      randomUUID(),
      home,
      JSON.stringify({ kind: "platform", family: "ai-org-templates", id: "O07" }),
      "a".repeat(64),
    );
    expect((await live()).projection.orgSkills.map((x) => x.skill)).toEqual([
      "builtin:org:contract-diff-redline",
    ]);
    expect((await set([])).status).toBe(200);
    expect((await live()).projection.orgSkills).toEqual([]);
  });
  it.each([
    [3, 4],
    [4, 5],
    [6, 7],
    [16, 16],
  ])(
    "initializes all %i seats in %i nodes with one owner gate",
    async (count, steps) => {
      const { team, seats } = await create(count);
      expect(team.nodes).toHaveLength(steps);
      expect(new Set(team.nodes.map((n: { assigneeBotId: string }) => n.assigneeBotId))).toEqual(
        new Set(seats),
      );
      expect(team.nodes.at(-1)).toMatchObject({ nodeId: "deliver", assigneeBotId: team.leader });
      expect(team.nodes.at(-2).nodeId).toBe("verify");
      expect(
        await q(
          "SELECT node_id,reviewer_ref FROM torchling_governance.workflow_human_gates WHERE team=$1",
          team.id,
        ),
      ).toEqual([{ node_id: "verify", reviewer_ref: uid }]);
      expect(
        (
          await q(
            "SELECT count(*)::int AS n FROM torchling_governance.group_participants WHERE org=$1 AND space_id=$2",
            org,
            team.space_id,
          )
        )[0].n,
      ).toBe(count + 1);
    },
    30000,
  );
  it("admits the creator and native seats once, queues each mention and excludes other spaces and retired seats", async () => {
    const { input, team, seats } = await create(4);
    await create(2);
    expect((await post("ai-organizations", input)).status).toBe(200);
    const groups = await q(
      "SELECT group_id FROM torchling_governance.group_conversations WHERE org=$1 AND space_id=$2 AND creator_id=$3",
      org,
      team.space_id,
      uid,
    );
    expect(groups).toHaveLength(1);
    const spaceId = team.space_id;
    const groupsApp = new Hono();
    mountTorchlingGroups(
      groupsApp,
      runtime.pool,
      origin,
      runtime.prisma,
      async () => ({ actor: { ...actor, spaceId } }),
      {} as Parameters<typeof mountTorchlingGroups>[5],
    );
    const base = "/api/torchling/groups";
    const inbox = await groupsApp.request(base);
    expect(await inbox.json()).toMatchObject({
      items: [{ groupId: groups[0].group_id, active: true, role: "owner" }],
    });
    const candidates = await groupsApp.request(base + "/candidates");
    const directory = await candidates.json();
    expect(directory.bots.map((b: { id: string }) => b.id).sort()).toEqual(seats.sort());
    const detail = await groupsApp.request(base + "/" + groups[0].group_id);
    expect(await detail.json()).toMatchObject({ botMentionLimit: 16 });
    const otherSpace = await groupsApp.request(base, { headers: { "x-rakazo-space-id": home } });
    expect(otherSpace.status).toBe(403);
    await runAsTenant({ spaceId, userId: uid }, async () => {
      const tx = await runtime.pool.connect();
      try {
        await tx.query("BEGIN");
        const ctx = await authorize(tx, { org, spaceId, userId: uid }, undefined);
        const g = await lockGroup(ctx, groups[0].group_id, true);
        const all = await bots(ctx, g);
        expect(all.map((b) => b.id).sort()).toEqual(seats.sort());
        ctx.schedule = vi.fn();
        for (const b of all) {
          expect(b.can_invite).toBe(true);
          expect(b.participant_id).toBeTruthy();
          await send(ctx, g, {
            body: "请复核",
            requestId: randomUUID(),
            mentions: [{ participantId: b.participant_id!, intent: "mention" }],
          });
          g.next_seq++;
        }
        expect(ctx.schedule).toHaveBeenCalledTimes(4);
        await send(ctx, g, {
          body: "请全席复核",
          requestId: randomUUID(),
          mentions: all.map((b) => ({
            participantId: b.participant_id!,
            intent: "mention" as const,
          })),
        });
        expect(ctx.schedule).toHaveBeenCalledTimes(8);
        await tx.query("COMMIT");
        const retired = seats.find((seat) => seat !== team.leader);
        await q('UPDATE public.bots SET "archivedAt"=now() WHERE id=$1', retired);
        await tx.query("BEGIN");
        expect((await bots(ctx, g)).map((b) => b.id).sort()).toEqual(
          seats.filter((seat) => seat !== retired),
        );
        expect(
          (
            await tx.query("SELECT * FROM torchling_governance.group_bots($1,$2,$3)", [
              randomUUID(),
              spaceId,
              g.group_id,
            ])
          ).rows,
        ).toEqual([]);
      } finally {
        await tx.query("ROLLBACK");
        tx.release();
      }
    });
  });
  it("creates and repairs only the signed-in member's default groups across visible spaces", async () => {
    const [personal] = await q(
      "SELECT space FROM torchling_governance.personal_workspaces WHERE org=$1 AND uid=$2",
      org,
      other,
    );
    const member = { ...actor, userId: other, spaceId: personal.space };
    const makeTeam = async (name: string, provision: boolean) => {
      const teams = new Hono();
      mountAiOrganizations(
        teams,
        runtime.prisma,
        origin,
        async () => ({ actor: member, sessionId: other }),
        provision ? runtime.pool : undefined,
      );
      const res = await runAsTenant(member, () =>
        teams.request("/api/v1/torchling/ai-organizations", {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify({
            action: "create",
            kind: "custom",
            name,
            charter: "交付",
            requestId: randomUUID(),
            members: [{ template: "BOT-002" }],
          }),
        }),
      );
      const body = await res.json();
      expect(res.status, JSON.stringify(body)).toBe(200);
      const [team] = await q(
        "SELECT space_id FROM torchling_governance.ai_organizations WHERE org=$1 AND id=$2 AND owner_id=$3",
        org,
        body.id,
        other,
      );
      return team.space_id as string;
    };
    const inbox = async (principal: typeof actor) => {
      const groups = new Hono();
      mountTorchlingGroups(
        groups,
        runtime.pool,
        origin,
        runtime.prisma,
        async () => ({ actor: principal }),
        {} as Parameters<typeof mountTorchlingGroups>[5],
      );
      const res = await groups.request("/api/torchling/groups/inbox");
      const page = await res.json();
      expect(res.status, JSON.stringify(page)).toBe(200);
      expect(page.me.id).toBe(principal.userId);
      return page.items as { groupId: string; spaceId: string; spaceName: string }[];
    };
    const spaces = async () =>
      (
        await q(
          "SELECT space_id FROM torchling_governance.group_conversations WHERE org=$1 AND creator_id=$2",
          org,
          other,
        )
      )
        .map((row) => row.space_id)
        .sort();
    const first = await makeTeam("成员新建", true);
    const second = await makeTeam("成员存量甲", false);
    const third = await makeTeam("成员存量乙", false);
    const expected = [first, second, third].sort();
    expect(await spaces()).toEqual([first]);
    expect((await inbox(actor)).some((g) => expected.includes(g.spaceId))).toBe(false);
    expect(await spaces()).toEqual([first]);
    const page = await inbox(member);
    expect(page.map((g) => g.spaceId).sort()).toEqual(expected);
    expect(page.every((g) => g.spaceName && g.groupId)).toBe(true);
    expect(await inbox(member)).toEqual(page);
    expect(await spaces()).toEqual(expected);
    expect((await inbox(actor)).some((g) => expected.includes(g.spaceId))).toBe(false);
  });
  it("keeps the organization on group failure and repairs it on retry", async () => {
    const failing = new Hono();
    mountAiOrganizations(failing, runtime.prisma, origin, async () => ({ actor, sessionId: sid }), {
      connect: async () => {
        throw new Error("group unavailable");
      },
    } as unknown as typeof runtime.pool);
    const input = {
      action: "create",
      kind: "custom",
      name: "重试组织",
      charter: "交付",
      requestId: randomUUID(),
      members: [{ template: "BOT-002" }],
    };
    const response = await runAsTenant(actor, () =>
      failing.request("/api/v1/torchling/ai-organizations", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(input),
      }),
    );
    expect(response.status).toBe(200);
    const { id } = await response.json();
    const groups = () =>
      q(
        "SELECT request_id FROM torchling_governance.group_conversations WHERE org=$1 AND request_id=$2",
        org,
        id,
      );
    expect(await groups()).toEqual([]);
    expect(await (await post("ai-organizations", input)).json()).toEqual({ id });
    expect(await groups()).toEqual([{ request_id: id }]);
  });
  it("keeps the audit FK check owner-only and rejects even empty ledger updates", async () => {
    const table = "torchling_governance.a_public_bot_ledger_writes";
    expect(
      await q(
        "SELECT has_table_privilege('tlowner',$1,'UPDATE') AS broad, has_any_column_privilege('rakazo_app',$1,'UPDATE') AS app, has_column_privilege('tlowner',$1,'file_id','UPDATE') AS fk",
        table,
      ),
    ).toEqual([{ broad: false, app: false, fk: true }]);
    const owner = createPool(url("tlowner"));
    try {
      await expect(
        owner.query(
          "UPDATE torchling_governance.a_public_bot_ledger_writes SET file_id=file_id WHERE false",
        ),
      ).rejects.toThrow("append only");
    } finally {
      await owner.end();
    }
  });
  const purge = (id: string, headers?: Record<string, string>) =>
    post("file-spaces/purge", { space: disk, id }, headers);
  const entry = async (folder = false, parent?: string) => {
    const [{ id }] = await q(
      `INSERT INTO torchling_governance.space_entries(space_id,parent_id,folder,name,content,created_by) VALUES ($1,$2,$3,$4,CASE WHEN $3 THEN NULL ELSE 'a'::bytea END,$5) RETURNING id`,
      disk,
      parent,
      folder,
      randomUUID(),
      uid,
    );
    await q("INSERT INTO torchling_governance.recent_views VALUES($1,$2,now())", uid, id);
    return id as string;
  };
  const trash = async (id: string) =>
    expect((await post("file-spaces/trash", { id, space: disk })).status).toBe(200);
  it("deletes only trashed rows and clears all descendant views and linked assets", async () => {
    const folder = await entry(true);
    const child = await entry(true, folder);
    const file = await entry(false, child);
    const keep = await entry();
    await trash(folder);
    const doc = randomUUID();
    await q(
      `INSERT INTO torchling_governance.a_doc_assets(id,org,namespace,source_file_space_id,owner_kind,owner_object_id,source_kind,legacy_ref,file_name,ext,detected_mime,size_bytes,sha256,current_etag,created_by,created_member_snapshot_id)
    VALUES ($1,$2,'torchling-attachments',$3,'company_disk',$3,'file_space_entry',$4,'a.txt','txt','text/plain',1,repeat('a',64),'12345678',$5,$5)`,
      doc,
      org,
      disk,
      file,
      uid,
    );
    const uninstall = install({ org, pool: engine } as Docs);
    try {
      expect(
        (await post("file-spaces/purge", { space: disk.toUpperCase(), id: folder })).status,
      ).toBe(200);
    } finally {
      uninstall();
    }
    expect(
      await q("SELECT id FROM torchling_governance.space_entries WHERE id=ANY($1::uuid[])", [
        folder,
        child,
        file,
        keep,
      ]),
    ).toEqual([{ id: keep }]);
    expect(
      await q(
        "SELECT entry_id FROM torchling_governance.recent_views WHERE entry_id=ANY($1::uuid[])",
        [folder, child, file],
      ),
    ).toEqual([]);
    expect(
      await q("SELECT deleted_by FROM torchling_governance.a_doc_assets WHERE id=$1", doc),
    ).toEqual([{ deleted_by: uid }]);
    await trash(keep);
    expect((await purge(keep)).status).toBe(200);
    expect((await purge(keep)).status).toBe(403);
  });
  it("denies live entries, readers, agents, unauthenticated and cross-origin requests", async () => {
    const id = await entry();
    expect((await purge(id)).status).toBe(403);
    await trash(id);
    const list = await post(
      "file-spaces/list",
      { space: disk, view: "trash" },
      { "x-test-reader": "1" },
    );
    expect(list.status).toBe(200);
    expect((await list.json()).rows).toContainEqual(expect.objectContaining({ id }));
    expect((await purge(id, { "x-test-reader": "1" })).status).toBe(403);
    const [{ id: secondDisk }] = await q(
      "INSERT INTO torchling_governance.file_spaces(org,kind,name) VALUES($1,'company','其他盘') RETURNING id",
      org,
    );
    expect((await post("file-spaces/purge", { space: secondDisk, id })).status).toBe(403);
    expect((await purge(id, { "x-test-anon": "1" })).status).toBe(401);
    expect((await purge(id, { "x-bot-token": "test" })).status).toBe(403);
    expect((await purge(id, { origin: "https://other.invalid" })).status).toBe(403);
    await expect(
      runAsTenant(actor, () =>
        runtime.pool.query("SELECT torchling_governance.files($1,$2,'purge',$3::jsonb,$4,$5)", [
          org,
          sid,
          JSON.stringify({ space: disk, id }),
          "agent",
          "run",
        ]),
      ),
    ).rejects.toMatchObject({ code: "42501" });
    expect(await q("SELECT id FROM torchling_governance.space_entries WHERE id=$1", id)).toEqual([
      { id },
    ]);
  });
});
