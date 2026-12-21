import { expect } from "vitest";
import { db, fileId, rows } from "./fixture.test-support.js";

type Send = (
  actor: { userId: string; spaceId: string },
  url: string,
  body?: object,
  status?: number,
) => Promise<unknown>;

// Only the migration identity manages the test grants. Return to the actual
// application session before every HTTP request, including all denial cases.
async function restrict(ids: string[] | null, reviewer = "lead", org = "org") {
  await db.exec("SET SESSION AUTHORIZATION fixture_owner");
  try {
    if (ids === null)
      await rows("DELETE FROM torchling_governance.dm_review_scope WHERE org=$1", [org]);
    else
      await rows(
        `INSERT INTO torchling_governance.dm_review_scope(org,reviewer,conversations) VALUES($1,$2,$3::uuid[])
    ON CONFLICT(org) DO UPDATE SET conversations=excluded.conversations, reviewer=excluded.reviewer`,
        [org, reviewer, "{" + ids.join(",") + "}"],
      );
  } finally {
    await db.exec("RESET ROLE; SET SESSION AUTHORIZATION rakazo_app");
  }
  expect(await rows("SELECT current_user,session_user")).toEqual([["rakazo_app", "rakazo_app"]]);
}

export async function checkReviewScope(send: Send) {
  const actor = { userId: "lead", spaceId: "lead-home" };
  const root = "/api/v1/torchling/";
  const chat = root + "company-bots/limited/private-chat";
  const compat = root + "bot-access/bots/limited";
  const conversation = String(
    (
      await rows(
        "SELECT id FROM torchling_governance.bot_dm WHERE org='org' AND bot='limited' AND member_id='owner'",
      )
    )[0]?.[0],
  );
  const sibling = String(
    (
      await rows(
        "INSERT INTO torchling_governance.bot_dm(org,bot,member_id) VALUES ('org','limited','member') RETURNING id",
      )
    )[0]?.[0],
  );
  const otherBot = String(
    (
      await rows(
        "SELECT id FROM torchling_governance.bot_dm WHERE org='org' AND bot='open' AND member_id='lead'",
      )
    )[0]?.[0],
  );
  const foreign = String(
    (
      await rows(
        "INSERT INTO torchling_governance.bot_dm(org,bot,member_id) VALUES('other-org','foreign','other') RETURNING id",
      )
    )[0]?.[0],
  );
  const file = "/files/" + fileId;
  const get = (url: string, status = 200) => send(actor, url, undefined, status);
  const files = async (id: string, ok: boolean, listed: boolean) => {
    const suffix = "?conversation=" + id;
    for (const path of [
      "/files",
      "/files?q=Spec",
      "/files?view=config",
      "/files?view=shared",
      file,
      file + "?legacy=1",
    ]) {
      const result = await get(
        chat + path + (path.includes("?") ? "&conversation=" + id : suffix),
        ok ? 200 : 403,
      );
      if (!ok) expect(JSON.stringify(result)).not.toMatch(/Spec.txt|offline/);
      else if (path.startsWith(file)) expect(result).toBe("offline");
      else
        expect(result).toMatchObject({ readOnly: true, canSend: false, files: [{ id: fileId }] });
    }
    for (const path of [
      "/files",
      "/files/search",
      "/file-config",
      "/shared-files",
      file,
      file + "/legacy",
    ]) {
      const result = await get(
        compat + path + suffix + (path === "/files/search" ? "&q=Spec" : ""),
        ok ? 200 : 404,
      );
      if (!ok) expect(JSON.stringify(result)).not.toMatch(/Spec.txt|offline/);
      else if (path.startsWith(file)) expect(result).toBe("offline");
      else
        expect(result).toMatchObject({ readOnly: true, canSend: false, files: [{ id: fileId }] });
    }
    if (!listed) {
      await get(root + "review-bots", 403);
      await get(chat + "/directory", 403);
    }
  };
  const denied = async (id: string, listed = false) => {
    await get(chat + "/directory/" + id, 403);
    await send(actor, chat + "/review", { conversation: id, reason: "核对项目交付" }, 403);
    await files(id, false, listed);
  };
  const listed = async (id: string) => {
    const flags = { reviewer: true, readOnly: true, canSend: false };
    expect(await get(root + "review-bots")).toEqual({
      bots: [{ id: "limited", name: "Limited", ...flags }],
    });
    expect(await get(chat + "/directory")).toMatchObject({ conversations: [{ id, ...flags }] });
    expect(await get(chat + "/directory/" + id)).toMatchObject({ conversation: { id }, ...flags });
    expect(
      await send(actor, chat + "/review", { conversation: id, reason: "核对项目交付" }),
    ).toMatchObject({ conversation: id, ...flags });
    await files(id, true, true);
  };
  for (const statement of ["SELECT * FROM", "DELETE FROM"]) {
    await expect(rows(statement + " torchling_governance.dm_review_scope")).rejects.toMatchObject({
      code: "42501",
    });
  }
  await denied(conversation);
  await restrict([conversation], "lead", "other-org");
  await denied(conversation);
  await restrict(null, "lead", "other-org");
  await restrict([conversation]);
  await listed(conversation);
  await denied(sibling, true);
  await denied(otherBot, true);
  await denied(foreign, true);
  for (const [bot, id] of [
    ["open", otherBot],
    ["foreign", foreign],
  ]) {
    const other = chat.replace("limited", bot!);
    await get(other + "/directory", 403);
    await get(other + "/directory/" + id, 403);
    await send(actor, other + "/review", { conversation: id, reason: "核对项目交付" }, 403);
    await get(other + "/files?conversation=" + id, 403);
    await get(other + file + "?conversation=" + id, 403);
  }
  await get(chat + file + "?conversation=" + conversation + "&conversation=" + sibling, 403);
  await get(compat + file + "?conversation=" + conversation + "&project=p", 404);
  await restrict([sibling]);
  await listed(sibling);
  await denied(conversation, true);
  await restrict([conversation], "member");
  await denied(conversation);
  await restrict([]);
  await denied(sibling);
  await restrict([conversation]);
  await listed(conversation);
  await restrict(null);
  await denied(conversation);
  // Removing review permission has no effect on the legitimate audience.
  expect(await send({ userId: "owner", spaceId: "private" }, chat)).toMatchObject({
    canSend: true,
  });
  await restrict([conversation]);
  await listed(conversation);
  await denied(sibling, true);
}
