import { torchlingServiceLinks } from "../lib/torchling-service-links";

export function TorchlingHomePage() {
  return (
    <main className="torchling-promo" lang="zh-CN">
      <link rel="stylesheet" href="/yansheng/torchling/landing.css" />
      <section className="hero" aria-labelledby="hero-title">
        <header className="masthead">
          <span className="wordmark">
            炬灵 <span lang="en">Torchling</span><small> - 让智慧成为组织的力量</small>
          </span>

        </header>
        <div className="hero-content">
          <div className="hero-mark" aria-hidden="true">
            <img
              src="/yansheng/torchling/torchling-mascot.png"
              width="1254"
              height="1254"
              fetchPriority="high"
              alt=""
            />
          </div>
          <h1 id="hero-title"><span>面向智能体时代的</span><span>新型组织基础设施</span></h1>
          <p className="hero-values">AI 数字员工组织平台</p>

          <nav className="hero-actions" aria-label="项目入口">
            <a className="hero-button action-primary" href={torchlingServiceLinks.signIn}>
              进入炬灵
            </a>
            <a className="hero-button action-github" href={torchlingServiceLinks.explore}>
              了解炬灵
            </a>
            <a
              className="hero-button action-github"
              href="https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-"
            >
              <img src="/yansheng/torchling/github.svg" width="28" height="28" alt="" />
              GitHub
            </a>
          </nav>
          <p className="signature brand-belief">
            让个人和企业拥有自己的 AI 员工团队，自主组建、分配岗位、配置技能、连接工具，让多个 AI 员工像真实团队一样协同工作。
          </p>
        </div>
      </section>
    </main>
  );
}
