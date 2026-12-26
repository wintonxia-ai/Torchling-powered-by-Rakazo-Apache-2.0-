# Torchling 炬灵

[English](./README.md) | [简体中文](./README.zh-CN.md)

[![官方网站](https://img.shields.io/badge/官方网站-www.torchling.com-0f2d38?labelColor=black&style=for-the-badge)](https://www.torchling.com)
[![产品文档](https://img.shields.io/badge/产品文档-www.torchling.com%2Fdocs-9c5010?labelColor=black&style=for-the-badge)](https://www.torchling.com/docs/)
[![GitHub stars](https://img.shields.io/github/stars/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-?labelColor=black&style=for-the-badge&color=d97706)](https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-/stargazers)
[![开源许可](https://img.shields.io/badge/License-Apache%202.0-1c5b50?labelColor=black&style=for-the-badge)](./LICENSE)
[![私有化部署](https://img.shields.io/badge/部署形态-全栈私有化-1d2b29?labelColor=black&style=for-the-badge)](./docs/public/self-hosting-security.md)

![Torchling 炬灵 —— 开源、私有化、可持续进化的 AI 组织基础设施](./docs/public/assets/torchling-hero-zh.png)

**Torchling 炬灵 —— 开源、私有化、可持续进化的 AI 组织基础设施。**

**让每个人、每家企业，都能拥有自己的 AI 组织。**

Torchling 炬灵面向希望建设自有 AI 组织的个人与企业。系统以工作空间划分权限边界，以岗位职责、企业规范、技能体系与工作流规范多角色 AI 成员的分工协作，并在私有化可控环境中提供托管云电脑、本机执行节点、双轨协同文档与审计追踪，使多个 AI 成员按真实组织方式长期运行与持续进化。

访问 [炬灵官方网站](https://www.torchling.com)、进入 [在线工作台](https://torchling.com/sign-in)，或查阅 [产品文档中心](https://www.torchling.com/docs/)。逐步操作见 [14 章图解操作手册](https://www.torchling.com/docs/manual.html)。

---

## 四大核心支柱

| 支柱 | 核心能力说明 |
| --- | --- |
| **统一组织** | 建立「我的私人空间 / 项目公共空间 / 企业公共空间」三大实线硬隔离舱与私人 AI 组织虚线共享子区，落实三类 Bot 身份管理基线与「群与视频会议同构」多人房间，支持真物理多会话工作台、LiveKit AI 在线会议室、原生邮件、日程与双轨实时协同文档。 |
| **组织能力** | 落地人机统一纯净五要素（岗位职责 × 目标 × 任务 × 工作流 × 技能）与三标签任务中心，搭配「官方 / 企业 / 自建 / Bot 自训练」四栏四层技能治理与 0 槽开箱基础联网搜索（`web_search`）、本地中文向量检索（`bge-small-zh-v1.5`）、MCP 接入与加密保管库。 |
| **组织进化** | 坚持第一阶段「只评 Bot 不评人」原则，进化提案集成六维评价摘要与合规/权限/安全独立一票否决红绿灯（等待人类决策公平免责不扣分），配合红蓝双轨进化组织 6 步复测、主动互动三道防骚扰刹车与用户暂停/解散主权。 |
| **开放执行** | 提供容器化**托管云电脑**（闲置自动休眠）、**本机电脑受控节点（CLI）**与**纯聊天安全保险箱表单（`request_secret`）**，并开放基于 Ed25519 签名的对外公共 AI 组织与项目公共 Bot 物理隔离集成接口。 |

---

## 已上线核心能力

- **三大实线硬隔离舱 × 私人 AI 组织虚线子区**：在 `/w/space` 落地我的私人空间、项目公共空间、企业公共空间三大实线硬隔离舱（应用层细粒度 RBAC + PostgreSQL `FORCE RLS` 双重防护，项目微盘严格阻断非成员访问）；私人 AI 组织（含个人进化组织）以虚线协作子区与用户私人空间共享文档与信息流，并保留微盘、看板、知识库记忆与预算四页签。
- **三类 Bot 身份管理基线与同构多人房间**：严格执行「一人一个对外 AI 身份，企业独立拥有公共 AI 身份，内部 AI 执行者按需配置」原则（个人唯一对外身份限 1 名并支持「先解绑再绑定」轻入口，企业/项目公共 Bot 归属企业且离职可换责任人，内部私人 Bot 默认无独立邮箱且通讯录不可见），通讯录与建群白名单零泄露普通私人副 Bot 与内部组织席位；消息页净化默认空群，「群与视频会议同构」多人房间与按需「圆桌讨论」全面上线。
- **真物理多会话工作台与纯净五要素任务中心**：支持 `Home 主聊天 + 任意并行专题标签页`（覆盖个人主 Bot、AI 组织席位与项目助手，跨账号 403/404 隔离）；零散备忘与正式任务合二为一、取消繁重手填表单，任务中心收口为「任务列表 / 目标 / 会议」三标签页，个人轻量任务一键勾选直结，工作台右侧栏支持「在途任务」原地展开核对，配套可视化工作流编辑器、`/` 快捷指令、长对话压缩与 `Ctrl+L` 划词引用。
- **四栏四层技能体系、去串行组织拓扑与 0 槽开箱联网搜索**：实行「官方 / 企业 / 自建 / Bot 自训练」四栏来源 × 四层挂载治理（5 项核心多 Bot 组织技能 0 槽成套加载、22 项内置单助手自由选配 5 槽内原子换装）；AI 组织完成去串行拓扑重组并内置主助手建组反膨胀分诊；**工具能力开关已正式移出方法论 5 槽**，内置国内免配密钥基础联网搜索（`web_search`）与 LiveKit 在线会议室开箱可用、不占 5 槽。
- **第一阶段 Bot 六维评价进化与主动互动三道防骚扰刹车**：严格遵循「只评 Bot 不评人」，进化提案集成岗位履职、目标达成、任务质量、主动性、协作能力、资源效率六维摘要及合规/权限/安全独立一票否决红绿灯（「等待人类决策公平免责不扣分」），经进化组织 6 步复测并由人类拍板生效。主动提醒实行三道硬刹车（夜间 `22:00–08:00` 与周末静默勿扰、单 Bot 每日主动触达日限 2 次 + 月预算闸、跨 Bot 互发 `MAX_HOPS=10`），支持 `08:30 / 18:30` 单出口早晚报与 `/w/settings` 控制面，仅私人自有 Bot 可按需开启每日巡检（公共/项目 Bot API 与界面双重锁死）。
- **LiveKit AI 在线会议室与双轨实时协同办公**：正式上线基于开源 LiveKit 的实时 AI 在线会议室；同步提供原生 `.torchdoc`（TipTap + Yjs，断网重连合并）与独立文档域原版 ONLYOFFICE Docs CE 10.0.0（`.docx` / `.xlsx` / `.pptx` 多人共编）、七路安全轻预览（`.dxf` CAD、`.obj`/`.glb` 3D、`.eml`、PDF、表格与文档）。
- **托管云电脑、本机节点与纯聊天安全保险箱表单**：容器化托管云电脑支持闲置自动休眠，本机通过 Torchling CLI（Windows x64，支持 Codex / 小米 MiMo / DSH / Cursor）受控接入；对话需录入凭证时支持**纯聊天直弹中文安全保险箱表单（`request_secret`）**，明文永不进聊天记录且项目 Bot 100% 禁挂，结合加密保管库盲填、TOTP 与人机接管护航高敏操作。
- **企业统一云模型池、本地检索语音与 TorchLink 炬联**：集中接入主流云模型渠道并设置月度人民币（RMB）预算硬顶与透明对账；中文向量检索（`bge-small-zh-v1.5`）与语音 STT/TTS 全程本地运行不出企业。开源（Apache-2.0）企业 Bot 身份与邮件平台 **TorchLink 炬联** 支持独立运行（[https://link.torchling.com/](https://link.torchling.com/)）、经 [GitHub 公开仓](https://github.com/wintonxia-ai/TorchLink) 私有部署，或通过 `@torchlink/torchling-mount` 纯 React 嵌入炬灵。详见 [docs/public/torchlink.md](./docs/public/torchlink.md)。

---

## 产品界面实览

<table>
<tr>
<td width="50%" valign="top">

### 统一 Bot 档案与多维度权限配置

在一处集中管理 AI 成员的空间归属、岗位规范、基础人设、技能列表、工作流、应用权限、记忆与电脑绑定，职责与边界清晰可核查。

<img src="./docs/public/screenshots/01-bot-profile.png" alt="炬灵统一 Bot 详情配置界面" width="100%">

</td>
<td width="50%" valign="top">

### 四栏技能中心（官方 / 企业 / 自建 / Bot 自训练）

按「官方技能 / 企业技能 / 自建技能 / Bot 自训练」四栏清晰分类，涵盖汇报沟通、组织治理、办公写作、调研分析以及研发/设计/测试/企业规范与自建扩展。

<img src="./docs/public/screenshots/02-skills-governance.png" alt="炬灵技能中心界面" width="100%">

</td>
</tr>
<tr>
<td width="50%" valign="top">

### AI 组织模板与多角色编组

按研发、运营、交付、财务合规等标准模板或自定义纲领快速组建多角色 AI 组织，并通过红蓝进化机制持续校验与改进。

<img src="./docs/public/screenshots/03-ai-organizations.png" alt="炬灵 AI 组织模板界面" width="100%">

</td>
<td width="50%" valign="top">

### 空间微盘与双轨协同文档

按空间隔离管理业务文件，支持在线表格与文档实时协同编辑、版本留痕及 CAD / 3D / 邮件 / PDF 多格式轻量预览。

<img src="./docs/public/screenshots/04-workspace-docs.png" alt="炬灵空间微盘与表格在线协同编辑" width="100%">

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 企业统一云模型池与月度人民币预算硬顶

统一配置阿里云百炼、火山引擎方舟、小米 MiMo、DeepSeek 及 OpenAI 兼容渠道，按角色顺位调度并设定月度人民币支出硬上限。

<img src="./docs/public/screenshots/05-enterprise-models.png" alt="炬灵企业云模型管理与月度人民币预算硬顶" width="100%">

</td>
<td width="50%" valign="top">

### 透明用量核算与账单快照

按成员与模型维度统计调用次数、Token 与人民币费用估算快照，国产模型按官方人民币单价直接核算。

<img src="./docs/public/screenshots/06-enterprise-usage.png" alt="炬灵企业用量统计与账单快照" width="100%">

</td>
</tr>
</table>

---

## 快速开始

### 1. 在线入口与图解手册

- **官方网站**：[www.torchling.com](https://www.torchling.com)
- **在线工作台**：[torchling.com/sign-in](https://torchling.com/sign-in)
- **产品文档中心**：[www.torchling.com/docs/](https://www.torchling.com/docs/)
- **14 章图解操作手册**：[www.torchling.com/docs/manual.html](https://www.torchling.com/docs/manual.html)

### 2. 下载并接入本机执行节点（Torchling CLI）

将本机电脑作为受控执行节点绑定至炬灵（支持 Codex / 小米 MiMo / DSH / Cursor，需 Node.js 24+）：

- **Windows x64 正式包（v3.0.7）**：[torchling-cli-v3.0.7-win-x64.zip](https://www.torchling.com/downloads/torchling-cli-v3.0.7-win-x64.zip)
- **SHA-256 校验清单**：[SHA256SUMS.txt](https://www.torchling.com/downloads/SHA256SUMS.txt)

完整配对步骤、目录授权边界与自检命令见 [快速上手与 CLI 接入指南](./docs/public/quickstart.md)。

### 3. 本地源码开发环境

环境要求：**Node.js 24+**、**pnpm 12**、**PostgreSQL 15+** 及 **Docker**（用于托管云电脑与隔离沙箱）。

```bash
git clone https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-.git
cd Torchling-powered-by-Rakazo-Apache-2.0-
cp .env.example .env
# 配置 DATABASE_URL、DATABASE_MIGRATION_URL、BETTER_AUTH_SECRET、ENCRYPTION_KEY 与 SCREEN_PROXY_SECRET
pnpm install
pnpm dev
```

单机全栈私有化部署、行级安全隔离、本地向量与语音配置及独立域 ONLYOFFICE 集成细节，请参阅 [私有化部署与安全架构说明](./docs/public/self-hosting-security.md)。

---

## 文档导航

| 主题 | 文档链接 |
| --- | --- |
| 选型指南：什么时候用单助手挂载技能，什么时候上 AI 组织？（中道五柱） | [docs/public/single-bot-vs-ai-org.md](./docs/public/single-bot-vs-ai-org.md) |
| 产品功能全景与四维治理详解 | [docs/public/features.md](./docs/public/features.md) |
| 快速上手与本机 CLI 接入指南 | [docs/public/quickstart.md](./docs/public/quickstart.md) |
| 私有化部署、隔离安全与合规说明 | [docs/public/self-hosting-security.md](./docs/public/self-hosting-security.md) |
| 企业与开发者常见问题（FAQ） | [docs/public/faq.md](./docs/public/faq.md) |
| 开源许可、上游致谢与数据隐私边界 | [docs/public/attribution-and-privacy.md](./docs/public/attribution-and-privacy.md) |
| TorchLink 炬联：企业 Bot 身份与邮件平台 | [docs/public/torchlink.md](./docs/public/torchlink.md) |
| 能力与模板体系总览：人机统一五要素、Bot 六维评价、主动互动与四层挂载 | [docs/public/capabilities-overview.md](./docs/public/capabilities-overview.md) |
| 技能中心目录（四栏来源 × 四层挂载治理：5 项组织技能 + 22 项自由选配） | [docs/public/skills-library.md](./docs/public/skills-library.md) |
| 标准岗位模板库（20 个开箱即用标准岗位） | [docs/public/position-templates.md](./docs/public/position-templates.md) |
| AI 组织模板与五项核心组织技能（9 套开箱团队） | [docs/public/org-templates.md](./docs/public/org-templates.md) |
| 炬灵 · 炬联统一产品文档中心 | [www.torchling.com/docs/](https://www.torchling.com/docs/) |
| 14 章在线图解操作手册 | [www.torchling.com/docs/manual.html](https://www.torchling.com/docs/manual.html) |

---

## 演进路线图（Roadmap）

以下为明确处于立项或下一阶段规划中的演进方向（尚未上线，不与现网能力混同）：

1. **技能体系与执行稳定性深化**：持续扩充组织级可复用技能、打磨日常交互体验并强化复杂任务的稳定执行。
2. **独立原生客户端**：下一阶段正式推出**独立桌面应用（Desktop App）**与**手机原生 APP（鸿蒙 / iOS）**，直连私有化部署实例。
3. **对话流云电脑实时卡片与浏览器扩展**：在对话消息流中直接呈现托管云电脑实时画面卡片，并配套本机 Chrome 浏览器扩展。
4. **限定岗位的本地 2D / 3D 生成技能**：面向特定设计/工程岗位的私有化 2D 图像与 3D 模型生成能力。
5. **语音与重型工程渲染扩展**：直连更多国内原生实时语音服务商，以及云端重型 CAD / BIM 渲染能力。

---

## 技术栈

- **前端应用**：TypeScript、React 19、Vite、Tailwind CSS、TipTap + Yjs
- **后端服务**：Hono、oRPC、Better Auth、Graphile Worker
- **数据与隔离**：PostgreSQL 15（全表 `FORCE RLS`）、Prisma
- **本地智能与执行**：本地 `bge-small-zh-v1.5` 中文向量检索、本地 STT/TTS、开箱免配密钥基础联网搜索（`web_search`）、LiveKit 实时 AI 在线会议室、Docker 托管云电脑、Torchling Local Runtime CLI、MCP 与 OpenAPI 工具接入
- **协同文档引擎**：原生 `.torchdoc`（Yjs）+ 独立域原版 ONLYOFFICE Docs Community Edition 10.0.0

---

## 参与贡献与安全反馈

欢迎通过 [GitHub Issues](https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-/issues) 与 Pull Request 参与改进和文档完善。如发现安全漏洞，请通过 [GitHub Security Advisories](https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-/security/advisories) 或 [官方网站](https://www.torchling.com) 私下反馈，切勿直接提交公开 Issue。开源合规与数据边界详见 [开源许可、上游致谢与隐私边界](./docs/public/attribution-and-privacy.md)。

---

## 开源许可与上游致谢

Torchling 炬灵遵循 **[Apache License 2.0](./LICENSE)** 开源发布，第三方版权与声明完整保留于 [NOTICE](./NOTICE)。

本项目在建设过程中得益于以下优秀开源项目与社区基础设施，谨致诚挚谢意：

- **[Rakazo](https://github.com/elie222/rakazo)**（Apache License 2.0）：本项目最初基于上游开源项目 Rakazo 衍生建设。
- **ONLYOFFICE Docs Community Edition**：严格遵循其开源许可边界，以未修改原版镜像方式在独立进程与独立文档域运行集成。
- **[TorchLink 炬联](https://github.com/wintonxia-ai/TorchLink)**（Apache License 2.0）：企业 Bot 身份与邮件平台。自建邮局内核采用官方未修改的 Stalwart 社区版独立容器（AGPLv3），与炬联主程序跨进程通信。
- **TipTap、Yjs、PostgreSQL、Hono、oRPC、Better Auth** 及所有相关开源贡献者。

完整开源合规与数据隐私边界见 [开源许可、上游致谢与隐私边界](./docs/public/attribution-and-privacy.md)。
