# 炬灵

炬灵（Torchling）由焱盛科技发起，基于开源 Rakazo（Apache-2.0）建设，面向希望组织自己的智能团队、让数字员工参与日常工作的个人和企业。岗位约定数字员工负责什么，技能和工作流留下可以复核的做法。跨组织可信协作是长期方向。完整的项目介绍和功能介绍见 [炬灵项目介绍与功能介绍](../docs/torchling/intro/README.md)。

## 开发基线

第一版从官方标签 v0.20.0（085496a2c21ee25ed5530e1f72df64b8c5826b8f）建立。本次实现网页标题、分享摘要与可安装网页应用的名称和简介。公司模型、连接器、审批与现役组织策略需要逐项接入验证。上游许可及第三方署名见根目录 LICENSE、NOTICE。

### 组织与岗位工程规范

以下两份文件共同作为炬灵一期设计、开发和验收的工程基线。

- [数字员工身份、岗位、空间与任务运行架构 V1.0（修订版）](standards/炬灵数字员工身份岗位空间与任务运行架构_V1.0修订版.docx)。用于身份与资源空间隔离、任务执行授权、状态归属及一期验收。
- [动态 AI 组织岗位模板库 V1.0](standards/炬灵动态AI组织岗位模板库V1.0.docx)。用于十个首期岗位模板的职责、交付标准、任职与释放规则。

## 定制位置

| 范围 | 上游位置 | 接入方式 |
| --- | --- | --- |
| 浏览器和安装入口 | apps/web/index.html、apps/web/server/pwa-plugin.ts | 两处品牌接入点，用公司验收脚本核对 |
| 专属模型 | packages/adapters/src/providers | 优先使用已经支持的模型接口，密钥由部署环境注入 |
| 连接器 | packages/adapters/src/integrations、packages/adapters/src/tools/tool-search | 优先接 MCP，在工具执行时核对实际调用人和空间 |
| 审批与组织权限 | apps/api、apps/worker、packages/core | 网页和聊天指令共用服务端判定，后台作业在执行时再次校验 |
| 数据库 | packages/db/prisma/migrations | 单独提交公司增量迁移，保留已发布的官方迁移原文 |

## 合并官方更新

company/main 起点是官方稳定版。company/dev 集成焱盛改动。upstream 指向官方，origin 用于公司私有仓库。新功能从 company/dev 开分支，在上游版本更新时执行以下步骤，将示例标签换成选定的真实标签。

~~~sh
git fetch upstream --tags
git switch company/dev
git switch -c upgrade/rakazo-vX.Y.Z
git merge --no-ff refs/tags/vX.Y.Z
~~~

检查与上个生产版本的差量及官方升级说明，然后按 PR 合并到 company/dev。网页构建后运行 node yansheng/verify.mjs apps/web/dist，验证最终交付给浏览器的首页与安装清单。直接运行 node yansheng/verify.mjs 可核对源码中的品牌接入点。

## 发布与恢复

预生产使用独立域名、数据库和测试凭据。升级前核对现役镜像、Compose 覆盖、组织策略、发信、屏幕预览及入口 WAF 的实际版本。备份数据库、持久卷和对应的加密密钥，并在副本演练恢复。预生产验收至少覆盖已有 Bot、聊天和任务、成员与创建者权限、连接器审批、无权限拒绝、旧数据读取及桌面重连。记录测试结果、候选提交、镜像摘要和回退点，再由负责人批准合并 company/main 并部署。数据库迁移后的恢复应匹配应用版本和数据版本。

首次上传公司仓库时设为私有，复核继承的 GitHub Actions 工作流，仅启用已审核的检查，再设置分支保护和镜像发布权限。