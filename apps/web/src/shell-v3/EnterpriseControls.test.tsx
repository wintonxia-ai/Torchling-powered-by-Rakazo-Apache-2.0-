// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { MODEL_REQUIRED_SEND_ERROR } from "@rakazo/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatComposerArea } from "../pages/shell/composer/chat-composer-area";
import { ComposerError } from "../pages/shell/composer/composer-error";
import { usePaletteActions } from "../pages/shell/use-palette-actions";
import { EvolutionProposalInbox } from "../stage-a/evolution/EvolutionProposalInbox";
import { ModuleTabs } from "./Embedded";
import { EnterpriseAccess } from "./enterprise-access";
import { ManageConsole } from "./ManageConsole";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ i18n, t: (parts: TemplateStringsArray) => parts.join("") }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../pages/shell/composer/composer", () => ({
  Composer: ({
    modelPicker,
    harnessPicker,
  }: {
    modelPicker: ReactNode;
    harnessPicker: ReactNode;
  }) => (
    <>
      {modelPicker}
      {harnessPicker}
    </>
  ),
}));
vi.mock("../pages/shell/chat/EnterpriseModelPicker", () => ({
  EnterpriseModelPicker: () => <span>企业目录模型</span>,
}));
vi.mock("../pages/shell/composer/composer-harness-picker", () => ({
  ComposerHarnessPicker: () => <span>本地工具</span>,
}));
vi.mock("../pages/shell/composer/composer-model-picker", () => ({
  ComposerModelPicker: () => <span>个人模型</span>,
}));
vi.mock("../pages/auth/AdminDefaultsPage", () => ({
  AdminDefaultsPage: () => <section>默认模型</section>,
}));
vi.mock("../pages/torchling/permissions/GrokOrgPermissionsPanel", () => ({
  GrokOrgPermissionsPanel: () => <section>组织权限</section>,
}));
vi.mock("./workspace-context", async () => {
  const { useContext } = await import("react");
  return {
    useWorkspace: () => ({
      data: { ...useContext(EnterpriseAccess), spaces: [{ id: "home", kind: "private" }] },
      activeSpaceId: "shared",
    }),
  };
});

beforeEach(() => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
  vi.stubEnv("VITE_TORCHLING_ISOLATED_GOVERNANCE", undefined);
  i18n.load("zh-CN", {});
  i18n.activate("zh-CN");
});
afterEach(() => vi.unstubAllEnvs());

function Palette() {
  const actions = usePaletteActions({
    me: { userId: "self", billingEnabled: true },
    controls: { governed: true, canManage: true, showsSection: () => true },
  } as unknown as Parameters<typeof usePaletteActions>[0]);
  return <output>{actions.map((a) => a.id).join(",")}</output>;
}

it.each(["owner", "admin", "member"])(
  "ADM-01/02/04/09 and TLP1-05/06/09 respect %s with a managed project",
  (role) => {
    const admin = role !== "member";
    const client = new QueryClient();
    client.setQueryData(["torchling-router", "self", "home"], {
      config: { base: null, version: "1", revision: 1 },
      models: [],
      versions: [{ version: "1", digest: "abc" }],
    });
    const render = (children: ReactNode, uid = "self") =>
      renderToStaticMarkup(
        <MemoryRouter initialEntries={["/w/capability/apps"]}>
          <QueryClientProvider client={client}>
            <EnterpriseAccess.Provider value={{ uid, admin, evolutionEnabled: !admin }}>
              {children}
            </EnterpriseAccess.Provider>
          </QueryClientProvider>
        </MemoryRouter>,
      );
    const chat = (
      <ChatComposerArea
        {...({
          composer: { replyQuotes: [], sending: false },
          meId: "self",
          active: { id: "bot", spaceId: "home" },
          modelPicker: {},
        } as unknown as ComponentProps<typeof ChatComposerArea>)}
      />
    );
    const bar = render(chat);
    expect(bar.includes("企业目录模型")).toBe(admin);
    expect(bar).toContain("本地工具");
    expect(bar).not.toContain("个人模型");
    expect(render(chat, "previous")).not.toContain("企业目录模型");
    const manage = render(<ManageConsole tab="permissions" />);
    for (const title of ["炬灵智能路由", "组织权限", "默认模型"])
      expect(manage.includes(title)).toBe(admin);
    expect(manage.includes("无权打开")).toBe(!admin);
    expect(manage).not.toMatch(/Grok|API Key/i);
    const palette = render(<Palette />);
    expect(palette.includes("settings-vault")).toBe(true);
    expect(palette.includes("settings-usage")).toBe(admin);
    expect(palette).not.toMatch(/settings-(models|computer|billing)|import-agent/);
    const tabs = render(
      <ModuleTabs root="/w/capability" label="能力" active="apps" items={[["apps", "应用"]]}>
        <a href="/w/capability/workflows">工作流</a>
      </ModuleTabs>,
    );
    expect(tabs).toContain("应用");
    expect(tabs).not.toContain("工作流");
    const before = client.getQueryCache().getAll().length;
    expect(
      render(
        <EvolutionProposalInbox
          {...({
            user: "self",
            space: "home",
            leader: "bot",
            threadId: "thread",
            legacy: "普通会话",
          } as ComponentProps<typeof EvolutionProposalInbox>)}
        />,
      ),
    ).toBe("普通会话");
    expect(client.getQueryCache().getAll()).toHaveLength(before);
    for (const [sendError, runError, expected] of [
      [
        "请求被安全网关拦截，请检查内容格式后重试。",
        null,
        "请求被安全网关拦截，请检查内容格式后重试。",
      ],
      [null, "预算封顶或已停止", "管理 → 用量"],
      [MODEL_REQUIRED_SEND_ERROR, null, "管理 → 智能权限"],
      ["quota exceeded: Upgrade your billing", null, "管理 → 用量"],
      [null, "internal error: unsafe details", "本次回复未完成"],
      [null, "缺少核权信息", "系统服务暂时异常，请联系管理员排查。"],
      ["dispatch-guard.ts:102", null, "系统服务暂时异常，请联系管理员排查。"],
      [null, "Internal server error", "系统服务暂时异常，请联系管理员排查。"],
      ["permission denied for schema private_schema", null, "系统服务暂时异常，请联系管理员排查。"],
    ] as const) {
      const text = render(
        <ComposerError
          {...({
            sendError,
            runError,
            runErrorId: null,
            textareaRef: { current: null },
          } as ComponentProps<typeof ComposerError>)}
        />,
      );
      expect(text).toContain(expected);
      expect(text).not.toMatch(
        /upgrade|billing|unsafe details|缺少核权信息|dispatch-guard|模型提供商|private_schema|<details|<a /i,
      );
    }
    const noVisionBridge =
      "当前模型不支持直接看图，且企业模型池暂未配置可用的视觉桥接模型，请切换支持视觉的模型或联系管理员配置后再试。";
    const imageConfirmHtml = render(
      <ComposerError
        {...({
          sendError: noVisionBridge,
          imageConfirmation: true,
          onSendAsFile: () => undefined,
          runError: null,
          runErrorId: null,
          textareaRef: { current: null },
        } as ComponentProps<typeof ComposerError>)}
      />,
    );
    expect(imageConfirmHtml).toContain(noVisionBridge);
    expect(imageConfirmHtml).not.toContain("当前模型无法识别图片，可以改为发送文件。");
    client.clear();
  },
);
