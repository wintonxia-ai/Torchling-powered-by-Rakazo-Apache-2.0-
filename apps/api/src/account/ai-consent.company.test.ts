import type { Actor } from "@rakazo/contracts";
import { AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import { beforeEach, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { companyChatConsent } from "../routes/company-chat-model-consent.js";
import {
  aiConsentStatus,
  allowAiConsent,
  companyModelDisclosure,
  revokeAiConsent,
} from "./ai-consent.js";

const config = vi.hoisted(() => ({ org: "a", provider: "first", local: false }));
vi.mock("@rakazo/db", async (original) => ({
  ...(await original<typeof import("@rakazo/db")>()),
  companyWorkspaceOrg: () => config.org,
  companySpaces: async () => [
    { id: "home", kind: "private" },
    { id: "project", kind: "project" },
  ],
  companyChatModel: async () => ({
    id: "service",
    provider: config.provider,
    modelId: "model",
    manual: true,
  }),
  appliedModelRole: async () => ({}),
  companyVoiceInfo: async () => null,
}));
vi.mock("@rakazo/adapters", async (original) => ({
  ...(await original<typeof import("@rakazo/adapters")>()),
  findEffectiveMemoryProvider: async () => null,
  modelAiRecipient: async (_deps: unknown, _actor: unknown, model: { provider: string }) => ({
    key: model.provider,
    name: model.provider,
    use: "model",
    detail: "",
  }),
  routerSettings: async () => ({ base: "router" }),
  routerConnection: async () => ({ id: "router", modelId: "route", provider: "router" }),
  cloudAgentForActor: async () => null,
  cloudAgentsForActor: async () => [],
  cloudAgentsEnabled: () => false,
}));
vi.mock("../threads/thread-target.js", () => ({
  resolveThreadTarget: async (_db: unknown, _actor: unknown, query: { botId: string }) => ({
    kind: "bot",
    botId: query.botId,
  }),
}));
vi.mock("../calls/voice.js", () => ({ includedVoice: async () => null }));

type Row = { userId: string; spaceId: string; version: string; recipientKey: string };
type Filter = Partial<Omit<Row, "recipientKey">> & {
  recipientKey?: string | { in?: string[]; startsWith?: string };
};
function fixture() {
  let rows: Row[] = [];
  const list = (where: Filter) =>
    rows.filter((row) => {
      const key = where.recipientKey;
      return (
        (!where.spaceId || where.spaceId === row.spaceId) &&
        row.userId === where.userId &&
        (!where.version || where.version === row.version) &&
        (!key ||
          (typeof key === "string"
            ? key === row.recipientKey
            : (key.in?.includes(row.recipientKey) ?? row.recipientKey.startsWith(key.startsWith!))))
      );
    });
  const tx = {
    aiDataConsent: {
      findMany: async ({ where }: { where: Filter }) => list(where),
      upsert: async ({ create }: { create: Row }) => {
        const found = list({ ...create, version: undefined })[0];
        if (found) found.version = create.version;
        else rows.push(create);
      },
      deleteMany: async ({ where }: { where: Filter }) => {
        const deleted = list(where);
        rows = rows.filter((row) => !deleted.includes(row));
      },
    },
    aiDataDecline: { findMany: async () => [], deleteMany: async () => ({}) },
    $queryRaw: async (
      sql: TemplateStringsArray,
      userId: string,
      spaceId: string,
      recipientKey: string,
      version: string,
    ) =>
      sql.join("").includes("device_current_binding")
        ? config.local
          ? [{ ok: 1 }]
          : []
        : list({ userId, spaceId, recipientKey, version }),
  };
  const deps = {
    env: { agentRuntime: "pi" },
    prisma: {
      ...tx,
      bot: {
        findMany: async ({ where }: { where: { id?: { in: string[] } } }) =>
          (where.id?.in ?? ["main", "assistant"]).map((id) => ({ id })),
      },
      $transaction: async (write: (session: typeof tx) => Promise<unknown>) => write(tx),
    },
  } as unknown as RouterDeps;
  const actor = { userId: "me", spaceId: "home" } as Actor;
  const status = (botId = "main", target = actor) =>
    aiConsentStatus(deps, target, { uses: ["model"], botId }, "session");
  return { actor, deps, status, list };
}
beforeEach(() => {
  Object.assign(config, { org: "a", provider: "first", local: false });
});

it("accepts one explicit enterprise disclosure across secondary Bots, providers and project spaces, including the project DM route", async () => {
  const { actor, deps, status, list } = fixture();
  const first = await status();
  const key = first.recipients[0]!.key;
  expect(first.recipients).toMatchObject([{ allowed: false, use: "model" }]);
  expect(first.recipients[0]?.detail).toContain("更换");
  const input = { scope: first.scope, version: first.version, keys: [key] };
  await expect(allowAiConsent(deps, actor, { ...input, keys: ["first"] })).rejects.toThrow(
    "changed",
  );
  expect(list({ userId: "me" })).toHaveLength(0);
  await allowAiConsent(deps, actor, input);
  config.provider = "new-provider";
  expect((await status("assistant")).recipients).toMatchObject([{ allowed: true, key }]);
  const project = { ...actor, spaceId: "project" };
  const dm = await companyChatConsent(
    { project: true, recheck: async () => true },
    deps,
    "a",
    { ...project, botId: "project-bot" },
    false,
    null,
  );
  expect(dm.body).toMatchObject({ recipients: [{ allowed: true, key }] });
  expect(
    list({
      userId: "me",
      spaceId: "project",
      recipientKey: "new-provider",
      version: AI_DISCLOSURE_VERSION,
    }),
  ).toHaveLength(1);
  expect((await status("project-bot", project)).recipients[0]?.allowed).toBe(true);
  await revokeAiConsent(deps.prisma, project, key);
  expect(list({ userId: "me" })).toEqual([]);
  expect((await status()).recipients[0]?.allowed).toBe(false);
});

it("rejects a changed org, member, version or inaccessible space and never promotes legacy per-recipient grants", async () => {
  const { actor, deps, status, list } = fixture();
  const first = await status();
  const key = first.recipients[0]!.key;
  const input = { scope: first.scope, version: first.version, keys: [key] };
  await allowAiConsent(deps, actor, input);
  expect((await status("main", { ...actor, userId: "other" })).recipients[0]?.allowed).toBe(false);
  config.org = "b";
  expect((await status()).recipients[0]?.allowed).toBe(false);
  await expect(allowAiConsent(deps, actor, input)).rejects.toThrow("changed");
  config.org = "a";
  list({ userId: "me", recipientKey: key })[0]!.version = "older";
  expect((await status()).recipients[0]?.allowed).toBe(false);
  await expect(allowAiConsent(deps, actor, { ...input, version: "older" })).rejects.toThrow(
    "changed",
  );
  await expect(status("main", { ...actor, spaceId: "foreign" })).rejects.toThrow("unavailable");
});

it("does not disclose a verified local Harness or a loopback model or grant any cloud model by implication", async () => {
  const { actor, deps, status, list } = fixture();
  config.local = true;
  expect((await status()).recipients).toEqual([]);
  expect(list({ userId: "me" })).toHaveLength(0);
  config.local = false;
  config.provider = "Private (http://127.0.0.1:8080)";
  expect((await status()).recipients).toEqual([]);
  config.provider = "Private (https://localhost.example.test)";
  expect((await status()).recipients[0]?.allowed).toBe(false);
  expect(
    await companyModelDisclosure(deps.prisma, "a", actor, [], {
      scope: "fake",
      keys: ["fake"],
      version: AI_DISCLOSURE_VERSION,
    }),
  ).toBeNull();
});

it("rechecks the project in the grant transaction before recording consent", async () => {
  const { actor, deps, list } = fixture();
  const project = { ...actor, spaceId: "project", botId: "project-bot" };
  const first = await companyChatConsent(
    { project: true, recheck: async () => true },
    deps,
    "a",
    project,
    false,
    null,
  );
  if (!first.body.recipients?.length) throw Error("Missing disclosure");
  const { scope, version, recipients } = first.body;
  const denied = await companyChatConsent(
    { project: true, recheck: async () => false },
    deps,
    "a",
    project,
    true,
    { scope, version, keys: [recipients[0]!.key] },
  );
  expect(denied.status).toBe(409);
  expect(list({ userId: actor.userId })).toEqual([]);
});
