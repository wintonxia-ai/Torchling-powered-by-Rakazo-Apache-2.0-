// @vitest-environment jsdom
import { AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  cancelVoiceConsent,
  ensureChatModelConsent,
  ensureVoiceConsent,
  pendingVoiceConsent,
} from "../../lib/calls/voice-consent";
import { createSpaceRpc } from "../../lib/query/rpc";
import { AsrGlossaryPanel, EnterpriseVoice } from "./AsrGlossaryPanel";

const client = vi.hoisted(() => ({
  voice: {
    glossaryList: vi.fn(),
    glossaryImport: vi.fn(),
    glossaryPreview: vi.fn(),
    status: vi.fn(),
  },
  aiConsent: { status: vi.fn(), allow: vi.fn() },
}));
vi.mock("../../lib/query/rpc", () => ({
  rpc: client,
  createSpaceRpc: () => client,
  rpcForSpace: () => client,
  selectedSpaceId: () => null,
}));
afterEach(() => {
  cancelVoiceConsent();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
it("keeps the organization vocabulary read-only for members while exposing their own controls", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  client.voice.status.mockResolvedValue({
    enterprise: true,
    local: "verified",
    canManage: false,
    transcribe: true,
    ready: false,
  });
  client.voice.glossaryList.mockResolvedValue({
    org: [{ kind: "pin", wrong_text: "保护词", correct_text: "保护词" }],
    personal: [],
    canManage: false,
    inactive: 0,
  });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <EnterpriseVoice>外部服务表单</EnterpriseVoice>
        </QueryClientProvider>,
      ),
    );
    await act(flush);
    await act(flush);
    expect(host.textContent).toContain("只读");
    expect(host.textContent).toContain("保护词");
    expect(host.textContent).toContain("已自动启用");
    expect(host.textContent).not.toMatch(/高级|外部服务表单|推荐企业专名/);
    expect(host.querySelector('[aria-label="编辑 保护词"]')).toBeNull();
    expect(
      [...host.querySelectorAll("button")].filter((button) => button.textContent === "新增"),
    ).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
it("offers the spaced alias to admins even when the canonical name is already pinned", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  client.voice.glossaryList.mockResolvedValue({
    org: [{ kind: "pin", wrong_text: "NexusOne", correct_text: "NexusOne" }],
    personal: [],
    canManage: true,
    inactive: 0,
  });
  client.voice.glossaryImport.mockResolvedValue({ committed: true, count: 8, issues: [] });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <AsrGlossaryPanel />
        </QueryClientProvider>,
      ),
    );
    await act(flush);
    await act(flush);
    expect(host.querySelector('[aria-label="编辑 NexusOne"]')?.classList.contains("size-8")).toBe(
      true,
    );
    expect(host.textContent).not.toContain("只读");
    expect(host.textContent).toContain("Nexus One → NexusOne");
    const button = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "一键导入推荐企业专名",
    );
    await act(async () => button!.click());
    await act(flush);
    expect(client.voice.glossaryImport.mock.calls[0]?.[0]).toEqual({
      scope: "org",
      content: "炬灵\n焱盛\n光储充\n并网柜\n防逆流\nPCS\nEMS\nNexus One\tNexusOne",
      commit: true,
    });
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
it("does not prompt for internal dictation or local memory and rechecks when an external recipient appears", async () => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
  const local = { scope: "fixture", version: AI_DISCLOSURE_VERSION, recipients: [] };
  client.aiConsent.status.mockResolvedValue(local);
  await ensureVoiceConsent("space");
  await ensureChatModelConsent(createSpaceRpc("space"), { botId: "bot" });
  expect(client.aiConsent.allow).not.toHaveBeenCalled();
  expect(pendingVoiceConsent()).toBeNull();
  for (const use of ["voice", "memory"]) {
    client.aiConsent.status.mockResolvedValue({
      ...local,
      recipients: [{ use, key: use, name: "外接服务", allowed: false, detail: "" }],
    });
    const launch =
      use === "voice"
        ? ensureVoiceConsent("space")
        : ensureChatModelConsent(createSpaceRpc("space"), { botId: "bot" });
    await flush();
    expect(pendingVoiceConsent()?.recipient.use).toBe(use);
    pendingVoiceConsent()!.finish(true);
    await launch;
  }
  expect(client.aiConsent.allow).toHaveBeenCalledTimes(2);
});
