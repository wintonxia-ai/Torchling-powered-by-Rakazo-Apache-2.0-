# 技能中心目录（四栏来源 × 四层挂载治理 × 五项核心组织技能）

Torchling 炬灵 —— 开源、私有化、可持续进化的 AI 组织基础设施。  
Torchling — Open-Source Infrastructure for AI Organizations.

让每个人、每家企业，都能拥有自己的 AI 组织。  
Own Your AI Organization.

技能是可复核的做法说明。Torchling 技能中心取消旧「平台基础内置技能 / 内置」分类，实行 **「来源四栏展示 × 四层挂载治理」** 双轴规则：来源决定展示分组（**官方技能 / 企业技能 / 自建技能 / Bot 自训练**），加载方式决定谁能使用与是否占用成员 5 槽。单助手与 AI 组织的选用分界见[单助手 vs AI 组织选型指南](./single-bot-vs-ai-org.md)，五层治理说明见[能力分工说明](./capabilities-overview.md)，组织模板见[AI 组织模板与五项核心组织技能](./org-templates.md)。

## 一、四栏来源分组 × 四层加载方式总表

- **5 槽方法论业务技能上限**：普通业务助手最多同时激活 **5 项方法论业务技能**（含岗位默认业务技能）；内置「自由选配」合计 **22 项**（官方 17 项 + 企业标准 5 项；旧版指南别名隐藏时目录实显 16 项，3 项新单 Bot 技能均可见）；停用与超槽暂挂技能不占槽且保留配置，满槽支持一键原子换装。
- **工具能力开关已正式移出方法论 5 槽（现网已上线）**：内置国内免配密钥基础联网搜索（`web_search`，0 槽位开箱可用）、LiveKit 实时 AI 在线会议室等工具能力均已独立于方法论 5 槽之外，不占用业务技能名额。
- **不占槽与身份锁**：**主助手自带、管理员专属、5 项核心多 Bot 组织技能均不占成员 5 槽**；进化官与进化评测官沿用独立岗位隔离限制；公共 Bot 的技能配置由企业管理员统一锁定。
- **跨助手草案转主助手与主助手建组反膨胀分诊（现网已上线）**：用户在任意专业助手提出建组织、建助手、建技能或改规范诉求时，系统安全生成结构化草案并支持一键切回私人主助手预填确认，严禁越权自动执行。`platform:gov:create-ai-org` 已内置反膨胀分诊体检，日常轻任务建议先由单助手挂技能，核心长期场景默认生成 2–3 席精锐蓝图。
- **持续演进方向**：5 项核心组织技能（进化双席除外）的「单助手临时子代理快审态」、本地高清生图（`SK-701`）、图片转 3D 模型（`SK-702`）及核心岗位向 10–12 席精简收敛仍在持续演进（现网完整保留 `J01`–`J20` 标准岗位目录稳定运行）。
- **运行时边界**：`操作云电脑` 属于运行时工具能力，不在技能目录条目内。

| 加载方式 | 来源与完整条目 | 对成员 5 槽的影响 |
| --- | --- | --- |
| **主助手自带** | 官方：治理导航、建立 AI 组织、建立与编入 Bot、设计岗位六栏、内部工作流规划与优化、技能编写与换版迭代、结构化决策呈报（另有例行任务编排等入口） | 不占槽；按主助手身份锁死，写操作须主人确认 |
| **管理员专属** | 企业：起草与调整企业规范与组织纲领、企业规范设计技能、技能规范与工程辅助 | 不占槽；仅授权企业管理员主助手可用 |
| **组织技能（5 项）** | 官方 1 项 + 企业 4 项（见下表）；由 AI 组织按模板默认成套加载，组织所有者可在适用范围内启停 | 5 项全部不占槽；禁止单独挂给单个 Bot |
| **限定岗位** | 企业：3D 参数化建模（需授权 `sculta` MCP）、本地高清生图（`SK-701`）、图片转 3D 模型（`SK-702`） | 经岗位授权后激活，各占 1 槽（`SK-701`/`SK-702` 为路线图能力） |
| **限定岗位终端能力** | 企业：工程执行门禁、独立验收取证、界面与交互复核 | 本机按岗位启用，不额外占云端业务槽 |
| **私人空间共享** | 自建技能、Bot 自训练（以本人私有目录与显式共享范围为准；撤回共享后既有绑定仅可停用或解绑） | 激活各占 1 槽 |
| **自由选配（官方 17 项）** | 原 14 项通用办公/决策技能 + 回归单助手的 3 项技能（客户拜访与销售跟进复盘、招聘简历快筛与实操面试题生成、演示文稿与出版物级汇报页） | 激活各占 1 槽（在线会议由主人手动触发） |
| **自由选配（企业标准 5 项）** | 制度合同与合规风险初审、软件工程开发标准、界面美术与交互设计标准、独立质量测试与五关验收、安全与合规边界审计（企业自发其他条目以授权目录为准） | 激活各占 1 槽 |

---

## 二、五项核心多 Bot 组织技能（官方 1 项 + 企业 4 项，0 槽，禁单 Bot 散挂）

仅在满足「独立红蓝对抗审查 / 物理权限隔离 / 超大上下文并行拆分」场景下启用，由 AI 组织按模板默认成套加载（组织所有者可在适用范围内启停），**执行者不得自验**。

| 序号 | 来源 | 组织技能精确 ID | 中文名称 | 默认启用模板 | 核心分工与交付 |
| --- | --- | --- | --- | --- | --- |
| 1 | 官方 | `builtin:org:evolution-regression-loop` | 进化观察与独立评测 | `evolution`（仅进化组织） | 进化官观察提案 × 进化评测官只读盲审否决（采纳由本人拍板） |
| 2 | 企业 | `builtin:torchling:dual-bot-red-blue-review` | 双助手正向执行 × 反向审查（红蓝对抗） | `O01`–`O08` | 执行席产出 × 红队席独立盲审挑刺 × 组长收敛 |
| 3 | 企业 | `builtin:org:bid-dissection-audit` | 招投标文件拆解与防废标核查 | `O07` | 招标拆解席 × 方案应答席 × 废标红队席 |
| 4 | 企业 | `builtin:org:contract-diff-redline` | 新旧合同逐条找茬对比 | `O04`、`O07` | 逐条比对席 × 法务商业风控席 × 谈判策略席 |
| 5 | 企业 | `builtin:org:finance-expense-audit` | 财务报销、发票与预算异常初审 | `O04`、`O06` | 票据核验席 × 预算对照席 × 合规复核席（不自动审批或付款） |

---

## 三、内置自由选配（22 项）、限定岗位与身份锁死明细

### 1. 官方自由选配：17 项（激活各占 1 槽）

| 界面中文名 | 精确 ID / 入口 | 定位与交付内容 |
| --- | --- | --- |
| 客户拜访与销售跟进复盘 | `builtin:office:sales-visit-review` | 单 Bot 产出客户原话、判断与承诺分栏复盘表及待审跟进稿 |
| 招聘简历快筛与实操面试题生成 | `builtin:office:resume-screen-interview` | 单 Bot 产出岗位证据对照、实操题与统一评分表（人工决定录用） |
| 演示文稿与出版物级汇报页 | `builtin:office:ppt-publication-deck` | 脱敏吸收出版物级方法论（12 列网格、单一结论与证据出处、原生可编辑图表与逐页讲稿，适配租户品牌规范） |
| 炬灵使用指南 | `builtin:torchling:guide` | 按可核实文档说明平台入口与操作路径 |
| 会议纪要与行动项提炼 | `builtin:office:meeting-minutes` | 提取会议结论、责任人与待确认期限 |
| 对外邮件与公函起草 | `builtin:office:email-draft` | 起草邮件与公函草稿（外发另行审批） |
| 周报月报与向上汇报 | `builtin:office:status-report` | 按周期汇总可核验成果、偏差、风险与决策项 |
| 需求澄清与任务拆解 | `builtin:office:task-breakdown` | 界定范围、不含项与可执行拆步 |
| 多源资料调研与证据核验 | `builtin:office:research-verify` | 交叉核验多份资料并标明出处与口径冲突 |
| 表格数据核对与对账分析 | `builtin:office:table-reconcile` | 按单号核对明细汇总并解释差额 |
| 中文表达润色 | `builtin:torchling:humanizer-zh` | 消除套话空话并保留原意、数字与限定条件 |
| 文案撰写与双版成稿改写 | `builtin:office:copywriting-dual` | 为同一受众提供双切入点完整成稿对照 |
| 操作指南写作 | `builtin:office:help-guide-writer` | 将复杂流程写成可逐步核对的操作说明书 |
| 在线会议 | 主人手动触发 | 实时会议协作与议题收口 |
| 专家开会 · 多视角论证会 | `builtin:torchling:expert-panel-debate` | 分列共识、分歧、反对意见与待拍板项 |
| 向老板汇报大白话模板 | `builtin:torchling:owner-plain-briefing` | 一页式汇总成果、偏差与负责人拍板项 |
| 报价单与合同风险快审 | `builtin:torchling:quote-contract-quick-audit` | 核对报价与合同范围、折扣与审批缺口 |

### 2. 企业标准自由选配：5 项（激活各占 1 槽）

| 界面中文名 | 精确 ID | 定位说明 |
| --- | --- | --- |
| 制度合同与合规风险初审 | `builtin:office:compliance-review` | 核对制度、合同与发布稿中的事实、权责与合规风险 |
| 软件工程开发标准 | `builtin:torchling:engineering-standard` | 约束最小复现、变更范围、实测证据与可回退性 |
| 界面美术与交互设计标准 | `builtin:torchling:ui-craft-standard` | 按产品目标走查页面结构、四态反馈与视觉交互 |
| 独立质量测试与五关验收 | `builtin:torchling:qa-five-gate-testing` | 分列主路径、边界、越权拒绝、恢复回退与未测项 |
| 安全与合规边界审计 | `builtin:torchling:security-compliance-audit` | 对照现行规范检查权限、敏感信息与外发审批边界 |

### 3. 限定岗位与限定岗位终端能力

| 界面中文名 | 精确 ID | 类型与启用边界 |
| --- | --- | --- |
| 3D 参数化建模 | `builtin:office:sculta-3d-parametric-cad` | 限定岗位（占 1 槽）；需授权 `sculta` MCP，输出概念草模与装配检查，非加工签审图 |
| 本地高清生图 | `SK-701` | 限定岗位（占 1 槽）；路线图演进能力，未向全员默认开放 |
| 图片转 3D 模型 | `SK-702` | 限定岗位（占 1 槽）；路线图演进能力，未向全员默认开放，暂不做视频生成 |
| 工程执行门禁 | `builtin:harness:engineering-gate` | 限定岗位终端能力（本机按岗位启用，不占云端业务槽） |
| 独立验收取证 | `builtin:harness:qa-evidence` | 限定岗位终端能力（本机按岗位启用，不占云端业务槽） |
| 界面与交互复核 | `builtin:harness:ui-craft` | 限定岗位终端能力（本机按岗位启用，不占云端业务槽） |

### 4. 身份锁死技能（不占 5 槽）

- **主助手自带（官方）**：治理导航（`platform:gov:router`）、建立 AI 组织（`platform:gov:create-ai-org`）、建立与编入 Bot（`platform:gov:recruit-org-bot`）、设计岗位六栏（`platform:gov:design-position-six`）、内部工作流规划与优化（`platform:gov:internal-workflow`）、技能编写与换版迭代（`platform:gov:skill-authoring`）、结构化决策呈报（`platform:gov:structured-decision`），以及例行任务编排（`torchling-routine-orchestrator`）等入口。
- **管理员专属（企业）**：起草与调整企业规范与组织纲领（`platform:gov:charter-and-standards`）、企业规范设计技能（`builtin:enterprise-norm-designer`）、技能规范与工程辅助（`torchling/skill-engineering`），仅授权企业管理员主助手可用。

---

## 四、旧条目退场与官方同名治理入口去重归并口径

1. **4 项旧组织 ID 退出活跃目录**（保留历史只读 / 停用兼容）：`builtin:org:multi-seat-handoff-acceptance`、`builtin:org:ppt-outline-deck`、`builtin:org:sales-visit-review`、`builtin:org:resume-screen-interview` 退出活跃目录与新启用白名单；常规多席交接由日常任务直接承接（高风险交付按需在组织启用红蓝对抗），后三项由上方 3 项单助手官方技能承接；
2. 旧版平台指南 → 统一展示为「炬灵使用指南」；
3. 问题复现与质量验收清单 → 归入「独立质量测试与五关验收」；
4. 方案与变更独立审校及旧别名 → 归入组织技能「双助手正向执行 × 反向审查（红蓝对抗）」；
5. 进化官归因与改进提案 + 进化评测官独立回归 → 合并为组织技能「进化观察与独立评测」双席指引；
6. 21 份历史流程草稿（`SK-001~005` / `SK-101~105` / `SK-201~202` / `SK-301~305` / `SK-601~604`）不再作为独立选配展示（保留历史只读引用）；
7. 官方 3 组同名治理入口去重合并：`platform:gov:org-creator` 与 `torchling-org-creator` 归入 `platform:gov:create-ai-org`（建立 AI 组织）；`torchling-bot-creator` 归入 `platform:gov:recruit-org-bot`（建立与编入 Bot）；`torchling-skill-creator` 归入 `platform:gov:skill-authoring`（技能编写与换版迭代）。

---

## 五、使用时一并遵守

1. 先确认身份、岗位与空间，再在 5 槽上限内激活业务技能；停用与超槽暂挂技能不占槽且保留配置。
2. 5 项核心组织技能由 AI 组织成套加载，禁止单独挂给单个 Bot，执行者不得自验。
3. 治理类写操作严格走主助手或管理员主助手确认卡；专业助手只生成结构化草案并转主助手预填确认。
4. 外发、发布、付款、录用与删改正式记录须人工审批。
5. 路线图能力（`SK-701`、`SK-702`）不得写入已上线验收清单。
6. 网页版文档见 [https://www.torchling.com/docs/skills.html](https://www.torchling.com/docs/skills.html)，统一产品文档首页见 [https://www.torchling.com/docs/](https://www.torchling.com/docs/)。
