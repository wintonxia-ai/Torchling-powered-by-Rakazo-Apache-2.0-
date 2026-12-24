# Torchling V1.13.5 工程预览依赖与离线资产台账

2026-12-24 · P0 · 基线 `2b68daa9240f44ccd58199afe3a118d3cc9403b7`

P0 只锁 Web 依赖、共享协议和待审资产的来源。本次不交付第三方二进制、镜像、字库或可用的运行端点。下列链接供构建和许可核查，预览运行时不得联网取件。取得源文件不等于批准分发。

## Web 依赖闭包

使用 pnpm 12.18.0 和仓内 `saveExact`。Web 新增三个精确直接依赖。锁中只新增四组 package / snapshot，另五个闭包节点复用基线。最后两行是浏览器打包探针额外解析到的既有节点。SRI 为 registry 发布的原始 tgz 的 SHA-512，逐包按链接中的 `dist.tarball` 下载并校验。只允许 MIT、Apache-2.0、BSD-2-Clause、BSD-3-Clause、ISC。两段锁文档、全部工作区 importer、构建依赖、peer、optional、内嵌物和最终 Worker 都要复查，未识别或超出许可集即阻断。

| 包与来源 | 许可 | 关系 | 用途 | SRI |
| --- | --- | --- | --- | --- |
| [`dxf-parser@1.1.2`](https://registry.npmjs.org/dxf-parser/1.1.2) | MIT | 直接，新锁 | DXF 文本解析，独立 dxf-worker | `sha512-GPTumUvRkounlIazLIyJMmTWt+nlg+ksS0Hdm8jWvejmZKBTz6gvHTam76wRm4PQMma5sgKLThblQyeIJcH79Q==` |
| [`loglevel@1.9.2`](https://registry.npmjs.org/loglevel/1.9.2) | MIT | 传递，新锁 | DXF 解析器内部日志，禁原文外发 | `sha512-HgMmCqIJSAKqo68l0rS2AanEWfkxaZ5wNiEFb5ggm08lDs9Xl2KxBlX3PTcaD2chBM1gXAYf491/M2Rv8Jwayg==` |
| [`@kenjiuno/msgreader@1.29.0`](https://registry.npmjs.org/@kenjiuno/msgreader/1.29.0) | Apache-2.0 | 直接，新锁 | MSG 的 CFB/MAPI 只读解析 | `sha512-03kBR44FIO965Z2s/KpY7y6daBu+GOpK10/AmVEZ4e/iZqSdOfSTI8cfk+DJnO/iTVncUF2Y8j2l1pwJ7ZvEFA==` |
| [`@kenjiuno/decompressrtf@0.1.4`](https://registry.npmjs.org/@kenjiuno/decompressrtf/0.1.4) | BSD-2-Clause | 传递，新锁 | msgreader 声明，禁解 RTF，探针未打入 | `sha512-v9c/iFz17jRWyd2cRnrvJg4VOg/4I/VCk+bG8JnoX2gJ9sAesPzo3uTqcmlVXdpasTI8hChpBVw00pghKe3qTQ==` |
| [`iconv-lite@0.6.3`](https://registry.npmjs.org/iconv-lite/0.6.3) | MIT | 传递，复用 | MSG 字符集转换 | `sha512-4fCk79wshMdzMp2rH06qWrJE4iolqLhCUH+OiuIgU++RB0+94NlDL81atO7GX55uUKueo0txHNtvEyI6D7WdMw==` |
| [`safer-buffer@2.1.2`](https://registry.npmjs.org/safer-buffer/2.1.2) | MIT | 传递，复用 | iconv-lite 的缓冲区接口 | `sha512-YZo3K82SD7Riyi0E1EQPojLz7kpepnSQI9IyPbHHg1XXXevb5dJI7tpyN2ADxGcQbHG7vcyRHk0cbwqcQriUtg==` |
| [`buffer@6.0.3`](https://registry.npmjs.org/buffer/6.0.3) | MIT | 直接，复用 | 仅 MSG Worker 局部字节兼容 | `sha512-FTiCpNxtwiZZHEZbcbTIcZjERVICn9yq/pDFkTl95/AxzD1naBctN7YO68riM/gLSDY7sdrMby8hofADYuuqOA==` |
| [`base64-js@1.5.1`](https://registry.npmjs.org/base64-js/1.5.1) | MIT | 传递，复用 | buffer 的 Base64 编解码 | `sha512-AKpaYlHn8t4SVbOHCy+b5+KKgvR4vrsD8vbvrbiQJps7fKDTkjkDry6ji0rUJjC0kzbNePLwzxq8iypo41qeWA==` |
| [`ieee754@1.2.1`](https://registry.npmjs.org/ieee754/1.2.1) | BSD-3-Clause | 传递，复用 | buffer 的浮点读写 | `sha512-dcyqhDvX1C46lXZcVqCpK+FtMRQVdIMN6/Df5js2zouUsqG7I6sFxitIC+7KYK29KdXOLHdu9zL4sFnoVQnqaA==` |
| [`string_decoder@1.3.0`](https://registry.npmjs.org/string_decoder/1.3.0) | MIT | 打包，复用 | 浏览器解析 iconv-lite 内部解码器 | `sha512-hkRX8U1WjJFd8LsDJ2yQ/wWWxaopEsABU1XfkM8A+j0+85JAGppt16cr1Whg6KIbb4okU6Mql6BOj+uup/wKeA==` |
| [`safe-buffer@5.2.1`](https://registry.npmjs.org/safe-buffer/5.2.1) | MIT | 打包，复用 | string_decoder 内部缓冲区接口 | `sha512-rp3So07KcdmmKbGvgaNxQSJr7bGVSVk5S9Eq1F+ppbRo70+YeaDxkw5Dd8NPN+GD6bjnYm2VuPuCXmpuYvmCXQ==` |

`dxf-parser → loglevel`。仅独立 `msg-worker` 使用 `msgreader → iconv-lite → safer-buffer` 和 `buffer → base64-js / ieee754`。MSG 的额外分支 `iconv-lite → string_decoder → safe-buffer` 由浏览器解析引入。不得依赖隐式提升来保证可用性，C 必须在冻结安装上核对 esbuild 输入及其版本，解析失败降到元数据。禁止向主窗、全局对象或其他 Worker 注入 Node polyfill。浏览器构建禁 fs、子进程、外部模块、动态执行和 Node 入口，禁 RTF 解压、子邮件解析、附件提取和 HTML 渲染。P0 的内存探针用 esbuild 0.28.2、平台 browser、IIFE 分别打包两个解析器入口，`stream` 由浏览器映射禁用，未引入解压器。最终 Worker 必须重验。

只复用 VSDX 用的 `fflate@0.8.3`（MIT）及 `patches/fflate@0.8.3.patch`，补丁 SHA-256 为 `714376135bb621edb5604ee53e6831513d435a7f1e01bc481fac77a61ac4e14d`。EML 走有限纯文本解析。7z / RAR / MPP 仅安全元数据，不加解压器、MPXJ、外部转换 SDK 或新的 API、Adapters 依赖。

### 来源与再分发

下表修订为固定 registry 元数据的 `gitHead`。用各包 `repository` 所指仓库检出对应修订，发行副本以核验过的包内原文为准。保留全部版权、许可条件与免责文本，BSD-3-Clause 另禁未经许可的背书。按 [Apache-2.0 §4](https://www.apache.org/licenses/LICENSE-2.0) 附许可，保留适用声明，显著标出改动文件，原件带 NOTICE 时在分发中提供可读的适用归属。此闭包发布包未发现单独的 NOTICE，最终内嵌代码另查。表内署名索引不能代替原文。

| 包 | 署名索引 | 源修订 | 包内文件 |
| --- | --- | --- | --- |
| `dxf-parser@1.1.2` | GDS Storefront Estimating | `4a164a1dcdbc7dbaae714fae9c2997157c1b5c13` | `LICENSE` |
| `loglevel@1.9.2` | Tim Perry | `40d10ef1917710afcc70b5f2115bb336ab4b0580` | `LICENSE-MIT` |
| `@kenjiuno/msgreader@1.29.0` | HIRAOKA HYPERS TOOLS, Inc. / Yury Karpovich | `77b6ee07b2f96f39f8757525ae6f9f2ce1152458` | `LICENSE` |
| `@kenjiuno/decompressrtf@0.1.4` | kenjiuno | `305aacbf1ea514436a1a5f078cdde2d03264e215` | `LICENSE` |
| `iconv-lite@0.6.3` | Alexander Shtuchkin | `d13de386c07a1574425811f8f219c181c633e88d` | `LICENSE` |
| `safer-buffer@2.1.2` | Nikita Skovoroda | `e8ac214944eda30e1e6c6b7d7e7f6a21cf7dce7c` | `LICENSE` |
| `buffer@6.0.3` | Feross Aboukhadijeh 等 | `f52dffd9df0445b93c0c9065c2f8f0f46b2c729a` | `LICENSE` |
| `base64-js@1.5.1` | Jameson Little | `88957c9943c7e2a0f03cdf73e71d579e433627d3` | `LICENSE` |
| `ieee754@1.2.1` | Fair Oaks Labs, Inc. | `b60d148be9cad718f9ff007c211c2427cdc180a4` | `LICENSE` |
| `string_decoder@1.3.0` | Node.js contributors / Joyent, Inc. 等 | `60db81e031c126112039157ba9437484b1329dff` | `LICENSE` |
| `safe-buffer@5.2.1` | Feross Aboukhadijeh | `89d3d5b4abd6308c6008499520373d204ada694b` | `LICENSE` |

## 独立离线资产

以下全部排除在应用 package.json 和 pnpm 锁之外。不得整包复制进 Web。固定 tgz 如下，成员哈希按解包后原始字节计算，路径相对 `package/`。

| 来源 | 许可字段 | 归档 SHA-256 | SRI |
| --- | --- | --- | --- |
| [`occt-import-js@0.0.23`](https://registry.npmjs.org/occt-import-js/-/occt-import-js-0.0.23.tgz) | LGPL-2.1 | `eaab9ca7bf02799360d8fc70468dc8bf78eb2073c3fafb1ff982006e558fc1f3` | `sha512-RFfYQXYFX5C1mB1Aywm0ShcUKzXOr/VzTnlzhBSDJOR6YCAPt1HYCzeXWg1vwwjn/cUxwqRNhhtf1dlewoZYCQ==` |
| [`web-ifc@0.0.81`](https://registry.npmjs.org/web-ifc/-/web-ifc-0.0.81.tgz) | MPL-2.0 | `c16e089790de608d34bbe07c4a85ce115ee8877612e4ebb34632777e289a7c96` | `sha512-1RV6EGpny6im7USgSXMn0HYavy4VCNZCp9UV+zfy1xffku3OBLL5DxQR475HMgs1CCfMvxG41dqGtQYAkGS5lw==` |
| [`@fontsource/noto-sans-sc@5.3.2`](https://registry.npmjs.org/@fontsource/noto-sans-sc/-/noto-sans-sc-5.3.2.tgz) | OFL-1.1 | `99d1099540af2781b111ae3f03e09f189cb450c85e95d884c0f779d15e93d1df` | `sha512-xtDKISO6CeW/gY7TlhAl6DGonszf4cxSqUyqeEOev+JjnKyJBVvnGq9ldXCyypcO3np86qI48Y8EYSwQ++sj2w==` |

| 受控键 | 原始成员 | 字节 | SHA-256 |
| --- | --- | ---: | --- |
| `occt-js` | `dist/occt-import-js.js` | 96871 | `3fb44ce11d00611f9b3f3c5775d520ebab48930c1f08279b7b1316f05f0d3379` |
| `occt-wasm` | `dist/occt-import-js.wasm` | 7604031 | `33391fc9d94ea5c869a6718488bf0a9a464222bac9bdc764dfe1690cef281952` |
| `ifc-js` | `web-ifc-api.js` | 6146968 | `1de7dbdc6d21addb5ed617ecc0c932830fba8713b290505dd84c0d0836cdb494` |
| `ifc-wasm` | `web-ifc.wasm` | 1721836 | `401f95450d584a8ccacfa7f59572c520e92c87cac3c5842479a7af2a9ecb7569` |
| `font-sc-108` | `files/noto-sans-sc-108-400-normal.woff2` | 34144 | `b1a0d456ebff097f0ef909ea1d0680a993ee018e0c8a319c77576abacdccc22c` |
| `font-sc-112` | `files/noto-sans-sc-112-400-normal.woff2` | 30472 | `6624c02437475caaf043f015208ef74c74e8fe8633d54ae1d5fc3a9ed38e7ea0` |
| `font-sc-113` | `files/noto-sans-sc-113-400-normal.woff2` | 30996 | `f2fd94429f722da169fb4b0a3a132ef5bf92d0b0aa3ae3426006446d50994c36` |
| `font-sc-114` | `files/noto-sans-sc-114-400-normal.woff2` | 30712 | `d58ca6082d43993a894bcee72181b98527d3ef003099ba61146e3df4883a7be2` |
| `font-sc-116` | `files/noto-sans-sc-116-400-normal.woff2` | 28120 | `5744f8001a3e231990bd1fe87b080bdd4b4d0e658c84a3bcdb5555e57e32661a` |
| `font-sc-117` | `files/noto-sans-sc-117-400-normal.woff2` | 27864 | `bf7c1b4b8b0d1110c761720b977d237d350130d29db48aea0bc5189f572dad3d` |
| `font-sc-118` | `files/noto-sans-sc-118-400-normal.woff2` | 24720 | `b6be37866f0d950777a6ce2ab417aba11acc3c52786072b0d760da2a277cd248` |
| `font-sc-119` | `files/noto-sans-sc-119-400-normal.woff2` | 41288 | `190237c828b2ea0f076bd1a4a1e6bbd7365e56a5ef837042e35763585250b3ac` |

### STEP / IGES

[occt-import-js 源码与构建配置](https://github.com/kovacsv/occt-import-js/tree/c2148e54b456b571238d35cac037d304053d64b2) 固定于 `c2148e54b456b571238d35cac037d304053d64b2`，按 [LGPL 2.1 §§2、4、6](https://spdx.org/licenses/LGPL-2.1-only.html) 审查。随件附封装和内核两份原文 `dist/license.occt-import-js.txt`、`dist/license.occt.txt`，保留版权、修改说明、日期和显著使用声明。核对实际链接的 [OCCT](https://github.com/Open-Cascade-SAS/OCCT) 子模块修订及[特别例外](https://github.com/Open-Cascade-SAS/OCCT/blob/master/OCCT_LGPL_EXCEPTION.txt)的适用范围，不能把内核例外套给封装。随离线包提供匹配源码、补丁、工具链和构建脚本，静态组合按 §6(a) 提供重新链接所需目标文件或源码，验证用户可替换库、为自用修改及为调试这些修改进行逆向工程。未核准静态链接、重链流程或依赖许可则关闭。Worker 只接收已验 `wasmBinary`。

### IFC

[web-ifc 源码](https://github.com/ThatOpen/engine_web-ifc/tree/43189a7d65cd6e471d3fb674939dd1844ee46ac6) 固定于 `43189a7d65cd6e471d3fb674939dd1844ee46ac6`。按 [MPL 2.0 §§3.1–3.4](https://www.mozilla.org/en-US/MPL/2.0/) 保留声明，随件提供 `LICENSE.md` 及获取受覆盖源文件和修改版的方法，离线分发同步附对应源码。受覆盖文件及修改继续适用 MPL，组合产品的条款不得限制源码权利。核对 [CMake 依赖](https://github.com/ThatOpen/engine_web-ifc/blob/43189a7d65cd6e471d3fb674939dd1844ee46ac6/src/cpp/CMakeLists.txt)、geokernel、CDT 及实际链接清单，保留各自许可。仅单线程浏览器版本，禁 Node、MT、示例和默认网络加载。上表是上游文件哈希，若为传入已验字节而重编译，须登记修改、重算结果和重新审查，未通过前禁用。

### 中文字体

选用 [Noto Sans SC](https://github.com/google/fonts/tree/main/ofl/notosanssc) 的 Fontsource 5.3.2 发布包（元数据 v41，Google Inc.，未提供 gitHead）。仅列出的 400 normal WOFF2 分片可进入后续审核，覆盖部分工程常用字。按同包 `400.css` 的 unicode-range 选择，CSS SHA-256 为 `cd474dcebdf85aa5d537882894217907fcc7db2b990c4e54ef1b924521596260`，不执行或导入 CSS。缺字给出占位和告警。只用经验证的字节创建 FontFace，禁止任意路径、SHX、按图中文字拼 URL 或打包系统字体。

备选 [思源黑体 CN Regular 2.005R](https://raw.githubusercontent.com/adobe-fonts/source-han-sans/2.005R/SubsetOTF/CN/SourceHanSansCN-Regular.otf) 为 8429224 B，原始 OTF SHA-256 为 `e2bc8a2e7f37474b774fff8db758681ece40bb6947a90d571bce9dd60671a8e4`，[许可](https://raw.githubusercontent.com/adobe-fonts/source-han-sans/2.005R/LICENSE.txt) SHA-256 为 `fcac737e761ec63dbfbdce11030a1780161920d80315edba9c8beff1c2bac5a2`。版权为 Adobe 2014–2025，保留字体名 Source。此原件仅作备选来源，无获准分片键，不能替换上表 Noto 文件。两者遵循 [OFL 1.1](https://openfontlicense.org/open-font-license-official-text/)，随分发保留版权和许可全文，不可单独出售字体。修改、子集化后字体继续使用 OFL，未经书面许可不得在衍生字体中使用保留字体名或借作者名义推广。

### DWG 外部短命容器

锁定 [GNU LibreDWG 0.15 源码包](https://ftp.gnu.org/gnu/libredwg/libredwg-0.15.tar.xz)，11528156 B，SHA-256 为 `0be320387464f1ef272cd0fdfe89ef3cebe2f9e01de53371a98e4baf6e7784ac`。包内 `programs/dwg2dxf.c` SHA-256 为 `56055bc8c375feb62b4f0e56d42d0eafad8902ba506f33bb525c76924330a868`，文件头为 Free Software Foundation, Inc. 2018–2026、GPL-3.0-or-later。核验[上游签名](https://ftp.gnu.org/gnu/libredwg/libredwg-0.15.tar.xz.sig)、源码和镜像 SBOM 后，才可在外部无网、非 root、只读根文件系统、限时限额的单次进程通过受控字节流转换。禁止链接、FFI、Node 插件、WASM、宿主路径或任意 argv。只接受复验后的 DXF 与结构化诊断。

按 [GPLv3 §§4–6](https://spdx.org/licenses/GPL-3.0-or-later.html) 审查分发，随镜像保留版权、许可、免责、修改日期和声明，提供受覆盖程序的完整对应源码、修改、构建安装脚本及适用的安装信息。镜像内其他组件逐项履责。进程隔离不免除分发义务。P0 没有构建镜像，源码哈希不可代替 OCI digest。B 必须另锁基础镜像、工具链、二进制与镜像摘要、签名和 SBOM，复现并核准前禁用，禁止按可变标签拉取。

## 跨轨接入与放行条件

- 仅从 `@rakazo/contracts/cad-preview` 使用新协议。A 只导入类型，B 在服务器校验，C 在懒加载宿主和服务端校验。保留旧票据与五参数调用。新参数 `tools` 缺失时安全降级。主窗只发 `cadSummary`，不传 generation、票据、对象键、路径或原始日志。
- 请求仅含 `revisionId` 与 `intent`（dxf 或 model），所有标识与 generation 均由受信服务绑定。完整结果为 DXF 或 GLB + BOM + 六张正交 PNG，均可加静态 WebP 缩略图。视角按 `cadViewAxes` 的 Z 向上坐标约定。缺件不得报成功，已验子集只能走 readonly。按实例去重，未知物料信息用 null。结构校验之外仍需校验内容、尺寸、长度、摘要与源版本。每次读取复核权限，单段最多 1 MiB，撤权、过期或中止立即停读。
- C 仅为已批准且实际存在的文件生成内容寻址清单，固定键、版本、来源修订、构建步骤、许可/NOTICE、分发源码位置、字节数、MIME、SHA-256 和适配器白名单。核对签名、哈希与实物，拒绝符号链接、额外成员、跳转和任意 URL。主窗按需从同源静态目录无凭据取件，经授权端口传输，沙箱保持无网。未交付、校验失败或许可不全均不生成入口。
- 主包、预取、Service Worker 预缓存及全局 CSS 不引入解析器、Worker、字库或 WASM。`VITE_TORCHLING_V3=1` 同钟构建逐文件 gzip，主入口、全部初始 JS、首屏 JS + CSS 的增量均须 ≤0 B。最终上线前另测冷启、进入会话和滚动卡片时相关请求与执行均为零。
