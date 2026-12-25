// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { speaker } from "../../lib/calls/tts";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { EnterpriseProfile } from "./enterprise-profile";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("../../shell-v3/workspace-context", () => ({
  useWorkspace: () => ({
    data: {
      uid: "admin",
      admin: true,
      publicBots: [{ id: "helper", name: "公共助手" }],
      spaces: [{ id: "catalog", kind: "shared", manager: true }],
    },
    refreshDirectory: vi.fn(),
  }),
}));

let root: ReturnType<typeof createQueryRoot>, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});

async function failRead(status: number) {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ error: "读取失败" }, { status }));
  vi.stubGlobal("fetch", request);
  await act(async () =>
    root.render(
      <MemoryRouter>
        <EnterpriseProfile botId="helper" />
      </MemoryRouter>,
    ),
  );
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.querySelector('[role="alert"]')).toBeTruthy();
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(host.querySelector("nav")).toBeNull();
  return request;
}

it("allows a manual retry of a conflicting read on the same Bot without replaying writes", async () => {
  const request = await failRead(409);
  expect(host.textContent).toContain("并发冲突");
  expect(host.textContent).not.toContain("权限");
  request.mockResolvedValueOnce(
    Response.json({
      name: "公共助手",
      description: "服务咨询",
      baseline: "fresh",
      instructions: "",
      history: [],
    }),
  );
  const retry = host.querySelector("button");
  expect(retry?.textContent).toBe("重新读取");
  await act(async () => retry?.click());
  await vi.waitFor(async () => {
    await act(flush);
    expect(
      host.querySelectorAll('nav[aria-label="岗位工作台导航"] button'),
      host.textContent ?? "",
    ).toHaveLength(8);
  });
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
  for (const [url, options] of request.mock.calls) {
    expect(url).toBe("/api/v1/torchling/positions/enterprise?bot=helper");
    expect(options.method).toBe("GET");
  }
});

it("denies a forbidden read without offering a retry or editor", async () => {
  await failRead(403);
  expect(host.textContent).toContain("当前账号无权管理");
  expect(host.querySelector("button")).toBeNull();
});

it("does not present a server failure as a permission denial or conflict", async () => {
  await failRead(500);
  expect(host.textContent).toContain("企业档案读取失败");
  expect(host.querySelector("button")?.textContent).toBe("重新读取");
});

async function openProfile(instance?: {
  edit?: boolean;
  color?: string;
  avatarSet?: "organic" | "rakazo";
}) {
  const request = vi.fn(async (_url: string, options?: RequestInit) => {
    if (options?.method === "POST") {
      return Response.json({
        ok: true,
        color: "#00AFA0",
        avatarSet: "rakazo",
        avatarSetPinned: true,
      });
    }
    return Response.json({
      name: "公共助手",
      description: "服务咨询",
      baseline: "fresh",
      instructions: "",
      history: [],
      color: instance?.color ?? "#10B981",
      avatarSet: instance?.avatarSet ?? "organic",
      avatarSetPinned: false,
    });
  });
  vi.stubGlobal("fetch", request);
  await act(async () =>
    root.render(
      <MemoryRouter>
        <EnterpriseProfile
          botId="helper"
          instance={
            {
              id: "helper",
              kind: "public",
              name: "公共助手",
              color: instance?.color ?? "#10B981",
              avatarSet: instance?.avatarSet ?? "rakazo",
              main: false,
              space: "catalog",
              edit: instance?.edit ?? true,
              team: null,
              pending: false,
              roles: [],
              positionRevision: 0,
              subject: null,
            } as never
          }
        />
      </MemoryRouter>,
    ),
  );
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent?.length).toBeGreaterThan(0);
  });
  return request;
}

it("lets an editable public bot open Avatar Studio and save a new look", async () => {
  const request = await openProfile({ edit: true, avatarSet: "rakazo" });
  const trigger = host.querySelector('[data-testid="avatar-studio-trigger"]');
  expect(trigger).toBeTruthy();
  expect(host.textContent).toContain("可编辑");
  await act(async () => (trigger as HTMLButtonElement).click());
  await vi.waitFor(() =>
    expect(document.querySelector('[data-testid="avatar-studio"]')).toBeTruthy(),
  );
  const portrait = [...document.querySelectorAll("button")].find(
    (node) => node.textContent === "工程",
  );
  expect(portrait).toBeTruthy();
  await act(async () => portrait?.click());
  await vi.waitFor(() =>
    expect(request.mock.calls.some(([, options]) => options?.method === "POST")).toBe(true),
  );
  const posted = request.mock.calls.find(([, options]) => options?.method === "POST");
  expect(JSON.parse(String(posted?.[1]?.body))).toMatchObject({
    action: "card",
    name: "公共助手",
    color: "#00AFA0",
  });
});

it("keeps a read-only public profile from editing the avatar", async () => {
  await openProfile({ edit: false, avatarSet: "rakazo" });
  expect(host.querySelector('[data-testid="avatar-studio-trigger"]')).toBeNull();
  expect(host.textContent).toContain("无权管理");
});

it("passes voiceId to positions/enterprise action=card and previews voice on public profile", async () => {
  const speakSpy = vi.spyOn(speaker, "speak").mockResolvedValue(undefined);
  const request = vi.fn(async (input: Request | string, options?: RequestInit) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.includes("/rpc/voice/status")) {
      return Response.json({
        json: {
          configured: true,
          ready: true,
          transcribe: true,
          enterprise: true,
          provider: "openai-compatible",
          voiceId: "zf_xiaoxiao",
        },
      });
    }
    if (url.includes("/rpc/voice/voices")) {
      return Response.json({
        json: [
          { id: "zf_xiaoxiao", label: "晓晓" },
          { id: "zm_yunxi", label: "云希" },
        ],
      });
    }
    if (options?.method === "POST") {
      return Response.json({ ok: true, voiceId: "zm_yunxi" });
    }
    return Response.json({
      name: "公共助手",
      description: "服务咨询",
      baseline: "fresh",
      instructions: "",
      history: [],
      color: "#10B981",
      avatarSet: "rakazo",
      voiceId: "zf_xiaoxiao",
    });
  });
  vi.stubGlobal("fetch", request);
  try {
    await act(async () =>
      root.render(
        <QueryUserProvider value="admin">
          <MemoryRouter>
            <EnterpriseProfile
              botId="helper"
              instance={
                {
                  id: "helper",
                  kind: "public",
                  name: "公共助手",
                  color: "#10B981",
                  avatarSet: "rakazo",
                  voiceId: "zf_xiaoxiao",
                  main: false,
                  space: "catalog",
                  edit: true,
                  team: null,
                  pending: false,
                  roles: [],
                  positionRevision: 0,
                  subject: null,
                } as never
              }
            />
          </MemoryRouter>
        </QueryUserProvider>,
      ),
    );
    await vi.waitFor(async () => {
      await act(flush);
      expect(host.querySelector('[data-testid="bot-voice-card"]')).toBeTruthy();
      expect(host.querySelector('[data-testid="bot-voice-preview"]')).toBeTruthy();
    });
    const preview = host.querySelector<HTMLButtonElement>('[data-testid="bot-voice-preview"]')!;
    await act(async () => preview.click());
    expect(speakSpy).toHaveBeenCalledWith("你好，这是我回复时的对话声音。", {
      spaceId: "catalog",
      voiceId: "zf_xiaoxiao",
    });

    const trigger = host.querySelector<HTMLElement>(
      '[data-testid="bot-voice-card"] [role="combobox"]',
    )!;
    await act(async () => trigger.click());
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((node) =>
      node.textContent?.includes("云希"),
    );
    expect(option).toBeTruthy();
    await act(async () => option!.click());
    await vi.waitFor(() => {
      expect(
        request.mock.calls.some(
          ([u, opts]) =>
            typeof u === "string" &&
            u.includes("/api/v1/torchling/positions/enterprise") &&
            opts?.method === "POST",
        ),
      ).toBe(true);
    });
    const posted = request.mock.calls.find(
      ([u, opts]) =>
        typeof u === "string" &&
        u.includes("/api/v1/torchling/positions/enterprise") &&
        opts?.method === "POST",
    );
    expect(JSON.parse(String(posted?.[1]?.body))).toMatchObject({
      action: "card",
      name: "公共助手",
      voiceId: "zm_yunxi",
    });
  } finally {
    speakSpy.mockRestore();
  }
});
