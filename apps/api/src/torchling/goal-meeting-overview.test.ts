import type { Pool, PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { mountTorchlingWork } from "../routes/torchling-work/index.js";
import { mountAiMeetings } from "./ai-meetings.js";

const goals = "/api/torchling/goals/overview";
const meetings = "/api/v1/torchling/ai-meetings";
const directory = [
  { id: "home", kind: "private", name: "个人" },
  { id: "public", kind: "shared", name: "共享" },
  { id: "team", kind: "project", name: "项目" },
  { id: "catalog", kind: "service", name: "公共服务" },
  { id: "archived", kind: "project", name: "归档" },
];
function fixture() {
  const org = "org",
    origin = "https://test.example";
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
  const actor = {
    userId: "me",
    spaceId: "home",
    isDeploymentOwner: false,
    email: "me@example.test",
  };
  const session = async () => ({ actor, sessionId: "sid" });
  const reads: string[] = [];
  let bound = "";
  const query = async (sql: string, values: string[] = []) => {
    const rows = (...items: unknown[]) => ({ rows: items, rowCount: items.length });
    if (sql.includes("set_config('app.space_id'")) bound = values[2]!;
    if (sql.includes("SELECT v.id,v.kind,s.name")) return rows(...directory);
    if (sql.includes("torchling_governance.project_read_only($1,$2)")) {
      expect(["team", "archived"]).toContain(bound);
      expect(values).toEqual([org, bound]);
      return bound === "archived" ? rows({}) : rows();
    }
    if (
      sql.includes("JOIN torchling_governance.visible_workspaces") ||
      sql.includes("work_people")
    ) {
      return ["home", "team"].includes(values[sql.includes("work_people") ? 1 : 2]!)
        ? rows({ id: "me", name: "用户", space_name: bound })
        : rows();
    }
    if (sql.includes("FROM public.session")) return rows({});
    if (sql.includes("FROM torchling_governance.goals g") || sql.includes('"runningMeetings"'))
      reads.push(bound);
    return rows();
  };
  const pool = { connect: async () => ({ query, release: () => {} }) } as unknown as Pool;
  const app = new Hono();
  mountTorchlingWork(app, pool, origin, {} as PrismaClient, session);
  mountAiMeetings(app, { pool, org, origin, session });
  return {
    reads,
    get: (url: string, space?: string) =>
      app.request(url, {
        headers: { cookie: "sid=fake", ...(space ? { "x-rakazo-space-id": space } : {}) },
      }),
  };
}
it.each([goals, meetings])(
  "only reads supported spaces on %s, including when the entire directory is selected",
  async (path) => {
    const { get, reads } = fixture();
    for (const suffix of ["", "?spaceId=home,team,public,catalog,archived"]) {
      const response = await get(path + suffix);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ visibleSpaces: [directory[0], directory[2]] });
      expect(reads.splice(0)).toEqual(["home", "team"]);
    }
    expect((await get(path + "?spaceId=foreign")).status).toBe(403);
    expect((await get(path, "foreign")).status).toBe(403);
    expect(reads).toEqual([]);
  },
);
it("supports the plural meeting filter without weakening scoped authorization", async () => {
  const { get, reads } = fixture();
  expect((await get(meetings + "?spaceIds=team,public")).status).toBe(200);
  expect(reads).toEqual(["team"]);
  expect((await get(meetings + "?spaceId=home&spaceIds=team")).status).toBe(400);
  expect((await get(meetings + "/00000000-0000-4000-8000-000000000001")).status).toBe(403);
});
