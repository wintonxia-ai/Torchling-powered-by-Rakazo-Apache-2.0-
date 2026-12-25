import { Button } from "@rakazo/ui-web";
import { Building2, Moon, ShieldCheck, Sparkles, Sun } from "lucide-react";
import { useState } from "react";
import { torchlingV3 } from "../../lib/auth/sign-in-next";
import type { ResolvedAppearance } from "../../lib/preferences/ui-appearance";
import {
  getUiAppearancePreference,
  readSystemAppearance,
  setUiAppearance,
} from "../../lib/preferences/ui-appearance";
import "./sign-in.css";

export const TORCHLING_BRAND_NAME = "Torchling 炬灵";
export const TORCHLING_BRAND_SLOGAN = "让每个人、每家企业，都能拥有自己的 AI 组织";
export const TORCHLING_BRAND_SUBTITLE = "开源、私有化、可持续进化的 AI 组织基础设施";

export const TORCHLING_SIGN_IN_HIGHLIGHTS = [
  {
    id: "private-org",
    title: "企业私有化 AI 组织",
    description: "按空间、岗位与规范协同人类同事与多智能体。",
    Icon: Building2,
  },
  {
    id: "evolving-skills",
    title: "可持续进化能力体系",
    description: "官方技能、示教沉淀与托管云电脑按需调度。",
    Icon: Sparkles,
  },
  {
    id: "open-sovereign",
    title: "开源可控、数据自主",
    description: "Apache-2.0 开源架构，支持企业内网独立部署。",
    Icon: ShieldCheck,
  },
] as const;

export function torchlingFlameIconSrc() {
  return torchlingV3
    ? "/yansheng/torchling/torchling-logo.png"
    : "/yansheng/torchling-flame-v1.png";
}

function resolveCurrentTheme(): ResolvedAppearance {
  if (typeof document !== "undefined") {
    const active = document.documentElement.dataset.theme;
    if (active === "light" || active === "dark") return active;
  }
  const preference = getUiAppearancePreference();
  if (preference === "light" || preference === "dark") return preference;
  return readSystemAppearance();
}

export function PublicAppearance({ variant = "default" }: { variant?: "default" | "signin" }) {
  const [theme, setTheme] = useState<ResolvedAppearance>(resolveCurrentTheme);

  function toggleTheme() {
    const active = resolveCurrentTheme();
    const next: ResolvedAppearance = active === "light" ? "dark" : "light";
    const applied = setUiAppearance(next);
    setTheme(applied);
  }

  if (variant === "signin") {
    const isLight = theme === "light";
    return (
      <button
        type="button"
        data-testid="sign-in-theme-toggle"
        data-theme-state={theme}
        aria-label={isLight ? "切换到夜间模式" : "切换到日间模式"}
        aria-pressed={isLight}
        title={isLight ? "切换到夜间模式" : "切换到日间模式"}
        className="app-no-drag torch-signin-theme-toggle"
        onClick={toggleTheme}
      >
        {isLight ? <Moon aria-hidden="true" /> : <Sun aria-hidden="true" />}
      </button>
    );
  }

  return (
    <Button
      type="button"
      variant="floating"
      size="icon-lg"
      className="app-no-drag rounded-full text-foreground focus-visible:ring-2 focus-visible:ring-tone-jade"
      onClick={toggleTheme}
    >
      <Sun className="hidden dark:block" aria-hidden="true" />
      <Moon className="dark:hidden" aria-hidden="true" />
      <span className="sr-only dark:hidden">切换到深色</span>
      <span className="sr-only hidden dark:block">切换到浅色</span>
    </Button>
  );
}

export function PublicLandscape({ fullBleed = false }: { fullBleed?: boolean }) {
  if (fullBleed) {
    return (
      <div aria-hidden="true" data-testid="sign-in-landscape" className="torch-signin-backdrop">
        <img
          src="/yansheng/torchling/torchling-landscape.webp"
          alt=""
          className="torch-signin-backdrop-img"
        />
        <div className="torch-signin-backdrop-veil" />
      </div>
    );
  }

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <img
        src="/yansheng/torchling/torchling-landscape.webp"
        alt=""
        className="size-full object-cover opacity-20 dark:opacity-70"
      />
      <div className="absolute inset-0 bg-linear-to-b from-background/30 via-background/20 to-background/90" />
    </div>
  );
}

export function AuthBrandHeader() {
  return (
    <header className="torch-signin-brand" lang="zh-CN" data-testid="sign-in-brand">
      <div className="torch-signin-brand-row">
        <img
          src={torchlingFlameIconSrc()}
          alt=""
          width={56}
          height={56}
          className="torch-signin-brand-icon"
          data-testid="sign-in-brand-flame"
        />
        <span className="torch-signin-brand-name">{TORCHLING_BRAND_NAME}</span>
      </div>
      <p className="torch-signin-brand-slogan">{TORCHLING_BRAND_SLOGAN}</p>
      <p className="torch-signin-brand-subtitle">{TORCHLING_BRAND_SUBTITLE}</p>
    </header>
  );
}

export function AuthBrandHighlights() {
  return (
    <ul
      className="torch-signin-highlights"
      lang="zh-CN"
      aria-label="核心能力简介"
      data-testid="sign-in-highlights"
    >
      {TORCHLING_SIGN_IN_HIGHLIGHTS.map(({ id, title, description, Icon }) => (
        <li key={id} className="torch-signin-highlight-item" data-highlight-id={id}>
          <span className="torch-signin-highlight-icon" aria-hidden="true">
            <Icon />
          </span>
          <div className="torch-signin-highlight-copy">
            <strong className="torch-signin-highlight-title">{title}</strong>
            <p className="torch-signin-highlight-desc">{description}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function AuthBrand() {
  return (
    <>
      <AuthBrandHeader />
      <AuthBrandHighlights />
    </>
  );
}
