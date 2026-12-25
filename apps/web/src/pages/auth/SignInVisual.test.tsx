// @vitest-environment jsdom
import { UI_APPEARANCE_STORAGE_KEY } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authClient } from "../../lib/auth/auth";
import type { AuthCapabilities } from "../../lib/auth/auth-capabilities";
import { fetchAuthCapabilities } from "../../lib/auth/auth-capabilities";
import { AuthPage } from "./Auth";
import {
  TORCHLING_BRAND_NAME,
  TORCHLING_BRAND_SLOGAN,
  TORCHLING_BRAND_SUBTITLE,
  TORCHLING_SIGN_IN_HIGHLIGHTS,
  torchlingFlameIconSrc,
} from "./PublicBrand";
import {
  SIGN_IN_DOCS_LINK_LABEL,
  SIGN_IN_DOCS_LINK_URL,
  SIGN_IN_EQUAL_CROSS_LINKS,
} from "./SignInCrossLinks";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray | { message: string }, ...values: unknown[]) =>
      "message" in strings
        ? strings.message
        : strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../lib/auth/auth-capabilities", () => ({ fetchAuthCapabilities: vi.fn() }));
vi.mock("../../lib/auth/auth", () => ({
  authClient: {
    signUp: { email: vi.fn() },
    resetPassword: vi.fn(),
    signIn: {
      social: vi.fn(async () => ({})),
      email: vi.fn(),
      emailOtp: vi.fn(),
      passkey: vi.fn(async () => ({ data: {}, error: null })),
    },
    emailOtp: { sendVerificationOtp: vi.fn() },
  },
}));
vi.mock("../../lib/query/rpc", () => ({ clearSpaceSelection: vi.fn() }));

const passwordOnly: AuthCapabilities = {
  passwordAuth: true,
  sso: null,
  passwordReset: false,
  resetUrl: null,
};

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  localStorage.clear();
  document.documentElement.dataset.theme = "dark";
  document.documentElement.style.colorScheme = "dark";
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  document.documentElement.style.colorScheme = "";
});

async function renderSignIn() {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(passwordOnly);
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/sign-in"]}>
        <AuthPage mode="in" />
      </MemoryRouter>,
    ),
  );
}

describe("Sign-in visual unification (Item #1056)", () => {
  it("renders dual-column brand header, new slogan, 3 concise highlights, frameless flame icons, and card footer", async () => {
    await renderSignIn();

    const brand = host.querySelector<HTMLElement>('[data-testid="sign-in-brand"]');
    expect(brand).not.toBeNull();
    expect(brand!.textContent).toContain(TORCHLING_BRAND_NAME);
    expect(brand!.textContent).toContain(TORCHLING_BRAND_SLOGAN);
    expect(brand!.textContent).toContain(TORCHLING_BRAND_SUBTITLE);
    expect(host.textContent).not.toContain("让智慧成为组织的力量");

    const brandFlame = host.querySelector<HTMLImageElement>('[data-testid="sign-in-brand-flame"]');
    const cardFlame = host.querySelector<HTMLImageElement>('[data-testid="sign-in-card-flame"]');
    expect(brandFlame?.getAttribute("src")).toBe(torchlingFlameIconSrc());
    expect(brandFlame?.getAttribute("width")).toBe("56");
    expect(brandFlame?.getAttribute("height")).toBe("56");
    expect(cardFlame?.getAttribute("src")).toBe(torchlingFlameIconSrc());
    expect(cardFlame?.getAttribute("width")).toBe("40");
    expect(cardFlame?.getAttribute("height")).toBe("40");
    expect(cardFlame?.className).not.toMatch(/ring-|rounded-full|border/);

    const highlightItems = [
      ...host.querySelectorAll<HTMLLIElement>('[data-testid="sign-in-highlights"] > li'),
    ];
    expect(highlightItems).toHaveLength(3);
    expect(
      highlightItems.map((item) => ({
        title: item.querySelector("strong")?.textContent?.trim(),
        description: item.querySelector("p")?.textContent?.trim(),
      })),
    ).toEqual(
      TORCHLING_SIGN_IN_HIGHLIGHTS.map(({ title, description }) => ({
        title,
        description,
      })),
    );

    expect(host.querySelector("form h1")?.textContent).toBe("登录 Torchling 炬灵");
    expect(host.querySelector(".torch-signin-card-subtitle")?.textContent).toBe(
      "请使用企业账号凭据登录私有部署工作区",
    );

    const footer = host.querySelector<HTMLElement>('[data-testid="sign-in-card-footer"]');
    expect(footer).not.toBeNull();
    expect(footer!.textContent).toContain("企业私有化自部署");
    expect(footer!.textContent).toContain("Apache-2.0 开源");
    const githubLink = footer!.querySelector<HTMLAnchorElement>("a");
    expect(githubLink?.textContent?.trim()).toBe("GitHub 源码 ↗");
    expect(githubLink?.getAttribute("href")).toBe(
      "https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-",
    );
  });

  it("renders strictly 4 bottom dock entries with standalone docs constants", async () => {
    await renderSignIn();

    expect(SIGN_IN_DOCS_LINK_LABEL).toBe("产品文档");
    expect(SIGN_IN_DOCS_LINK_URL).toBe("https://www.torchling.com/docs/");
    expect(SIGN_IN_EQUAL_CROSS_LINKS).toHaveLength(4);

    const nav = host.querySelector<HTMLElement>('nav[data-testid="sign-in-cross-links"]');
    expect(nav).not.toBeNull();
    const items = [...nav!.querySelectorAll("li")];
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "炬灵主页",
      "进入炬灵",
      "进入炬联",
      "产品文档",
    ]);
    expect(nav!.textContent).not.toContain("了解炬灵");
    expect(nav!.querySelector('[aria-current="page"]')?.textContent?.trim()).toBe("进入炬灵");
  });

  it("toggles day/night theme and persists user preference to localStorage", async () => {
    await renderSignIn();

    const toggle = host.querySelector<HTMLButtonElement>('[data-testid="sign-in-theme-toggle"]');
    expect(toggle).not.toBeNull();
    expect(toggle!.dataset.themeState).toBe("dark");
    expect(toggle!.getAttribute("aria-label")).toBe("切换到日间模式");

    await act(async () => toggle!.click());
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem(UI_APPEARANCE_STORAGE_KEY)).toBe("light");
    expect(toggle!.dataset.themeState).toBe("light");
    expect(toggle!.getAttribute("aria-label")).toBe("切换到夜间模式");

    await act(async () => toggle!.click());
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem(UI_APPEARANCE_STORAGE_KEY)).toBe("dark");
    expect(toggle!.dataset.themeState).toBe("dark");
  });

  it("preserves password reveal eye toggle and credential submission", async () => {
    vi.mocked(authClient.signIn.email).mockResolvedValue({ data: {}, error: null } as never);
    await renderSignIn();

    const emailInput = host.querySelector<HTMLInputElement>("#email")!;
    const passwordInput = host.querySelector<HTMLInputElement>("#current-password")!;
    expect(passwordInput.type).toBe("password");

    const revealButton = host.querySelector<HTMLButtonElement>('button[aria-label="显示密码"]')!;
    expect(revealButton).not.toBeNull();

    await act(async () => revealButton.click());
    expect(passwordInput.type).toBe("text");

    const hideButton = host.querySelector<HTMLButtonElement>('button[aria-label="隐藏密码"]')!;
    expect(hideButton).not.toBeNull();

    await act(async () => hideButton.click());
    expect(passwordInput.type).toBe("password");

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        emailInput,
        "member@company.cn",
      );
      emailInput.dispatchEvent(new Event("input", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        passwordInput,
        "secure-pass-123",
      );
      passwordInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      host.querySelector("form")!.requestSubmit();
    });
    expect(authClient.signIn.email).toHaveBeenCalledWith({
      email: "member@company.cn",
      password: "secure-pass-123",
    });
  });
});
