// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { authClient } from "../../lib/auth/auth";
import type { AuthCapabilities } from "../../lib/auth/auth-capabilities";
import { fetchAuthCapabilities } from "../../lib/auth/auth-capabilities";
import type * as Passkeys from "../../lib/auth/passkeys";
import { usePasskeysSupported } from "../../lib/auth/passkeys";
import { clearSpaceSelection } from "../../lib/query/rpc";
import { AuthPage, PasswordResetPage } from "./Auth";
import { CompanyInvitationPage } from "./CompanyInvitation";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray | { message: string }, ...values: unknown[]) =>
      "message" in strings
        ? strings.message
        : strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@rakazo/ui-web", () => ({
  Spinner: () => <svg aria-hidden />,
  FieldGroup: "div",
  Field: "div",
  FieldLabel: "label",
  InputRevealLabelsProvider: ({ children }: { children: ReactNode }) => children,
  Button: ({
    children,
    variant,
    size,
    ...props
  }: React.ComponentProps<"button"> & { variant?: string; size?: string }) => (
    <button data-variant={variant ?? "default"} data-size={size} {...props}>
      {children}
    </button>
  ),
  buttonVariants: () => "",
  SectionHeading: ({
    as: Tag = "h3",
    children,
    id,
  }: {
    as?: "h2" | "h3";
    children: ReactNode;
    id?: string;
  }) => <Tag id={id}>{children}</Tag>,
  Input: (props: React.ComponentProps<"input">) => <input {...props} />,
  InputOTP: ({
    maxLength,
    onChange,
    onComplete,
    children: _children,
    ...props
  }: Omit<React.ComponentProps<"input">, "onChange"> & {
    onChange: (value: string) => void;
    onComplete?: (value: string) => void;
  }) => (
    <input
      {...props}
      data-otp=""
      onChange={(event) => {
        onChange(event.target.value);
        if (event.target.value.length === maxLength) onComplete?.(event.target.value);
      }}
    />
  ),
  InputOTPGroup: () => null,
  InputOTPSlot: () => null,
  Tooltip: ({ children }: { children: ReactNode }) => children,
  TooltipTrigger: ({ render }: { render: ReactNode }) => render,
  TooltipContent: () => null,
  Label: ({ children, htmlFor, ...props }: React.ComponentProps<"label">) => (
    <label htmlFor={htmlFor} {...props}>
      {children}
    </label>
  ),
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
vi.mock("../../lib/auth/passkeys", async (importActual) => ({
  ...(await importActual<typeof Passkeys>()),
  usePasskeysSupported: vi.fn(() => false),
  conditionalPasskeyAvailable: vi.fn(async () => false),
}));
const v3 = import.meta.env.VITE_TORCHLING_V3 === "1";
const logo = v3 ? "/yansheng/torchling/torchling-logo.png" : "/yansheng/torchling-flame-v1.png";
const capabilities: AuthCapabilities = {
  passwordAuth: false,
  sso: { name: "Example", availability: "unavailable" },
  passwordReset: false,
  resetUrl: null,
};
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete window.rakazoDesktop;
  localStorage.clear();
  sessionStorage.clear();
});
async function render(mode: "in" | "up" | "forgot" = "in", entry = "/") {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[entry]}>
        <AuthPage mode={mode} />
      </MemoryRouter>,
    ),
  );
}
function LocationProbe() {
  return <span data-testid="location">{useLocation().pathname}</span>;
}
async function enter(input: Element | null, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function button(text: string) {
  return [...host.querySelectorAll("button")].find(
    (node) => node.textContent?.replace(/\s+/g, " ").trim() === text,
  )!;
}
async function submit() {
  await act(async () => {
    host.querySelector("form")!.requestSubmit();
  });
}
it.each(["in", "up", "forgot"] as const)(
  "shows progress without exposing a form while capabilities load on %s",
  async (mode) => {
    vi.mocked(fetchAuthCapabilities).mockReturnValue(new Promise(() => undefined));
    await render(mode);
    expect(host.querySelector("input")).toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      mode === "in" ? "正在打开炬灵登录页…" : "正在加载…",
    );
    expect(host.querySelector("form")).toBeNull();
  },
);
it.each(["in", "up"] as const)("offers SSO and hides credentials on %s", async (mode) => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(capabilities);
  await render(mode);
  expect(host.textContent).toContain("使用 Example 登录");
  expect(host.querySelector("input")).toBeNull();
  const sso = host.querySelector("button")!;
  expect(sso.dataset.variant).toBe("outline");
  expect(sso.className).toContain("w-full");
});
it("retries failed capabilities without exposing a password form", async () => {
  vi.mocked(fetchAuthCapabilities)
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(capabilities);
  await render();
  expect(host.textContent).toContain("暂时无法加载登录方式，请重试。");
  expect(host.querySelector("input")).toBeNull();
  const retry = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "重试",
  )!;
  await act(async () => retry.click());
  expect(fetchAuthCapabilities).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain("使用 Example 登录");
});
it.each(["in", "up"] as const)("offers providers before the email form on %s", async (mode) => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue({ ...capabilities, passwordAuth: true });
  await render(mode);
  const provider = button("使用 Example 登录");
  const emailChoice = button("使用邮箱");
  expect(host.querySelector('input[name="email"]')).toBeNull();
  expect(provider.dataset.variant).toBe("outline");
  expect(provider.className).toContain("w-full");
  expect(emailChoice.dataset.variant).toBe("outline");
  expect(emailChoice.className).toContain("w-full");
  expect(host.querySelector('img[alt="炬灵 Torchling"]')?.getAttribute("src")).toBe(logo);
  expect(
    provider.compareDocumentPosition(emailChoice) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  await act(async () => emailChoice.click());
  expect(host.querySelector('input[name="email"]')).not.toBeNull();
  expect(button("返回")).toBeDefined();
  await act(async () => button("返回").click());
  expect(host.querySelector('input[name="email"]')).toBeNull();
  expect(button("使用 Example 登录")).toBeDefined();
});

it("shows a configured provider beside the password form and hides the rest", async () => {
  const mark = { viewBox: "0 0 24 24", paths: [{ d: "M1 1h2v2H1z" }] };
  vi.mocked(fetchAuthCapabilities).mockResolvedValue({
    ...capabilities,
    passwordAuth: true,
    sso: null,
    providers: [
      { id: "google", name: "Google", presentation: { variant: "outline", mark } },
      { id: "apple", name: "Apple", presentation: { variant: "solid", mark } },
    ],
  });
  await render();
  expect(host.querySelector('input[name="email"]')).toBeNull();
  const google = button("使用 Google 登录");
  const apple = button("使用 Apple 登录");
  const emailChoice = button("使用邮箱");
  expect(google.dataset.variant).toBe("outline");
  expect(apple.dataset.variant).toBe("outline");
  expect(google.parentElement).toBe(apple.parentElement);
  expect(google.parentElement?.className).toContain("flex-col");
  expect(google.querySelector("svg")).not.toBeNull();
  expect(apple.querySelector("svg")).not.toBeNull();
  expect(emailChoice.dataset.variant).toBe("outline");
  expect(emailChoice.className).toContain("w-full");
  expect(host.querySelector("h1")?.textContent).toBe("炬灵 Torchling");
  expect(host.textContent).toContain("让智慧成为组织的力量");
  expect(host.querySelector('img[alt="炬灵 Torchling"]')?.getAttribute("src")).toBe(logo);
  await act(async () => google.click());
  expect(authClient.signIn.social).toHaveBeenCalledWith(
    expect.objectContaining({ provider: "google" }),
  );
  await act(async () => emailChoice.click());
  expect(host.querySelector('input[name="email"]')).not.toBeNull();
  vi.mocked(fetchAuthCapabilities).mockResolvedValue({
    ...capabilities,
    passwordAuth: true,
    sso: null,
    providers: [],
  });
  await render("up");
  expect(host.textContent).not.toContain("使用 ");
  expect(host.querySelector('input[name="email"]')).not.toBeNull();
});

it("keeps passkeys out of both Yansheng sign-in steps on supported browsers", async () => {
  vi.mocked(usePasskeysSupported).mockReturnValue(true);
  vi.mocked(fetchAuthCapabilities).mockResolvedValue({ ...capabilities, passwordAuth: true });
  await render();
  expect(button("使用通行密钥登录")).toBeUndefined();
  await act(async () => button("使用邮箱").click());
  expect(button("使用通行密钥登录")).toBeUndefined();
  expect(host.querySelector('input[autocomplete~="webauthn"]')).toBeNull();
  expect(authClient.signIn.passkey).not.toHaveBeenCalled();
});

it("hides SSO in password recovery", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue({ ...capabilities, passwordAuth: true });
  await render("forgot");
  expect(host.textContent).not.toContain("使用 Example 登录");
});

it("selects a non-redirecting SSO request on desktop", async () => {
  vi.spyOn(window, "open").mockReturnValue({ close: vi.fn() } as unknown as Window);
  window.rakazoDesktop = {} as NonNullable<Window["rakazoDesktop"]>;
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(capabilities);
  vi.mocked(authClient.signIn.social).mockResolvedValue({
    data: null,
    error: { message: "Unavailable", status: 503, statusText: "Unavailable" },
  });
  await render();
  const button = Array.from(host.querySelectorAll("button")).find((button) =>
    button.textContent?.includes("使用 "),
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
  expect(authClient.signIn.social).toHaveBeenCalledWith(
    expect.objectContaining({ provider: "oidc", disableRedirect: true }),
  );
});

it("lets the desktop app change its server from sign in", async () => {
  const change = vi.fn(async () => undefined);
  window.rakazoDesktop = { server: { change } } as unknown as NonNullable<Window["rakazoDesktop"]>;
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(capabilities);
  await render();
  const button = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === "更换服务器",
  )!;
  await act(async () => button.click());
  expect(change).toHaveBeenCalledOnce();
});

it("offers no server change in a browser", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(capabilities);
  await render();
  expect(host.textContent).not.toContain("更换服务器");
});

it("keeps SSO available for retry while an authorization request is pending", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(capabilities);
  vi.mocked(authClient.signIn.social).mockReturnValue(new Promise(() => undefined));
  await render();
  const button = Array.from(host.querySelectorAll("button")).find((button) =>
    button.textContent?.includes("使用 "),
  )!;
  await act(async () => button.click());
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
  expect(authClient.signIn.social).toHaveBeenCalledTimes(2);
});

const ssoOnly: AuthCapabilities = {
  ...capabilities,
  sso: { name: "Example", availability: "available" },
};

it("starts the only provider once, and waits for a click on the next visit", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(ssoOnly);
  await render("in", "/sign-in?next=%2Finvite%2Fabc");
  expect(authClient.signIn.social).toHaveBeenCalledOnce();
  expect(authClient.signIn.social).toHaveBeenCalledWith(
    expect.objectContaining({ provider: "oidc", callbackURL: "/invite/abc" }),
  );
  // Back from the provider lands here again and must not send the person straight back.
  await act(async () => root.unmount());
  root = createRoot(host);
  await render();
  expect(authClient.signIn.social).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("使用 Example 登录");
});

it("starts the only provider from sign-up, where a first visit lands", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(ssoOnly);
  await render("up", "/sign-up");
  expect(authClient.signIn.social).toHaveBeenCalledWith(
    expect.objectContaining({
      provider: "oidc",
      newUserCallbackURL: v3 ? "/w/messages" : "/onboarding",
    }),
  );
});

it("waits for a click after the provider returned an error", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(ssoOnly);
  await render("in", "/sign-in?error=");
  expect(authClient.signIn.social).not.toHaveBeenCalled();
});

it("waits for a click when storage cannot save that it started", async () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(ssoOnly);
  await render();
  expect(authClient.signIn.social).not.toHaveBeenCalled();
});

it("waits for a click on desktop, where sign-in opens a window", async () => {
  window.rakazoDesktop = {} as NonNullable<Window["rakazoDesktop"]>;
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(ssoOnly);
  await render();
  expect(authClient.signIn.social).not.toHaveBeenCalled();
});

const passwordOnly: AuthCapabilities = { ...capabilities, sso: null, passwordAuth: true };
const setup: AuthCapabilities = {
  ...passwordOnly,
  firstAccountSetup: true,
  registrationOpen: false,
};

it.each(["in", "up"] as const)(
  "explains first activation before showing credentials on %s",
  async (mode) => {
    vi.mocked(fetchAuthCapabilities).mockResolvedValue(setup);
    await render(mode, mode === "in" ? "/sign-in" : "/sign-up");
    const form = host.querySelector("form")!;
    expect(form.querySelector("h1")?.textContent).toBe("首次开通炬灵");
    expect(form.textContent).toContain(
      "请先在服务器上生成专属开通链接。链接只能用一次，15 分钟内有效。",
    );
    expect(form.textContent).toContain("打开链接，填写管理员邮箱，设置至少 16 位的密码。");
    expect(form.textContent).toContain("开通后，刷新本页即可登录。");
    expect(form.querySelector("input")).toBeNull();
    expect(form.querySelector("button[type=submit]")).toBeNull();
    const help = form.querySelector("a")!;
    expect(help.textContent).toBe("查看帮助中心");
    expect(help.href).toBe("https://www.torchling.com/explore/");
    expect(host.textContent).not.toMatch(/Rakazo|setup link/i);
  },
);

it("keeps the administrator password requirement visible and translates browser validation", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(setup);
  const post = vi.spyOn(globalThis, "fetch");
  await render("up", "/sign-up#setup=example");
  const email = host.querySelector<HTMLInputElement>("#setup-email")!;
  const password = host.querySelector<HTMLInputElement>("#setup-password")!;
  expect(email.labels?.[0]?.textContent).toBe("管理员邮箱");
  expect(email.placeholder).toBe("请输入管理员邮箱");
  expect(password.labels?.[0]?.textContent).toBe("设置密码（至少 16 位）");
  expect(password.placeholder).toBe("请输入密码");
  expect(password.minLength).toBe(16);
  expect(password.maxLength).toBe(128);
  expect(button("完成开通")).toBeDefined();
  await enter(email, "invalid");
  await submit();
  expect(email.validationMessage).toBe("请输入正确的邮箱地址。");
  expect(password.validationMessage).toBe("请输入密码。");
  await enter(email, "admin@example.test");
  await enter(password, "example-password");
  expect(email.validationMessage).toBe("");
  expect(password.validationMessage).toBe("");
  expect(post).not.toHaveBeenCalled();
});

it("removes a rejected setup link and offers help without exposing the token", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(setup);
  const post = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 403 }));
  await render("in", "/sign-in#setup=example");
  await enter(host.querySelector("#setup-email"), "admin@example.test");
  await enter(host.querySelector("#setup-password"), "example-password");
  await submit();
  expect(post).toHaveBeenCalledWith(
    "/api/auth/first-account",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({
        email: "admin@example.test",
        password: "example-password",
        token: "example",
      }),
    }),
  );
  expect(host.querySelector("[role=alert]")?.textContent).toBe(
    "开通链接无效或已过期。请核对管理员邮箱，再从服务器获取新链接。",
  );
  expect(host.querySelector("form a")?.getAttribute("href")).toBe(
    "https://www.torchling.com/explore/",
  );
  expect(host.querySelector("input")).toBeNull();
  expect(sessionStorage.getItem("rakazo.firstAccountSetupToken")).toBeNull();
  expect(host.textContent).not.toContain("example");
});

it.each([
  [400, "PASSWORD_COMPROMISED", "这个密码曾经泄露，请换一个密码。"],
  [400, "PASSWORD_TOO_SHORT", "密码至少需要 16 位。"],
  [400, "INVALID_EMAIL", "请输入正确的邮箱地址。"],
  [429, "", "正在处理其他开通请求，请稍后重试。"],
  [500, "", "开通失败，请核对管理员邮箱和密码后重试。"],
] as const)("keeps the setup form available on %s %s", async (status, code, text) => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(setup);
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ code, message: "Server error" }, { status }),
  );
  await render("up", "/sign-up#setup=example");
  await enter(host.querySelector("#setup-email"), "admin@example.test");
  await enter(host.querySelector("#setup-password"), "example-password");
  await submit();
  expect(host.querySelector("[role=alert]")?.textContent).toBe(text);
  expect(button("完成开通").disabled).toBe(false);
});

it.each([
  ["INVALID_EMAIL_OR_PASSWORD", "邮箱或密码不正确，请检查后重试。"],
  ["ACCOUNT_DEACTIVATED", "账号已停用，请联系管理员。"],
  ["UNKNOWN", "登录失败，请稍后重试。"],
] as const)("never shows upstream error text on sign-in for %s", async (code, text) => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(passwordOnly);
  vi.mocked(authClient.signIn.email).mockResolvedValue({
    data: null,
    error: { code, message: "Invalid email or password", status: 401, statusText: "" },
  } as never);
  await render("in", "/sign-in");
  expect(host.textContent).not.toContain("Rakazo");
  await enter(host.querySelector("#email"), "person@example.test");
  await enter(host.querySelector("#current-password"), "example-password");
  await submit();
  expect(host.querySelector("[role=alert]")?.textContent).toBe(text);
});

it("explains the normal registration minimum and keeps registration errors in Chinese", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(passwordOnly);
  vi.mocked(authClient.signUp.email).mockResolvedValue({
    data: null,
    error: {
      code: "REGISTRATION_CLOSED",
      message: "Registration is closed",
      status: 400,
      statusText: "",
    },
  } as never);
  await render("up", "/sign-up");
  expect(host.querySelector("h1")?.textContent).toBe("注册炬灵账号");
  expect(host.querySelector("#name")?.getAttribute("placeholder")).toBe("请输入姓名（选填）");
  expect(host.querySelector("#new-password")?.getAttribute("minlength")).toBe("8");
  expect(host.querySelector("#new-password")?.getAttribute("placeholder")).toContain("至少 8 位");
  await enter(host.querySelector("#email"), "person@example.test");
  await enter(host.querySelector("#new-password"), "example-password");
  await submit();
  expect(host.querySelector("[role=alert]")?.textContent).toBe("暂不开放注册，请联系管理员。");
});

it("explains expired password links and keeps submission disabled without a token", async () => {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/reset-password?error=invalid"]}>
        <PasswordResetPage />
      </MemoryRouter>,
    ),
  );
  expect(host.querySelector("[role=alert]")?.textContent).toBe(
    "重置密码的链接无效或已过期，请重新申请。",
  );
  expect(button("重置密码").disabled).toBe(true);
});

it("explains a mismatched password confirmation before sending a reset", async () => {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/reset-password?token=example"]}>
        <PasswordResetPage />
      </MemoryRouter>,
    ),
  );
  await enter(host.querySelector("#new-password"), "example-password");
  await enter(host.querySelector("#confirm-password"), "different-password");
  await submit();
  expect(host.querySelector("[role=alert]")?.textContent).toBe(
    "两次输入的密码不一致，请重新输入。",
  );
  expect(authClient.resetPassword).not.toHaveBeenCalled();
});

const codeCapabilities: AuthCapabilities = {
  ...capabilities,
  sso: null,
  passwordAuth: true,
  emailCode: true,
};

it("signs in with an emailed code when the password is blank", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(codeCapabilities);
  vi.mocked(authClient.emailOtp.sendVerificationOtp).mockResolvedValue({
    data: { success: true },
    error: null,
  } as never);
  vi.mocked(authClient.signIn.emailOtp).mockResolvedValue({ data: {}, error: null } as never);
  await render();
  await enter(host.querySelector('input[name="email"]'), " person@example.com ");
  expect(host.querySelector('button[type="submit"]')!.textContent).toBe("获取验证码");
  await submit();
  expect(authClient.emailOtp.sendVerificationOtp).toHaveBeenCalledWith({
    email: "person@example.com",
    type: "sign-in",
  });
  expect(host.querySelector("h1")!.textContent).toBe("请输入邮箱验证码");
  const code = host.querySelector('input[aria-label="邮箱验证码"]')!;
  expect(code.getAttribute("autocomplete")).toBe("one-time-code");
  await enter(code, "123456");
  expect(authClient.signIn.emailOtp).toHaveBeenCalledWith({
    email: "person@example.com",
    otp: "123456",
    name: undefined,
  });
  // The session refetch moves a signed-in user on; until then the form stays busy.
  expect(clearSpaceSelection).toHaveBeenCalled();
  expect(button("处理中…").disabled).toBe(true);
});

it("keeps an invite as the destination when switching to sign-in", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(codeCapabilities);
  await render("up", `/?next=${encodeURIComponent("/invite/token-1")}`);
  expect(host.querySelector('a[href^="/sign-in"]')?.getAttribute("href")).toBe(
    "/sign-in?next=%2Finvite%2Ftoken-1",
  );
});

it("names a new account and keeps the email when going back from the code", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(codeCapabilities);
  vi.mocked(authClient.emailOtp.sendVerificationOtp).mockResolvedValue({
    data: { success: true },
    error: null,
  } as never);
  vi.mocked(authClient.signIn.emailOtp)
    .mockResolvedValueOnce({
      data: null,
      error: { code: "INVALID_OTP", message: "Invalid OTP", status: 400, statusText: "" },
    } as never)
    .mockResolvedValueOnce({ data: {}, error: null } as never);
  await render("up");
  await enter(host.querySelector('input[name="name"]'), "Ada");
  await enter(host.querySelector('input[name="email"]'), "ada@example.com");
  await submit();
  await enter(host.querySelector('input[aria-label="邮箱验证码"]'), "111111");
  expect(host.querySelector('[role="alert"]')!.textContent).toBe("验证码不正确，请重新输入。");
  await act(async () => button("返回").click());
  expect(host.querySelector<HTMLInputElement>('input[name="email"]')!.value).toBe(
    "ada@example.com",
  );
  await submit();
  expect(authClient.emailOtp.sendVerificationOtp).toHaveBeenCalledTimes(2);
  await enter(host.querySelector('input[aria-label="邮箱验证码"]'), "222222");
  expect(authClient.signIn.emailOtp).toHaveBeenLastCalledWith({
    email: "ada@example.com",
    otp: "222222",
    name: "Ada",
  });
  // The session refetch moves a signed-in user on; until then the form stays busy.
  expect(clearSpaceSelection).toHaveBeenCalled();
  expect(button("处理中…").disabled).toBe(true);
});

it("sends the code on the first Continue but never submits an unfinished code", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(codeCapabilities);
  vi.mocked(authClient.emailOtp.sendVerificationOtp).mockResolvedValue({
    data: { success: true },
    error: null,
  } as never);
  await render();
  await enter(host.querySelector('input[name="email"]'), "person@example.com");
  expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false);
  await submit();
  expect(authClient.emailOtp.sendVerificationOtp).toHaveBeenCalledTimes(1);
  const continueButton = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  expect(continueButton.disabled).toBe(true);
  await submit();
  await enter(host.querySelector('input[aria-label="邮箱验证码"]'), "12345");
  expect(continueButton.disabled).toBe(true);
  await submit();
  expect(authClient.signIn.emailOtp).not.toHaveBeenCalled();
  expect(authClient.emailOtp.sendVerificationOtp).toHaveBeenCalledTimes(1);
});

it("signs in with a typed password and emails a code when it is blank", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(codeCapabilities);
  vi.mocked(authClient.signIn.email).mockResolvedValue({ data: {}, error: null } as never);
  await render();
  const password = host.querySelector<HTMLInputElement>('input[type="password"]')!;
  expect(password.required).toBe(false);
  expect(host.querySelector('button[type="submit"]')!.textContent).toBe("获取验证码");
  expect(host.textContent).not.toContain("使用密码");
  await enter(host.querySelector('input[name="email"]'), "person@example.com");
  await enter(password, "example-password");
  expect(host.querySelector('button[type="submit"]')!.textContent).toBe("登录");
  await submit();
  expect(authClient.signIn.email).toHaveBeenCalledWith({
    email: "person@example.com",
    password: "example-password",
  });
  expect(authClient.emailOtp.sendVerificationOtp).not.toHaveBeenCalled();
});

it("leaves the password form unchanged without email codes", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue({ ...codeCapabilities, emailCode: false });
  await render();
  expect(host.querySelector('input[type="password"]')).not.toBeNull();
  expect(host.querySelector<HTMLInputElement>('input[type="password"]')!.required).toBe(true);
  expect(host.querySelector('button[type="submit"]')!.textContent).toBe("登录");
});

it.each(["in", "up"] as const)(
  "signs in to a demo server's shared account in one click on %s",
  async (mode) => {
    const demoAccount = { email: "demo@example.com", password: "demo-password" };
    vi.mocked(fetchAuthCapabilities).mockResolvedValue({ ...codeCapabilities, demoAccount });
    vi.mocked(authClient.signIn.email).mockResolvedValue({ data: {}, error: null } as never);
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={["/sign-up"]}>
          <AuthPage mode={mode} />
          <LocationProbe />
        </MemoryRouter>,
      ),
    );
    await act(async () => button("使用演示账号登录").click());
    expect(authClient.signIn.email).toHaveBeenCalledWith(demoAccount);
    expect(host.querySelector("[data-testid=location]")!.textContent).toBe(
      mode === "up" ? "/sign-in" : "/sign-up",
    );
  },
);

it("offers no demo sign-in on other servers", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(codeCapabilities);
  await render();
  expect(button("使用演示账号登录")).toBeUndefined();
});

async function renderInvitation(response: Response) {
  const fetcher = vi.fn().mockResolvedValueOnce(response);
  vi.stubGlobal("fetch", fetcher);
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/join/synthetic"]}>
        <Routes>
          <Route path="/join/:invitationId" element={<CompanyInvitationPage />} />
          <Route path="/sign-in" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  return fetcher;
}
it("submits a masked company invitation before attempting password login", async () => {
  const fetcher = await renderInvitation(
    Response.json({
      valid: true,
      organizationName: "示例＊＊公司",
      maskedEmail: "m***@qa.example.invalid",
    }),
  );
  expect(host.textContent).toContain("m***@qa.example.invalid");
  expect(host.querySelector('a[href="/sign-in?next=%2Fjoin%2Fsynthetic"]')).toBeTruthy();
  const password = crypto.randomUUID().slice(0, 13);
  const email = "member@qa.example.invalid";
  await enter(host.querySelector("[name=email]"), email);
  await enter(host.querySelector("[name=name]"), "测试用户");
  const input = host.querySelector<HTMLInputElement>("[name=password]")!;
  expect([input.minLength, input.maxLength]).toEqual([8, 128]);
  await enter(input, password);
  fetcher.mockResolvedValueOnce(
    Response.json({ code: "INVITATION_EMAIL_MISMATCH", message: "untrusted" }, { status: 403 }),
  );
  await submit();
  expect(host.textContent).toContain("邮箱与受邀地址不一致");
  expect(host.textContent).not.toContain("untrusted");
  expect(authClient.signIn.email).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(Response.json({ ok: true }));
  vi.mocked(authClient.signIn.email).mockRejectedValueOnce(new Error());
  await submit();
  expect(fetcher).toHaveBeenLastCalledWith(
    "/api/auth/invitation/accept-signup",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ invitationId: "synthetic", email, name: "测试用户", password }),
    }),
  );
  expect(authClient.signIn.email).toHaveBeenCalledWith({ email, password });
  expect(authClient.signUp.email).not.toHaveBeenCalled();
  expect(host.textContent).toContain("已加入企业");
  expect(host.querySelector("input")).toBeNull();
});
it("offers no signup form for expired invitations", async () => {
  await renderInvitation(Response.json({ code: "INVITATION_EXPIRED" }, { status: 410 }));
  expect(host.textContent).toContain("邀请已过期");
  expect(host.querySelector("input")).toBeNull();
});
it("preserves sign-in on deployments without invitation signup", async () => {
  await renderInvitation(new Response(null, { status: 404 }));
  expect(host.querySelector("[data-testid=location]")?.textContent).toBe("/sign-in");
});

it("renders the five equal cross-links on sign-in with current-page state and unaffected form submission", async () => {
  vi.mocked(fetchAuthCapabilities).mockResolvedValue(passwordOnly);
  vi.mocked(authClient.signIn.email).mockResolvedValue({ data: {}, error: null } as never);
  await render("in", "/sign-in");

  const nav = host.querySelector<HTMLElement>('nav[data-testid="sign-in-cross-links"]');
  expect(nav).not.toBeNull();
  expect(host.querySelector("form")?.contains(nav!)).toBe(false);

  const items = [...nav!.querySelectorAll("li")];
  expect(items.map((item) => item.textContent?.trim())).toEqual([
    "炬灵主页",
    "进入炬灵",
    "进入炬联",
    "了解炬灵",
    "公开文档",
  ]);

  const links = [...nav!.querySelectorAll("a")];
  expect(
    links.map((anchor) => ({
      label: anchor.textContent?.trim(),
      href: anchor.getAttribute("href"),
      target: anchor.getAttribute("target"),
      rel: anchor.getAttribute("rel"),
    })),
  ).toEqual([
    {
      label: "炬灵主页",
      href: "https://www.torchling.com/",
      target: "_blank",
      rel: "noopener noreferrer",
    },
    {
      label: "进入炬联",
      href: "https://link.torchling.com/",
      target: "_blank",
      rel: "noopener noreferrer",
    },
    {
      label: "了解炬灵",
      href: "https://www.torchling.com/explore/",
      target: "_blank",
      rel: "noopener noreferrer",
    },
    {
      label: "公开文档",
      href: "https://www.torchling.com/docs/",
      target: "_blank",
      rel: "noopener noreferrer",
    },
  ]);

  const current = nav!.querySelector<HTMLElement>('[aria-current="page"]');
  expect(current).not.toBeNull();
  expect(current!.tagName).toBe("SPAN");
  expect(current!.textContent?.trim()).toBe("进入炬灵");
  expect(current!.getAttribute("href")).toBeNull();

  const emailInput = host.querySelector<HTMLInputElement>("#email")!;
  const passwordInput = host.querySelector<HTMLInputElement>("#current-password")!;
  await enter(emailInput, "person@example.test");
  await enter(passwordInput, "example-password");
  await act(async () => current!.click());
  expect(emailInput.value).toBe("person@example.test");
  expect(passwordInput.value).toBe("example-password");

  await submit();
  expect(authClient.signIn.email).toHaveBeenCalledWith({
    email: "person@example.test",
    password: "example-password",
  });
  expect(clearSpaceSelection).toHaveBeenCalled();
});

it.each(["up", "forgot"] as const)(
  "omits the sign-in current-page cross-links bar on %s",
  async (mode) => {
    vi.mocked(fetchAuthCapabilities).mockResolvedValue(passwordOnly);
    await render(mode, mode === "up" ? "/sign-up" : "/forgot-password");
    expect(host.querySelector('nav[data-testid="sign-in-cross-links"]')).toBeNull();
  },
);
