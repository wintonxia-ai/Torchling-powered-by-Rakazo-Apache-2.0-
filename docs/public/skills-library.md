# 技能中心目录（四栏统一分类 × 5 槽机制）

Torchling 炬灵 —— 开源、私有化、可持续进化的 AI 组织基础设施。  
Torchling — Open-Source Infrastructure for AI Organizations.

让每个人、每家企业，都能拥有自己的 AI 组织。  
Own Your AI Organization.

技能是可复核的做法说明。Torchling 技能中心取消旧「平台基础内置技能 / 内置」分类，全站统一拆分为 **官方技能 / 企业技能 / 自建技能 / Bot 自训练** 四栏并列，技能中心、添加技能弹窗与 Bot 配置页面共用同一套徽标口径。技能须装备到具体 Bot，并同时遵守企业规范、岗位六栏、空间权限与 5 槽上限。五层治理说明见[能力分工说明](./capabilities-overview.md)，岗位默认配备见[标准岗位模板库](./position-templates.md)。

## 一、四栏统一分类与 5 槽规则

| 栏目 | 界面徽标 | 范围与子标签 |
| --- | --- | --- |
| **官方技能** | `官方` | 34 项通用标配技能（另含 2 项历史兼容别名，总映射 36 条），按 **汇报沟通 / 组织与平台 / 办公写作 / 调研分析** 四个业务子标签筛选。 |
| **企业技能** | `企业` | 30 项专业规范与岗位受限技能（按 **开发规范 / 设计规范 / 测试规范 / 企业规范 / 岗位受限** 五个子标签筛选），以及企业管理员后续上传、导入或托管的专属技能。 |
| **自建技能** | `自建` | 成员个人按 `SKILL.md` 规范编写维护的私有技能，采用版本乐观锁防止并发覆盖。 |
| **Bot 自训练** | `自训练` | 通过「教它做任务」示教及进化组织归纳生成的技能草案，须经确认后启用。 |

- **5 槽常驻激活上限**：每个 Bot 默认最多同时激活 **5 个常驻技能槽**；治理导航 `platform:gov:router` 常驻且不占 5 槽。
- **满槽换装与暂挂**：满 5 槽时，可在挂载时通过原子换装替换一个已激活槽位，或先安装保持停用（状态为「因 5 槽上限暂挂」，不参与当轮常驻激活）。
- **工具能力边界**：`操作云电脑` 属于运行时工具能力，不列入技能目录条目。特权治理与进化技能继续受角色和空间锁定。
- **在线文档版本**：网页版四栏目录见 [https://www.torchling.com/docs/skills.html](https://www.torchling.com/docs/skills.html)。

---

## 二、官方技能全量目录（34 项通用，徽标 `官方`）

> 说明：历史兼容别名 `builtin:Rakazo`（对应炬灵使用指南）与 `builtin:Interrogate`（对应方案与变更独立审校）仅作向后兼容保留，不重复计入 34 项。

### 1. 汇报沟通（3 项）

| 界面中文名 | 技能 ID | Slug |
| --- | --- | --- |
| 会议纪要与行动项提炼 | `builtin:office:meeting-minutes` | — |
| 周报月报与向上汇报 | `builtin:office:status-report` | — |
| 向老板汇报大白话模板 | `builtin:torchling:owner-plain-briefing` | — |

### 2. 组织与平台（16 项）

| 界面中文名 | 技能 ID | Slug |
| --- | --- | --- |
| 专家开会 · 多视角论证会 | `builtin:torchling:expert-panel-debate` | — |
| 进化官 · 归因与改进提案 | `builtin:evolution:diagnose-propose` | — |
| 进化评测官 · 独立回归 | `builtin:evolution:independent-eval` | — |
| 岗位分析与团队组建 | `SK-201` | `team-composition` |
| 岗位调整与协作组织 | `SK-202` | `role-adjustment` |
| 建立 AI 组织 | `platform:gov:create-ai-org` | — |
| 建立与编入 Bot | `platform:gov:recruit-org-bot` | — |
| 设计岗位六栏 | `platform:gov:design-position-six` | — |
| 内部工作流规划与优化 | `platform:gov:internal-workflow` | — |
| 技能编写与换版迭代 | `platform:gov:skill-authoring` | — |
| 结构化决策呈报 | `platform:gov:structured-decision` | — |
| AI 组织起草 | `platform:gov:org-creator` | `torchling-org-creator` |
| 治理导航（常驻不占 5 槽） | `platform:gov:router` | — |
| 创建新 Bot | `torchling-bot-creator` | `torchling-bot-creator` |
| 技能编写与封装 | `torchling-skill-creator` | `torchling-skill-creator` |
| 例行任务编排 | `torchling-routine-orchestrator` | `torchling-routine-orchestrator` |

### 3. 办公写作（10 项）

| 界面中文名 | 技能 ID | Slug |
| --- | --- | --- |
| 炬灵使用指南 | `builtin:torchling:guide` | — |
| 对外邮件与公函起草 | `builtin:office:email-draft` | — |
| 需求澄清与任务拆解 | `builtin:office:task-breakdown` | — |
| 中文表达润色 | `builtin:torchling:humanizer-zh` | — |
| 文案撰写与双版成稿改写 | `builtin:office:copywriting-dual` | — |
| 操作指南写作 | `builtin:office:help-guide-writer` | — |
| 制度合同与合规风险初审 | `builtin:office:compliance-review` | — |
| 需求理解与澄清 | `SK-001` | `requirement-clarification` |
| 任务拆解与计划 | `SK-002` | `task-planning` |
| 文档编写与修订 | `SK-004` | `document-writing` |

### 4. 调研分析（5 项）

| 界面中文名 | 技能 ID | Slug |
| --- | --- | --- |
| 多源资料调研与证据核验 | `builtin:office:research-verify` | — |
| 表格数据核对与对账分析 | `builtin:office:table-reconcile` | — |
| 方案与变更独立审校 | `builtin:office:plan-review` | — |
| 资料研究与证据核验 | `SK-003` | `research-evidence` |
| 表格与数据分析 | `SK-005` | `data-analysis` |

---

## 三、企业技能全量目录（30 项专业规范 + 企业上传/托管，徽标 `企业`）

企业技能收录软件开发、界面设计、质量测试、企业制度流程及特定岗位受限能力；企业管理员后续上传、导入或托管的企业级技能同样归入本栏。

### 1. 开发规范（10 项）

| 界面中文名 | 技能 ID | Slug |
| --- | --- | --- |
| 软件工程开发标准 | `builtin:torchling:engineering-standard` | — |
| 安全与合规边界审计 | `builtin:torchling:security-compliance-audit` | — |
| 工程执行门禁 | `builtin:harness:engineering-gate` | — |
| 软件开发与工程实现 | `SK-303` | `software-development` |
| OpenHands 工单转发与回执核验 | `SK-305` | `openhands-work-order-handoff` |
| OpenHands 任务契约与派发 | `SK-601` | `engineering-contract` |
| 工程工作区与仓库绑定管理 | `SK-602` | `repository-binding` |
| OpenHands 执行监督与证据回收 | `SK-603` | `engineering-evidence` |
| 工程异常处置与受控恢复 | `SK-604` | `engineering-recovery` |
| 技能规范与工程辅助 | `torchling/skill-engineering` | `torchling/skill-engineering` |

### 2. 设计规范（4 项）

| 界面中文名 | 技能 ID | Slug |
| --- | --- | --- |
| 界面美术与交互设计标准 | `builtin:torchling:ui-craft-standard` | — |
| 界面与交互复核 | `builtin:harness:ui-craft` | — |
| 产品需求与业务流程设计 | `SK-301` | `product-requirements` |
| 原型评审与用户路径走查 | `SK-302` | `prototype-review` |

### 3. 测试规范（5 项）

| 界面中文名 | 技能 ID | Slug |
| --- | --- | --- |
| 双 Bot 正向执行 × 反向审查 | `builtin:torchling:dual-bot-red-blue-review` | — |
| 独立质量测试与五关验收 | `builtin:torchling:qa-five-gate-testing` | — |
| 问题复现与质量验收清单 | `builtin:office:qa-checklist` | — |
| 独立验收取证 | `builtin:harness:qa-evidence` | — |
| 软件测试与质量验证 | `SK-304` | `software-testing` |

### 4. 企业规范（8 项）

| 界面中文名 | 技能 ID | Slug |
| --- | --- | --- |
| 报价单与合同风险快审 | `builtin:torchling:quote-contract-quick-audit` | — |
| 企业规范设计技能 | `builtin:enterprise-norm-designer` | `torchling-enterprise-norm-designer` |
| 起草与调整企业规范与组织纲领 | `platform:gov:charter-and-standards` | — |
| 正式任务创建与登记 | `SK-101` | `task-creation` |
| 任务进度与状态维护 | `SK-102` | `task-progress` |
| 工作交接与接收确认 | `SK-103` | `task-handoff` |
| 成果提交与验收关闭 | `SK-104` | `delivery-acceptance` |
| 异常识别与协调 | `SK-105` | `exception-coordination` |

### 5. 岗位受限（3 项）

| 界面中文名 | 技能 ID | Slug | 启用前提与边界 |
| --- | --- | --- | --- |
| 3D 参数化建模 | `builtin:office:sculta-3d-parametric-cad` | — | 需授权 `sculta` MCP 后按岗位选装，仅输出概念草模与装配检查，非精密加工签审图 |
| 本地高清生图 | `SK-701` | `local-hd-image-generation` | 限定特定岗位 · 路线图能力（尚未全量开放），不得按已开放能力验收 |
| 图片转 3D 模型 | `SK-702` | `image-to-3d-model` | 限定特定岗位 · 路线图能力（尚未全量开放），暂不做视频生成 |

---

## 四、自建技能与 Bot 自训练说明

- **自建技能（徽标 `自建`）**：成员可在技能中心编写并维护个人 `SKILL.md`，写明前提条件、操作步骤、输出验收与禁区。保存采用版本乐观锁，默认仅在本人授权空间生效。
- **Bot 自训练（徽标 `自训练`）**：通过工作台「教它做任务」示教以及进化组织归纳生成的技能草案，须经负责人核准后启用，不自动覆写生产岗位默认配置。

## 五、使用时一并遵守

1. 先确认岗位与空间，再在 5 槽上限内激活技能。
2. 满 5 槽时可通过原子换装或先装后启保持停用，不突破同时激活上限。
3. 治理类变更一律走确认卡，不在闲聊中直接生效。
4. 外发、发布、付款、删改正式记录须人工审批。
5. 路线图能力（如 `SK-701`、`SK-702`）不得写入已上线验收清单。
6. 更多操作步骤见[快速上手](./quickstart.md)与统一产品文档中心 [https://www.torchling.com/docs/](https://www.torchling.com/docs/)（同时覆盖 Torchling 炬灵与 TorchLink 炬联）；14 章图解操作手册见 [https://www.torchling.com/docs/manual.html](https://www.torchling.com/docs/manual.html)。
