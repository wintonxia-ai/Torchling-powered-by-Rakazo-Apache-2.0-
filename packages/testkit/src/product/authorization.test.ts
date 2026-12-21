import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ComposioConnector, FakeComposioClient, PrismaPushTokenStore } from "@rakazo/adapters";
import type { createApp } from "@rakazo/api/app";
import { afterAll, beforeAll, describe } from "vitest";
import { asSystem } from "../system-db.js";
import { setIntroHarness } from "./authorization.test-support.js";
import { contractCases } from "./authorization-contract.test-support.js";
import { lifecycleCases } from "./authorization-lifecycle.test-support.js";
import { resourcesCases } from "./authorization-resources.test-support.js";
import { routinesCases } from "./authorization-routines.test-support.js";
import { spacesCases } from "./authorization-spaces.test-support.js";

type App = { request: (input: string, init?: RequestInit) => Response | Promise<Response> };
type AppHandles = Awaited<ReturnType<typeof createApp>>;

process.env.WAKEUP_DRIVER = "memory";
process.env.SANDBOX_PROVIDER = "fake";
process.env.AGENT_RUNTIME = "scripted";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeWithDatabase = hasDb ? describe : describe.skip;

describeWithDatabase("API authorization and resource isolation", () => {
  let handles: AppHandles;
  let db: AppHandles["prisma"];
  let pushTokens: PrismaPushTokenStore;
  const encryptionKey = "offline-authorization-encryption-key";
  const loadPushToken = async (userId: string) => (await pushTokens.list(userId))[0]?.token;
  let app: App;
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let dataDir = "";

  beforeAll(async () => {
    dataDir = mkdtempSync(path.join(tmpdir(), "rakazo-authz-"));
    const { createApp } = await import("@rakazo/api/app");
    handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      encryptionKey,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      signupsEnabled: "true",
      composio: new ComposioConnector({ client: new FakeComposioClient() }),
    });
    pushTokens = new PrismaPushTokenStore(handles.prisma, encryptionKey);
    app = handles.app;
    db = asSystem(handles.prisma);
    setIntroHarness(handles);
  });

  afterAll(async () => {
    try {
      await handles?.stop();
    } finally {
      if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    }
  });

  const get = () => ({ app, db, pushTokens, loadPushToken, handles, stamp, encryptionKey });
  routinesCases(get);
  contractCases(get);
  resourcesCases(get);
  spacesCases(get);
  lifecycleCases(get);
});
export type AuthorizationContext = {
  app: App;
  db: AppHandles["prisma"];
  pushTokens: PrismaPushTokenStore;
  loadPushToken: (id: string) => Promise<string | undefined>;
  handles: AppHandles;
  stamp: string;
  encryptionKey: string;
};
