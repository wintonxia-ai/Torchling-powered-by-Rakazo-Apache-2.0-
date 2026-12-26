import { AsyncLocalStorage } from "node:async_hooks";
import type { BackgroundJobHandlers } from "@rakazo/adapter-kit";
import { InMemoryRealtimeFanout, RunStarter } from "@rakazo/adapters";
import * as stage from "@rakazo/adapters/stage-a";
import type { Pool } from "@rakazo/db";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { executionConfig } from "../stage-a-gateway/operations.js";
import { bindRequests, createPhaseOneBind, requestPolicies } from "./registry.js";

it("keeps only the current tenant's billing when review rules are absent", () => {
  const plan = { org: "acme", billing: { models: [] }, configuration: { presets: [] } };
  expect(requestPolicies("acme", plan)).toStrictEqual({ org: "acme", billing: plan.billing });
  expect(requestPolicies("other", plan)).toBeUndefined();
  expect(requestPolicies("acme", { ...plan, standards: false })).toBeUndefined();
  expect(requestPolicies("acme", { ...plan, privateGoal: {} })).toBeUndefined();
  const complete = { ...plan, standards: [] };
  expect(requestPolicies("acme", complete)).toBe(complete);
});

it("requires an explicit dispatch switch and a pinned host", () => {
  const hosts = JSON.stringify([
    {
      deviceId: "device",
      version: "3.0.1-stage-a",
      rootRef: "a".repeat(64),
      hostDigest: "b".repeat(64),
      binaryDigest: "c".repeat(64),
    },
  ]);
  expect(executionConfig({ STAGE_A_READONLY_HOSTS: hosts })).toBeUndefined();
  expect(() =>
    executionConfig({ STAGE_A_READONLY_DISPATCH: "1", STAGE_A_READONLY_HOSTS: "[]" }),
  ).toThrow();
  expect(
    executionConfig({ STAGE_A_READONLY_DISPATCH: "1", STAGE_A_READONLY_HOSTS: hosts }),
  ).toMatchObject({ enabled: true, hosts: JSON.parse(hosts) });
});

it("binds fresh services without an HTTP caller for local dispatch and background takeover", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "company");
  const context = new AsyncLocalStorage<{ caller: unknown }>();
  const runtime = stage.phaseOneRuntime;
  const factory = vi.spyOn(stage, "phaseOneRuntime").mockImplementation((base, url) => {
    const bind = runtime(base, url);
    return Object.assign(
      <T>(work: () => Promise<T>, caller?: Parameters<typeof bind>[1]) =>
        bind(() => context.run({ caller }, work), caller),
      { adoptTimezone: bind.adoptTimezone },
    );
  });
  const stop = new AbortController();
  try {
    const { bind, runScope } = createPhaseOneBind({} as Pool, stop.signal, "fixture", {})!;
    const app = new Hono();
    bindRequests(
      app,
      {
        requestSession: vi.fn(),
        sendRenewedCookies: async (_, next) => next(),
        readSession: vi.fn(),
        sessionActor: vi.fn(),
      },
      bind,
    );
    const runs = new RunStarter(new InMemoryRealtimeFanout(), { runScope });
    const seen = vi.fn();
    runs.attach({
      "run.continue": async ({ runId }) => {
        await Promise.resolve();
        seen(runId, context.getStore());
      },
    } as BackgroundJobHandlers);
    app.get("/", (c) => {
      const http = context.getStore();
      runs.start("child");
      return c.json({ bound: !!http?.caller && http === context.getStore() });
    });
    expect(await (await app.request("/")).json()).toEqual({ bound: true });
    expect(context.getStore()).toBeUndefined();
    runs.take("takeover");
    await runs.stop();
    expect(factory).toHaveBeenCalledTimes(1);
    expect(seen).toHaveBeenCalledWith("child", { caller: undefined });
    expect(seen).toHaveBeenCalledWith("takeover", { caller: undefined });
  } finally {
    stop.abort();
    factory.mockRestore();
    vi.unstubAllEnvs();
  }
});
