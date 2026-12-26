import { afterEach, describe, expect, it, vi } from "vitest";
import type { Card, Roster } from "./target";
import {
  AccessLost,
  destination,
  projectBotDestination,
  publicBotCard,
  publicBotDestination,
  readWorkbench,
  selectCard,
  withoutRevoked,
} from "./target";

const main: Card = {
  mode: "private",
  botId: "main1",
  name: "小炬",
  spaceId: "home",
  assignmentId: null,
  serviceSpaceId: null,
  teamId: null,
  leader: true,
  label: "私人主 Bot",
  avatarSet: "organic",
  color: "#345678::shape_3",
  shape: 3,
  avatarUrl: null,
  lastVisibleActivityAt: null,
  preview: "",
  unread: 0,
};
const member: Card = {
  ...main,
  mode: "organization",
  botId: "s/2",
  spaceId: "a",
  teamId: "alpha",
  leader: false,
};
const post: Card = {
  ...main,
  mode: "supervision",
  botId: "service",
  assignmentId: "guide",
  spaceId: "resource",
};
const roster: Roster = {
  uid: "me",
  personal: [main],
  organizations: [{ teamId: "alpha", name: "A", spaceId: "a", bots: [member] }],
  supervision: [post],
};
afterEach(() => {
  vi.unstubAllGlobals();
});
describe("persistent workbench", () => {
  it("uses a space-qualified native route without a global selection", () => {
    expect(destination(member)).toBe("/app/s%2F2?spaceId=a");
    expect(selectCard(roster, "home")).toBe(main);
    expect(selectCard(roster, "a", member.botId)).toBe(member);
    expect(selectCard(roster, "home", member.botId)).toBeUndefined();
    expect(selectCard(roster, "a", "missing")).toBeUndefined();
  });
  it("does not resolve an assignment by service ID or fall back after revocation", () => {
    expect(destination(post)).toBe("/w/workbench/supervision/guide");
    expect(selectCard(roster, "home", undefined, "guide")).toBe(post);
    expect(selectCard(roster, "resource", "service")).toBeUndefined();
    expect(selectCard(roster, "home", undefined, "expired")).toBeUndefined();
  });
  it("drops only the denied assignment from delayed snapshots and accepts a new mandate", () => {
    const other = { ...post, assignmentId: "new" };
    const old = { ...post, preview: "restricted", unread: 5 };
    const data = { ...roster, supervision: [old, other] };
    const filtered = withoutRevoked(data, ["guide"]);
    expect(filtered.supervision).toEqual([other]);
    expect(filtered.personal).toEqual([main]);
    expect(filtered.organizations).toEqual(roster.organizations);
    expect(selectCard(filtered, "home", undefined, "guide")).toBeUndefined();
    expect(
      withoutRevoked(
        {
          ...data,
          organizations: [
            { ...roster.organizations[0]!, bots: [{ ...member, assignmentId: "guide" }] },
          ],
        },
        ["guide"],
      ).organizations,
    ).toEqual([]);
  });
  it.each([401, 403, 200])("fails closed on revoked or switched accounts: %i", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ uid: "peer" }, { status })));
    await expect(readWorkbench("me", "")).rejects.toBeInstanceOf(AccessLost);
  });
  it("supports in-place ?publicBot=<id> destinations and falls back when unavailable", () => {
    const pub = publicBotCard({ id: "pub/1", name: "综合副驾" });
    expect(publicBotDestination("pub/1")).toBe("/w/workbench?publicBot=pub%2F1");
    expect(destination(pub)).toBe("/w/workbench?publicBot=pub%2F1");
    const withPublic: Roster = { ...roster, publicBots: [pub] };
    expect(selectCard(withPublic, "home", undefined, undefined, "pub/1")).toBe(pub);
    expect(selectCard(withPublic, "home", undefined, undefined, "missing")).toBe(main);
  });
  it("opens a project assistant from a space-qualified projectBot destination", () => {
    const project: Card = {
      ...main,
      mode: "project",
      botId: "proj-1",
      name: "储能交付项目助手",
      spaceId: "qa-proj",
      label: "项目助手",
      leader: false,
    };
    expect(projectBotDestination("proj-1", "qa-proj")).toBe(
      "/w/workbench?projectBot=proj-1&spaceId=qa-proj",
    );
    expect(destination(project)).toBe("/w/workbench?projectBot=proj-1&spaceId=qa-proj");
    const withProject: Roster = { ...roster, projectBots: [project] };
    expect(selectCard(withProject, "home", undefined, undefined, undefined, "proj-1")).toBe(
      project,
    );
    expect(
      selectCard(withProject, "home", undefined, undefined, undefined, "missing"),
    ).toBeUndefined();
  });
  it("passes the request generation signal and disables HTTP cache", async () => {
    const f = vi.fn().mockResolvedValue(Response.json(roster));
    vi.stubGlobal("fetch", f);
    const controller = new AbortController();
    await expect(readWorkbench("me", "", controller.signal)).resolves.toEqual(roster);
    expect(f).toHaveBeenCalledWith(
      "/api/v1/torchling/workbench",
      expect.objectContaining({ signal: controller.signal, cache: "no-store" }),
    );
  });
});
