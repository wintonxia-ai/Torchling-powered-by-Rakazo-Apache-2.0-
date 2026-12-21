# R13 逐条复验矩阵

本轮克隆 OID 1370348，PG 150019，独立回环 API 端口 44163。真实登录 8 次，记录 303 项 HTTP 检查。两遍增量后，39 条历史 500 的合成请求均为 200，两条名称与名片请求也均为 200。

A 为 R13-8e03a8/network.jsonl，B 为 R13-cc824b/network.jsonl，H 为 R13-8e03a8/http.jsonl。表中来源使用文件代号和物理行号，步骤列为响应 idx。主轮 27 条 500，补轮 7 条，另有 5 条同方法、同路径、同状态且相差不超过 1 毫秒的镜像。镜像保留并各自执行，扣除后为 34 条。每次均为等价重构，原查询、请求体和身份未还原。

原授权和修订授权均运行当前 API。下表显示克隆实测的 SQLSTATE 及依赖对象。组织创建在早期 probe.json 中曾因 check_home_context 返回 42501，D 修改 API 后配旧库时为 42883，不能将后者倒推为历史成因。私人主 Bot 在原授权下也通过，团队 Bot 在 baseline.json 的旧字段白名单下重现 403。修订列为 SHA-256 前 12 位，完整依赖哈希在 final.json 的 inputs。

| 来源         | 步骤 | 方法与脱敏路由                                              | 历史 | 合成请求                        | 原授权 | 实测原因                         | 修订                        | 复验 | 落库或读取             |
| ------------ | ---- | ----------------------------------------------------------- | ---- | ------------------------------- | ------ | -------------------------------- | --------------------------- | ---- | ---------------------- |
| A59          | 51   | GET /api/v1/torchling/personal-skills                       | 500  | 自建私人技能详情，岗位及摘要    | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| A108         | 68   | GET /api/v1/torchling/skill-roles                           | 500  | 本人 Bot 的技能岗位列表         | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| A112         | 70   | GET /api/v1/torchling/skill-roles                           | 500  | 本人 Bot 的技能岗位列表         | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| A155         | 119  | POST /api/v1/torchling/workspaces                           | 500  | 私人 Bot 重选智能路由           | 500    | 42501 chat_reply_choice          | 46d6e35f17f1                | 200  | 无手选记录，回读为空   |
| A290         | 216  | GET /api/v1/torchling/skill-roles                           | 500  | 本人 Bot 的技能岗位列表         | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| A569         | 417  | POST /api/v1/torchling/workspaces                           | 500  | 私人 Bot 岗位发布申请           | 500    | 42501 workspace_requests         | 699f54e11896 / df4e64554a11 | 200  | 待审，自审 403         |
| A575         | 428  | POST /api/v1/torchling/workspaces                           | 500  | 私人 Bot 岗位发布申请           | 500    | 42501 workspace_requests         | 699f54e11896 / df4e64554a11 | 200  | 待审，自审 403         |
| A598         | 496  | POST /api/v1/torchling/ai-organizations                     | 500  | 组织创建 3 人                   | 500    | 42883 register_private_team 缺失 | 6bee721bf0e5                | 200  | 成员数与回读一致       |
| A599         | 503  | POST /api/v1/torchling/ai-organizations                     | 500  | 组织创建 2 人                   | 500    | 42883 register_private_team 缺失 | 6bee721bf0e5                | 200  | 成员数与回读一致       |
| A612         | 515  | POST /api/v1/torchling/ai-organizations                     | 500  | 组织纲领提案                    | 500    | 42501 ai_org_changes             | 46d6e35f17f1                | 200  | 待确认提案回读         |
| A768         | 629  | POST /rpc/bots/update                                       | 403  | 私人主 Bot 改名                 | 200    | 主 Bot 未复现，团队白名单限制    | df2e3bee8952                | 200  | 名称回读及落库         |
| A774         | 636  | POST /rpc/bots/update                                       | 403  | 私人主 Bot 名片                 | 200    | 主 Bot 未复现，团队白名单限制    | df2e3bee8952                | 200  | description 回读及落库 |
| A830         | 651  | GET /api/v1/torchling/skill-roles                           | 500  | 本人 Bot 的技能岗位列表         | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| A832         | 653  | GET /api/v1/torchling/skill-roles                           | 500  | 本人 Bot 的技能岗位列表         | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| A868         | 749  | GET /api/v1/torchling/workflow-drafts                       | 500  | 工作流任职列表                  | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| A870         | 760  | POST /api/v1/torchling/workflow-drafts                      | 500  | 草稿保存 3 节点                 | 500    | 42501 workflow_draft_revisions   | 46d6e35f17f1                | 200  | 版本 1 回读，旧版 409  |
| A871         | 762  | GET /api/v1/torchling/workflow-drafts                       | 500  | 工作流任职列表                  | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| A872         | 787  | GET /api/v1/torchling/workflow-drafts                       | 500  | 工作流任职列表                  | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| A873         | 789  | GET /api/v1/torchling/workflow-drafts                       | 500  | 工作流任职列表                  | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| A874         | 813  | POST /api/v1/torchling/workflow-drafts                      | 500  | 草稿保存 10 节点                | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 版本 1 回读，旧版 409  |
| A875         | 814  | POST /api/v1/torchling/workflow-drafts                      | 500  | 草稿保存 10 节点                | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 版本 1 回读，旧版 409  |
| A1115        | 1092 | POST /api/v1/torchling/workspaces                           | 500  | 公共 Bot 重选智能路由           | 500    | 42501 chat_reply_choice          | 46d6e35f17f1                | 200  | 无手选记录，回读为空   |
| A1129        | 1109 | POST /api/v1/torchling/company-bots/:bot/private-chat/specs | 500  | 公共 Bot 的 BotSpecs 新建和更新 | 500    | 42501 bot_specs                  | 699f54e11896                | 200  | 1 → 2，旧版 409        |
| A1133        | 1111 | POST /api/v1/torchling/company-bots/:bot/private-chat/specs | 500  | 公共 Bot 的 BotSpecs 新建和更新 | 500    | 42501 bot_specs                  | 699f54e11896                | 200  | 1 → 2，旧版 409        |
| A1353        | 1234 | GET /api/v1/torchling/router                                | 500  | 路由配置及版本摘要              | 500    | 42501 router_settings            | 46d6e35f17f1                | 200  | 只读                   |
| A1777        | 1515 | POST /api/v1/torchling/workspaces                           | 500  | 新项目提案                      | 500    | 42501 workspace_requests         | 699f54e11896 / df4e64554a11 | 200  | 待审，自审 403         |
| A1849        | 1538 | GET /api/v1/torchling/skill-roles                           | 500  | 本人 Bot 的技能岗位列表         | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| A1852        | 1539 | GET /api/v1/torchling/skill-roles                           | 500  | 本人 Bot 的技能岗位列表         | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| A1971        | 1563 | GET /api/v1/torchling/personal-skills                       | 500  | 自建私人技能详情，岗位及摘要    | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| B82          | 65   | POST /api/v1/torchling/ai-organizations                     | 500  | 组织创建 1 人                   | 500    | 42883 register_private_team 缺失 | 6bee721bf0e5                | 200  | 成员数与回读一致       |
| B83          | 73   | POST /api/v1/torchling/ai-organizations                     | 500  | 组织创建 4 人                   | 500    | 42883 register_private_team 缺失 | 6bee721bf0e5                | 200  | 成员数与回读一致       |
| B138         | 118  | POST /api/v1/torchling/ai-organizations                     | 500  | 组织创建 2 人                   | 500    | 42883 register_private_team 缺失 | 6bee721bf0e5                | 200  | 成员数与回读一致       |
| B411         | 231  | GET /api/v1/torchling/skill-roles                           | 500  | 本人 Bot 的技能岗位列表         | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| B423         | 233  | GET /api/v1/torchling/skill-roles                           | 500  | 本人 Bot 的技能岗位列表         | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| B544         | 295  | POST /api/v1/torchling/workflow-drafts                      | 500  | 草稿保存 3 节点                 | 500    | 42501 workflow_draft_revisions   | 46d6e35f17f1                | 200  | 版本 1 回读，旧版 409  |
| B564         | 304  | POST /api/v1/torchling/workflow-drafts                      | 500  | 草稿保存 2 节点                 | 500    | 42501 workflow_draft_revisions   | 46d6e35f17f1                | 200  | 版本 1 回读，旧版 409  |
| H177 ↔ A1353 | —    | GET /api/v1/torchling/router                                | 500  | 路由配置及版本摘要              | 500    | 42501 router_settings            | 46d6e35f17f1                | 200  | 只读                   |
| H599 ↔ A1777 | —    | POST /api/v1/torchling/workspaces                           | 500  | 新项目提案                      | 500    | 42501 workspace_requests         | 699f54e11896 / df4e64554a11 | 200  | 待审，自审 403         |
| H669 ↔ A1849 | —    | GET /api/v1/torchling/skill-roles                           | 500  | 本人 Bot 的技能岗位列表         | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| H672 ↔ A1852 | —    | GET /api/v1/torchling/skill-roles                           | 500  | 本人 Bot 的技能岗位列表         | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |
| H791 ↔ A1971 | —    | GET /api/v1/torchling/personal-skills                       | 500  | 自建私人技能详情，岗位及摘要    | 500    | 42501 principals                 | 46d6e35f17f1                | 200  | 只读                   |

## 新报告的步骤和身份对照

下表补充其他 HTTP 关联。页面步骤与响应 idx 可能错开，按相邻操作定位，无法从历史 200 判断队列内容。
用量筛选原先受跨空间写操作限制。复验使用 C 的只读范围修订 df2e3bee8952 与本人用量过滤 378f30122ec8。五个空间分别预置 101 至 105 个合成计量单位，每次返回一条对应本人用量。两轮均使用修订后代码，因此原授权列已为 200。工作流预检不写库，保存验证见 B564。

| 来源  | 响应步骤 | 页面定位 | 方法与路由                                     | 历史 | 等价重构和验证                            | 原授权 | 复验 |
| ----- | -------- | -------- | ---------------------------------------------- | ---- | ----------------------------------------- | ------ | ---- |
| A515  | A341     | A342     | POST /api/v1/torchling/governance/appointments | 200  | 申请入库                                  | 200    | 200  |
| A517  | A344     | A345     | POST /api/v1/torchling/governance/appointments | 200  | 另一申请入库                              | 200    | 200  |
| A553  | A374     | A375     | POST /api/v1/torchling/governance/appointments | 403  | 自审驳回受拒，仍待审                      | 403    | 403  |
| A557  | A382     | A384     | POST /api/v1/torchling/governance/appointments | 403  | 身份确认后仍拒自审                        | 403    | 403  |
| A558  | A385     | A386     | POST /api/v1/torchling/governance/appointments | 403  | 拒绝自批，仍待审                          | 403    | 403  |
| A2102 | A1586    | A1587    | POST /api/v1/torchling/bot-debug               | 200  | 调试页，仅读合成空会话                    | 200    | 200  |
| A2104 | A1589    | A1590    | POST /api/v1/torchling/bot-debug               | 200  | 调试页，仅读合成空会话                    | 200    | 200  |
| B110  | B91      | B93      | GET /api/v1/torchling/governance/appointments  | 200  | 第二人在本人空间看合格待审，两笔由 0 变 2 | 200    | 200  |
| B111  | B91      | B93      | GET /api/v1/torchling/governance/appointments  | 200  | 同一管理员在原公共空间作对照              | 200    | 200  |
| B562  | B302     | B303     | POST /api/v1/torchling/workflow-drafts         | 200  | 两节点预检，零问题                        | 200    | 200  |
| B761  | B433     | B434     | POST /rpc/usage/breakdown                      | 200  | 私人工作台                                | 200    | 200  |
| B762  | B436     | B437     | POST /rpc/usage/breakdown                      | 403  | 公共空间                                  | 200    | 200  |
| B763  | B439     | B440     | POST /rpc/usage/breakdown                      | 403  | 项目一                                    | 200    | 200  |
| B764  | B442     | B443     | POST /rpc/usage/breakdown                      | 403  | AI 组织                                   | 200    | 200  |
| B765  | B445     | B446     | POST /rpc/usage/breakdown                      | 403  | 项目二                                    | 200    | 200  |
| B880  | B599     | B602     | GET /api/v1/torchling/governance/appointments  | 200  | 本人空间可见合格队列                      | 200    | 200  |
| B881  | B599     | B602     | GET /api/v1/torchling/governance/appointments  | 200  | 公共空间可见合格队列                      | 200    | 200  |
| B882  | B601     | B602     | GET /api/v1/torchling/governance/appointments  | 200  | 受众外原申请始终隐藏                      | 200    | 200  |

A1587、A1590 在报告第 225 行关联技能，但原 steps 路径均为调试页，附近 POST 200 与技能失败没有直接证据关系。技能对照为 A1849、A1852、A1971 和 B411、B423，B235 为重试。B67、B75、B120 对应 B82、B83、B138。B303 为预检，B306 保存对应 B564。A632 相邻 A769 没有数值 HTTP 状态，不增记一次 403。

## 协作审批与最小读取权限

原代表岗位核对得到 1 名独立管理员，符合岗位受众的有 0 名。对照岗位在同企业另建，邀请第二管理员，不修改原岗位。第二人从本人空间能看到全部合格待审，受众外的原样本在本人和公共空间仍为 404，两次查询均核对未泄露该项。队列与审批修订 2c486ccc8a55，直接读取修订 02a923c64c39。

| 场景                           | 原授权 | 修订授权 |
| ------------------------------ | ------ | -------- |
| 受众外管理员在本人空间看详情   | 404    | 404      |
| 受众外管理员在公共空间看详情   | 404    | 404      |
| 受众外管理员审批，仍待审       | 404    | 404      |
| 有权管理员在本人空间看详情     | 404    | 200      |
| 第二管理员驳回，名册不变       | 404    | 200      |
| 第二管理员批准，名册版本递增   | 404    | 200      |
| 第二管理员不可替申请人撤回     | 404    | 404      |
| 申请人在原空间撤回             | 200    | 200      |
| 普通成员请求管理队列           | 403    | 403      |
| 普通成员不能切换至公共目录办理 | 401    | 401      |
| 登录期间失去管理员身份后看队列 | 403    | 403      |
| 失权后办理，仍待审             | 404    | 404      |

核对原申请空间、目标、岗位、申请人、决策人、审计结果、名册版本及岗位权限。批准只授岗位能力，驳回不改名册。同决策重复 200 且标记 replay，反向决策 409。跨企业无效空间会话的队列、详情和处理均 401，原状态不变。

| 表                | 阶段   | 整表 SELECT | 任一列可读 | RLS   | 申请人 EXISTS | 无关成员 EXISTS |
| ----------------- | ------ | ----------- | ---------- | ----- | ------------- | --------------- |
| appointments      | 原授权 | true        | true       | false | true          | true            |
| appointment_audit | 原授权 | true        | true       | false | true          | true            |
| appointments      | 05 后  | true        | true       | false | true          | true            |
| appointment_audit | 05 后  | true        | true       | false | true          | true            |
| appointments      | 06 后  | false       | false      | false | 42501         | 42501           |
| appointment_audit | 06 后  | false       | false      | false | 42501         | 42501           |

仅对刚创建的合成任命执行布尔查询。05 后数据来自另一次相同合成场景。06 撤去应用直接读取授权，原受限函数仍可办理授权业务。
