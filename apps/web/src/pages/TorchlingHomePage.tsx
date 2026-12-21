import { buttonVariants } from "@rakazo/ui-web";
import { Link } from "react-router-dom";
import { torchlingServiceLinks } from "../lib/torchling-service-links";
import { PublicAppearance, PublicLandscape } from "./auth/PublicBrand";

export function TorchlingHomePage() {
  return (
    <main
      className="torchling-promo torch-viewport relative isolate h-full overflow-y-auto"
      lang="zh-CN"
    >
      <section className="relative isolate flex min-h-full flex-col" aria-labelledby="hero-title">
        <PublicLandscape />
        <header className="flex items-center justify-between gap-4 px-5 pt-5 md:px-12 md:pt-7">
          <span className="flex items-center gap-2 text-heading3 font-semibold">
            <img width={38} height={38} src="/yansheng/torchling/torchling-logo.png" alt="" />
            炬灵 <span lang="en">Torchling</span>
            <small className="hidden border-s ps-3 text-body font-normal text-muted-foreground sm:inline">
              让智慧成为组织的力量
            </small>
          </span>

          <PublicAppearance />
        </header>
        <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center gap-5 px-5 py-8 text-center">
          <div
            className="relative w-[min(44svh,70vw)] max-w-md before:absolute before:inset-1/4 before:-z-10 before:rounded-full before:bg-tone-gold/20 before:blur-3xl"
            aria-hidden="true"
          >
            <img
              src="/yansheng/torchling/torchling-mascot.png"
              width="1254"
              height="1254"
              fetchPriority="high"
              alt=""
            />
          </div>
          <div className="text-display font-semibold tracking-tight [&_span]:inline-block">
            <h1 id="hero-title">
              <span>面向智能体时代的</span>
              <span>新型组织基础设施</span>
            </h1>
          </div>
          <p className="text-heading2 font-medium text-tone-gold">AI 数字员工组织平台</p>

          <nav className="grid w-full max-w-sm grid-cols-2 gap-3" aria-label="项目入口">
            <Link
              className={buttonVariants({ size: "xl", className: "torch-btn-gold" })}
              to="/sign-in"
            >
              进入炬灵
            </Link>
            <a
              className={buttonVariants({ variant: "floating", size: "xl" })}
              href={torchlingServiceLinks.explore}
            >
              了解炬灵
            </a>
            <a
              className={buttonVariants({
                variant: "ghost",
                size: "sm",
                className: "col-span-2 justify-self-center",
              })}
              href="https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-"
            >
              <img
                src="/yansheng/torchling/github.svg"
                width="16"
                height="16"
                className="dark:invert"
                alt=""
              />
              GitHub
            </a>
          </nav>
          <p className="max-w-2xl text-balance text-body leading-relaxed text-foreground/85">
            让个人和企业拥有自己的 AI 员工团队，自主组建、分配岗位、配置技能、连接工具，让多个 AI
            员工像真实团队一样协同工作。
          </p>
        </div>
      </section>
    </main>
  );
}
