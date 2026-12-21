# Windows 单包

准备 Windows x64、WebView2、MSVC Build Tools、Rust stable、Tauri CLI 2、.NET Framework csc 与 Node 22.13+。先在隔离副本锁定并评审 Cargo.lock。构建同版本 Web 到 dist，根节点挂载 TitleBar 和 NativeBindingProvider。壳没有通用命令通道。普通浏览器不挂桥。关闭只隐藏窗口，再次启动唤回。

G0 在签名环境提供审核过的入口 composition，先执行 A5a 自检，再从用户会话的安全存储取得配对与沙箱，调用 boot。CLI 与 JobHost 从内置目录按受信路径解析，工作目录位于应用用户数据目录。stdout 只允许 active、idle、unpaired、unknown。未完成对账禁止发送 idle。新安装无配对时打开 Web 设备页。Web 入口处理固定的配对、状态与关闭事件。

从仓库根运行 node apps/torchling-shell/release.mjs <已验签发布输入.json>。输入包括 version、protocol、reviewed、composition、entrySha256、nodeSha256、webSha256、csc、webOrigin、endpoint 与 updaterPublicKey。由发布系统验证输入签名和 Web 全量摘要，提供签名环境。打包机仅用干净副本。禁止将签名私钥写到项目或资源。只发布已核签安装程序和 .sig。正式更新服务输出下方格式，禁止占位材料进入发布。

    {"version":"1.0.1","notes":"协议 v1","platforms":{"windows-x86_64":{"url":"https://updates.invalid/windows/setup.exe","signature":"<签名文件内容>"}}}

更新端点按当前协议分流。未结单、状态未知或未核签不替换。升级前先停派、核锁和持久队列，签名及协议兼容通过后再安装。回退使用上一个已验证的安装包，保留用户数据目录，重新对账再开放派发。需独立实测安装、升级、降级及宿主关闭。
