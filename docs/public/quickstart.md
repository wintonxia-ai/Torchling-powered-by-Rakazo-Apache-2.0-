# 快速上手与本机接入

Torchling 炬灵 —— 开源、私有化、可持续进化的 AI 组织基础设施。  
Torchling — Open-Source Infrastructure for AI Organizations.

让每个人、每家企业，都能拥有自己的 AI 组织。  
Own Your AI Organization.

本文给出在线使用、产品文档中心、14 章图解操作手册、Windows CLI 校验与源码本地启动的入口。功能范围见[产品功能全景](./features.md)。

## 一、在线登录

1. 使用浏览器打开登录页：[https://torchling.com/sign-in](https://torchling.com/sign-in)。
2. 按页面提示完成登录，进入所属企业或个人工作环境。
3. 共享设备使用完毕后，从账户菜单退出登录。

首次进入后，建议用左侧主导航确认当前身份能看到的入口（工作台、消息、任务、空间等）。入口随权限变化，缺项时请联系企业管理员核对授权。

## 二、产品文档与操作手册

产品文档中心：[https://www.torchling.com/docs/](https://www.torchling.com/docs/)

14 章图解操作手册直链：[https://www.torchling.com/docs/manual.html](https://www.torchling.com/docs/manual.html)

手册按实机步骤说明创建 Bot、配置岗位、运营 AI 组织、公共 Bot、任务与目标、跨组织工作流、空间微盘、技能与电脑资源、日程与邮件等。第 11–14 章补充设计说明、组织实操、内部公共 Bot 与多方议事。建议首次使用先阅读手册中的设计说明章节，再按第 1 章完成全局导航自检。

手册截图中的灰色遮盖用于保护身份与会话内容。提交、授权或发送前，请确认当前环境与权限。

## 三、Windows x64 CLI（v3.0.7）

本机受控执行使用官方发布的 Windows x64 命令行工具。该版本现已提供对 Codex、小米 MiMo、DSH、Cursor 的接入支持。独立桌面应用与手机原生应用仍属后续规划，不在本 CLI 包内。

### 3.1 下载

- 安装包：[https://www.torchling.com/downloads/torchling-cli-v3.0.7-win-x64.zip](https://www.torchling.com/downloads/torchling-cli-v3.0.7-win-x64.zip)
- 校验文件：[https://www.torchling.com/downloads/SHA256SUMS.txt](https://www.torchling.com/downloads/SHA256SUMS.txt)

当前 `SHA256SUMS.txt` 记载的安装包摘要为：

```text
e3d9596c57e418bf9b372de46af954d37801cd1f952b9e8f0fb04b72b81e6709  torchling-cli-v3.0.7-win-x64.zip
```

发布方更新安装包后，以当期 `SHA256SUMS.txt` 为准，不要只信任来源不明的二次分发。

### 3.2 校验（Windows PowerShell）

在安装包所在目录执行：

```powershell
Get-FileHash .\torchling-cli-v3.0.7-win-x64.zip -Algorithm SHA256
```

将输出的 `Hash` 与 `SHA256SUMS.txt` 中对应行逐字符比较。不一致则停止安装，重新下载并复核来源。

### 3.3 使用边界

CLI 在本机受控范围内执行已获授权的任务。需要登录网站、输入一次性验证码或确认敏感操作时，按产品的人机接管流程由操作者完成，再交还自动执行。凭证写入加密保管库，不明文写入文档或聊天记录。部署与凭证细节见[私有化与安全](./self-hosting-security.md)。

## 四、本地开发源码启动要点

以下说明面向需要阅读或修改源码的开发者。生产或团队正式环境请按仓库当期自托管文档部署，并先完成备份与密钥管理。

1. 从公开仓库获取源码：  
   [https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-](https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-)  
   默认开发分支以仓库页面显示为准。
2. 阅读该修订版根目录 `README`、`LICENSE` 与 `NOTICE`。本地开发依赖为 Node.js 24+、pnpm 12、PostgreSQL 15+；托管云电脑与隔离沙箱还需要 Docker。若后续版本调整依赖要求，以仓库当期说明为准。
3. 复制环境样例并填写本机配置，密钥不提交到版本库：

```bash
git clone https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-.git
cd Torchling-powered-by-Rakazo-Apache-2.0-
cp .env.example .env
# 配置 DATABASE_URL、DATABASE_MIGRATION_URL、BETTER_AUTH_SECRET、ENCRYPTION_KEY 与 SCREEN_PROXY_SECRET
pnpm install
pnpm dev
```

4. 浏览器访问进程打印的本地地址，创建账号并连接模型。
5. 无 Docker 时，云电脑类能力不可用，不影响先验证登录与配置流程。CLI 本机绑定同样要求 Node.js 24+。

源码启动用于开发与验证。对外服务须另行配置 HTTPS、访问控制与备份，见[私有化部署与安全架构](./self-hosting-security.md)。

## 五、建议的首次核对清单

- 能打开登录页并进入工作台。
- 能打开 [https://www.torchling.com/docs/manual.html](https://www.torchling.com/docs/manual.html) 并完成第 1 章导航自检。
- 如使用 CLI，安装包 SHA-256 与官方校验文件一致。
- 已阅读[功能全景](./features.md)中“现已提供”与 Roadmap 的分界，不把规划项当作当前交付。
