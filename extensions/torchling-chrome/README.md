# Torchling 本机浏览器协同助手（Chrome MV3 扩展）

独立目录 `extensions/torchling-chrome/`，零新增 npm 依赖，复用仓根 `esbuild` 与 Node 24 原生加密/压缩能力，面向 **开发者模式加载** 与 **企业内网离线 CRX3 静默分发**。

## 安全架构要点

1. **最小权限集**：`manifest.json` 仅申请 `activeTab`、`scripting`、`storage`、`tabs` 及按需触发的 `optional_host_permissions`，严禁 `<all_urls>`、`host_permissions`、`cookies`、`webRequest`、`debugger`、`nativeMessaging` 等高危权限。
2. **仅本次会话单域名白名单**：默认空集合，仅保存在内存与 `chrome.storage.session`，浏览器关闭自动清零，不使用 `localStorage` / `storage.local` / 持久化静态密钥。
3. **ECDH P-256 + HKDF-SHA256 + HMAC-SHA256 + AES-256-GCM**：全纯 Web Crypto API，兼容 Chrome 116+；每次调用独立信封签名（≤30s 时间窗、±15s 时钟漂移、60s `nonce` 防重放）；Vault 盲填采用 AES-256-GCM 端到端加密（AAD 绑定 `sessionId|callId|expectedOrigin|ref`）并执行源锁 + 控件类型锁 + 零明文回流。
4. **不可关闭硬禁区与重定向熔断**：内置金融/支付/证券/加密货币/密码管理器/核心身份认证域名集与危险协议封杀；执行中跳入硬禁区或跨源立即触发 `E_REDIRECT_ABORTED` 熔断。
5. **Closed Shadow DOM + 首次写轻确认 + 100ms 红色急停**：受控标签页挂载 `mode: "closed"` Shadow DOM 高亮光圈与顶栏，首次写及高危写仅接受 `event.isTrusted === true` 真实人工点击；随时按 `Alt+Shift+X` 或点击红色急停按钮在 100ms 内完成中止操作、断连 WSS、上报 `/revoke-self`、清空密钥与撤销全部站点权限。

---

## 一、开发者模式快速加载

1. 在仓库根目录构建未打包扩展：

   ```bash
   node extensions/torchling-chrome/scripts/build.mjs
   ```

   构建产物位于 `extensions/torchling-chrome/dist/unpacked/`（已由 `.gitignore` 忽略，不提交入库）。
2. 打开 Chrome 访问 `chrome://extensions/`，开启右上角 **「开发者模式」**。
3. 点击 **「加载已解压的扩展程序」**，选择 `extensions/torchling-chrome/dist/unpacked/`。
4. 在 Torchling 个人空间对话顶栏点击 **「连接本机 Chrome」** 获取 6 位一次性配对码（60 秒有效），在扩展 Popup 中输入完成配对。
5. 切换到需要协同的单个目标站点标签页，在扩展 Popup 中点击 **「授权当前站点（仅本次会话）」**。

---

## 二、企业内网离线 CRX3 打包与 GPO / MDM 分发

> **安全红线**：签名私钥必须在运维离线安全环境生成与保管，**严禁将任何 `.pem` 私钥提交进 Git 仓库**。

### 1. 离线生成 RSA-2048 签名私钥（仅运维机执行一次）

```bash
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out /secure/offline/torchling-crx-private.pem
chmod 600 /secure/offline/torchling-crx-private.pem
```

### 2. 构建并签发 CRX3 与企业策略模板

```bash
node extensions/torchling-chrome/scripts/build.mjs

node extensions/torchling-chrome/scripts/pack-crx3.mjs \
  --key /secure/offline/torchling-crx-private.pem \
  --update-base-url https://intranet.corp.example/torchling-chrome
```

或通过环境变量传入私钥（适合 CI 密钥管理服务注入）：

```bash
TORCHLING_CRX_PRIVATE_KEY_PEM="$(cat /secure/offline/torchling-crx-private.pem)" \
  node extensions/torchling-chrome/scripts/pack-crx3.mjs \
  --update-base-url https://intranet.corp.example/torchling-chrome
```

打包完成后在 `extensions/torchling-chrome/dist/` 下产出：

- `torchling-chrome-v0.1.0.crx` — 标准 CRX3 签名安装包（确定性 ZIP + RSA-SHA256 签名）
- `updates.xml` — 企业内网静态 HTTP/Nginx 自更新清单
- `enterprise-policy.windows.reg` — Windows GPO / 注册表强制安装策略模板
- `enterprise-policy.macos.plist` — macOS MDM 配置描述文件策略模板
- `extension-id.txt` — 32 位稳定 Chrome Extension ID

### 3. 企业服务端精确锁死扩展 ID

将 `dist/extension-id.txt` 中的 32 位 ID 写入 Torchling API 服务端环境变量：

```bash
LOCAL_BROWSER_ALLOWED_EXTENSION_IDS=<32-char-extension-id>
```

并将 `torchling-chrome-v0.1.0.crx` 与 `updates.xml` 托管至企业内网 HTTPS 静态站点后下发 `.reg` / `.plist` 策略即可。

---

## 三、运行安全与红队单测（RT-01 ~ RT-12）

零额外依赖，直接由 Node 24 原生测试运行器执行：

```bash
node --test extensions/torchling-chrome/tests/*.test.mjs
```
