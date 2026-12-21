import type { createApp } from "@rakazo/api/app";
import type { appContract } from "@rakazo/contracts";
import { expect } from "vitest";
import type { BotIntroHarness } from "../discard-bot-intro.js";
import { discardBotIntroFromCreate } from "../discard-bot-intro.js";
import { sessionCookieHeader } from "../index.js";
export type App = { request: (input: string, init?: RequestInit) => Response | Promise<Response> };
export type AppHandles = Awaited<ReturnType<typeof createApp>>;
export type RpcPath<T, Prefix extends string = ""> = T extends { "~orpc": unknown }
  ? Prefix
  : T extends object
    ? {
        [Key in keyof T & string]: RpcPath<T[Key], Prefix extends "" ? Key : `${Prefix}/${Key}`>;
      }[keyof T & string]
    : never;
export type ProtectedRpcPath = Exclude<RpcPath<typeof appContract>, "health">;
let botIntroHarness: BotIntroHarness | undefined;
export function setIntroHarness(value: BotIntroHarness) {
  botIntroHarness = value;
}
export function botInput(name: string) {
  return {
    name,
    title: "",
    description: "",
    instructions: "",
    notifyOnFinish: false,
  };
}

export function routineInput(botId: string) {
  return {
    botId,
    name: "Owner Routine",
    prompt: "owner-only prompt",
    crons: ["0 9 * * 1"],
    timezone: "UTC",
    notify: false,
    active: false,
  };
}

export function skillPlaybookInput() {
  return {
    whenToUse: "When needed",
    inputs: ["example"],
    steps: ["Do the thing"],
    howToCheck: "Verify result",
    whatToReturn: "Summary",
    approvalBoundaries: "Ask first",
    failureHandling: "Stop and ask",
  };
}

export function capabilityInput(name: string) {
  return { kind: "skill", name, source: "test://authorization", config: {} };
}

export function connectionInput(displayName: string) {
  return { provider: "SLACK", displayName };
}

export async function signup(app: App, email: string, name: string) {
  const response = await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:5173" },
    body: JSON.stringify({ email, password: "password12", name }),
  });
  if (response.status >= 400) {
    throw new Error(`signup failed ${response.status}: ${await response.text()}`);
  }
  return sessionCookieHeader(response);
}

export async function phoneSession(app: App, email: string) {
  const response = await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "rakazo://" },
    body: JSON.stringify({ email, password: "password12", name: "Phone" }),
  });
  const { token, user } = (await response.json()) as { token: string; user: { id: string } };
  const cookie = sessionCookieHeader(response);
  const headers = { origin: "rakazo://", authorization: `Bearer ${token}` };
  const me = async () =>
    (
      await app.request("/rpc/me", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ json: {} }),
      })
    ).status;
  const setAuthToken = response.headers.get("set-auth-token") ?? "";
  return { headers, me, cookie, userId: user.id, token, setAuthToken };
}

export async function signin(app: App, email: string, password = "password12") {
  return sessionCookieHeader(await authPost(app, "", "/sign-in/email", { email, password }));
}

export async function authPost(app: App, cookie: string, path: string, body: unknown = {}) {
  const response = await app.request(`/api/auth${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
      origin: "http://127.0.0.1:5173",
    },
    body: JSON.stringify(body),
  });
  if (response.status >= 400) {
    throw new Error(`${path} failed ${response.status}: ${await response.text()}`);
  }
  return response;
}

export async function raw(
  app: App,
  cookie: string,
  procedure: string,
  body: unknown = {},
  spaceId?: string,
) {
  return app.request(`/rpc/${procedure}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
      ...(spaceId ? { "x-rakazo-space-id": spaceId } : {}),
      origin: "http://127.0.0.1:5173",
    },
    body: JSON.stringify({ json: body ?? {} }),
  });
}

export async function rpc<T>(
  app: App,
  cookie: string,
  procedure: string,
  body: unknown = {},
  spaceId?: string,
): Promise<T> {
  const response = await raw(app, cookie, procedure, body, spaceId);
  const text = await response.text();
  const payload = JSON.parse(text) as { json?: T; error?: { message?: string } };
  if (response.status >= 400 || payload.error) {
    throw new Error(`${procedure} ${response.status}: ${payload.error?.message ?? text}`);
  }
  return discardBotIntroFromCreate(botIntroHarness, cookie, procedure, payload.json as T);
}

export async function expectDenied(
  app: App,
  cookie: string,
  procedure: string,
  body: unknown,
  spaceId?: string,
) {
  const response = await raw(app, cookie, procedure, body, spaceId);
  if (procedure === "threads/subscribe" && response.status === 200) {
    // Streaming transports commit the HTTP 200 before advancing the async iterator. The
    // ownership error is therefore encoded in the iterator response instead of the status.
    expect(await response.text(), procedure).toMatch(/error|forbidden|not.found|unauthorized/i);
    return;
  }
  expect(response.status, procedure).toBeGreaterThanOrEqual(400);
}

export async function expectForbidden(app: App, cookie: string, procedure: string, body: unknown) {
  const response = await raw(app, cookie, procedure, body);
  expect(response.status, procedure).toBe(403);
  expect(await response.text(), procedure).toMatch(/forbidden/i);
}

export interface Actor {
  userId: string;
  spaceId: string;
  isDeploymentOwner: boolean;
}

export interface ModelRoleSettings {
  primary: { provider: string; modelId: string; credentialId?: string } | null;
}

export interface ModelCredential {
  headerNames?: string[];
  id: string;
  provider: string;
  label: string;
  hasKey: boolean;
  isDefault: boolean;
}

export interface Bot {
  id: string;
  name: string;
}

export function exhaustiveProtectedCalls<
  const Calls extends ReadonlyArray<readonly [ProtectedRpcPath, unknown?]>,
>(calls: Calls & (ProtectedRpcPath extends Calls[number][0] ? unknown : never)): Calls {
  return calls;
}
