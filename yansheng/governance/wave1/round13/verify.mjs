import { org } from "../rehearsal/clone.mjs";
export async function verifyRow(ctx, hit, r, row, value, path, body) {
  const { action } = r,
    { one, uid, home } = ctx;
  if (row.status !== 200) return;
  const load = async (label, url = path) => (await hit(`${row.label}-${label}`, url)).value;
  if (action === "flow") row.read = Array.isArray(value.roles) && value.roles.length > 0;
  if (action === "role") row.read = Array.isArray(value.bindings) && Array.isArray(value.records);
  if (action === "personal")
    row.read =
      Array.isArray(value.roles) && value.roles.length > 0 && /^[a-f0-9]{64}$/.test(value.digest);
  if (action === "router")
    row.read =
      value.versions?.length > 0 &&
      value.versions.every((v) => v.version && /^[a-f0-9]{64}$/.test(v.digest));
  if (action === "saveFlow") {
    const got = await load("read", `${path}?id=${body.id}`);
    row.nodes = body.definition.nodes.length;
    row.persisted =
      value.revision === 1 &&
      got?.revision === 1 &&
      got?.definition?.nodes?.length === row.nodes &&
      (
        await one(
          `SELECT count(*)=1 AS ok FROM torchling_governance.workflow_draft_revisions WHERE draft_id=$1 AND org=$2 AND owner_id=$3 AND space_id=$4 AND revision=1`,
          [body.id, org, uid, home],
        )
      ).ok;
    await hit(`${row.label}-stale`, path, body, 409);
  }
  if (action === "model" || action === "publicModel") {
    const got = await load("read", `${path}?view=models&bot=${encodeURIComponent(body.bot)}`);
    row.persisted =
      value.selected === null &&
      got?.selected === null &&
      (
        await one(
          `SELECT NOT EXISTS(SELECT FROM torchling_governance.chat_reply_choice WHERE org=$1 AND uid=$2 AND bot=$3) AS ok`,
          [org, uid, body.bot],
        )
      ).ok;
  }
  if (action === "post" || action === "project") {
    const pending = async () =>
      (
        await one(
          `SELECT state='pending' AND decided_at IS NULL AND decided_by IS NULL AND result_id IS NULL AND reason=$4 AND kind=$5 AND source=$6 AS ok FROM torchling_governance.workspace_requests WHERE org=$1 AND id=$2 AND applicant=$3`,
          [
            org,
            value.id,
            uid,
            body.reason,
            body.action,
            body.bot ?? `proposal:${JSON.stringify([uid, body.name.toLowerCase()])}`,
          ],
        )
      )?.ok === true;
    row.persisted = value.state === "pending" && (await pending());
    const decision = { action: "decide", id: value.id, approve: true };
    const denied = await hit(`${row.label}-self`, path, decision, 403);
    denied.row.unchanged = await pending();
    if (r.line === 569) ctx.request = { decision, body, path, pending };
  }
  if (action === "org") {
    const list = await load("read");
    if (body.action === "create") {
      const team = list?.items.find((t) => t.id === value.id);
      row.count = team?.members?.length;
      row.persisted =
        row.count === body.members.length &&
        team?.name === body.name &&
        (
          await one(
            `SELECT count(*)=$4 AS ok FROM torchling_governance.ai_organizations a JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id JOIN public.bots b ON b.id=m.bot AND b."spaceId"=a.space_id AND b."userId"=a.owner_id WHERE a.id=$1 AND a.org=$2 AND a.owner_id=$3`,
            [value.id, org, uid, row.count],
          )
        ).ok;
      if (!ctx.createdTeam) ctx.createdTeam = team;
    } else {
      row.persisted =
        list?.items.find((t) => t.id === body.id)?.pending?.id === value.id &&
        (
          await one(
            `SELECT EXISTS(SELECT FROM torchling_governance.ai_org_changes WHERE id=$1 AND ai_org=$2 AND author=$3 AND charter=$4 AND approved_at IS NULL) AS ok`,
            [value.id, body.id, uid, body.charter],
          )
        ).ok;
    }
  }
  if (action === "spec") {
    const { id, version } = value;
    const read = async () => (await load("read"))?.specs?.find((s) => s.id === id);
    const stored = async (n, name) =>
      (
        await one(
          `SELECT active AND version=$2 AND title=$3 AND payload=jsonb_build_object('fixture',$3::text) AND publisher=$4 AS ok FROM torchling_governance.bot_specs WHERE id=$1`,
          [id, n, name, ctx.publicBot],
        )
      )?.ok === true;
    const matches = (s, n, title) =>
      s?.version === n && s.title === title && s.data?.fixture === title;
    row.persisted =
      version === 1 && matches(await read(), 1, body.title) && (await stored(1, body.title));
    const title = `${body.title}-v2`;
    const patch = { ...body, id, version, title, data: { fixture: title } };
    const change = await hit(`${row.label}-change`, path, patch);
    change.row.persisted =
      change.value?.version === 2 && matches(await read(), 2, title) && (await stored(2, title));
    const stale = await hit(`${row.label}-stale`, path, patch, 409);
    stale.row.unchanged = await stored(2, title);
    ctx.spec = {
      id,
      path,
      body,
      patch: { ...patch, version: 2, title: "forbidden" },
      unchanged: () => stored(2, title),
    };
  }
}
export async function unauthorized(ctx, hit) {
  if (!ctx.spec || !ctx.request) return;
  await ctx.asMember(async () => {
    const req = ctx.request,
      spec = ctx.spec;
    const foreign = await hit("other-application", req.path, req.body, 403);
    const decision = await hit("other-decision", req.path, req.decision, 403);
    foreign.row.unchanged = decision.row.unchanged = await req.pending();
    const view = await hit("specs-hidden", spec.path);
    view.row.redacted = view.value?.specs?.find((s) => s.id === spec.id)?.data === null;
    const count = async () =>
      (
        await ctx.one(
          "SELECT count(*)::int AS n FROM torchling_governance.bot_specs WHERE publisher=$1 AND title=$2",
          [ctx.publicBot, spec.body.title],
        )
      ).n;
    const before = await count();
    for (const [label, body] of [
      ["specs-new-denied", spec.body],
      ["specs-update-denied", spec.patch],
    ]) {
      const denied = await hit(label, spec.path, body, 403);
      denied.row.unchanged = (await spec.unchanged()) && (await count()) === before;
    }
  });
}
