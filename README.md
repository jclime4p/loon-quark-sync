# Loon 一体化凭据同步 & Arcadia 自动签到套件

版本：0.8.0。**一台手机只需在 Loon 填一次 Arcadia 地址与令牌**，即可按需开启 **13 个平台**（夸克 / 赛默飞 / 京东 / 阿里云盘 / 天翼云盘 / 网易云音乐 / 顺丰速运 / OPPO 商城 / 中青看点 / 森空岛 / B 站 / 贴吧 / V2EX）自动抓凭据，并一键在 Arcadia 维护单条「自动拉库 + 每日多平台自动签到」定时任务；签到异常自动推送到手机（支持 Bark / Arcadia 消息中心 / Telegram / Webhook），全程无需再登录电脑后台折腾。

**已完成代码和 86 项模拟测试。** 私有签到接口可能变化；“上传成功”仅表示面板变量已核对，不表示当天签到已经完成。

## 快速上手（推荐：一体化零电脑后台方案）

1. 在 Arcadia「个人设置 → 令牌管理」新建一个令牌，勾选权限：`env:query`、`env:manage`、`cron:query`、`cron:manage`。
2. 在 iPhone 导入一体化插件（二选一）：
   - [在 iPhone 中打开 Loon 并导入一体化插件](https://www.nsloon.com/openloon/import?plugin=https%3A%2F%2Fraw.githubusercontent.com%2Fjclime4p%2Floon-quark-sync%2Fmain%2Farcadia-sync.plugin)
   - 插件原始地址：`https://raw.githubusercontent.com/jclime4p/loon-quark-sync/main/arcadia-sync.plugin`
3. 在插件参数里**只填一次**：
   - **Arcadia 地址**：你的 HTTPS 面板地址（例如 `https://arcadia.你的域名.com:15678`）
   - **Arcadia 令牌**：第 1 步生成的令牌
   - **Bark 告警地址（可选）**：例如 `https://api.day.app/你的Key`（签到出错自动推送到 iPhone）
4. 点运行插件里的 **「Arcadia：一键初始化任务并测试连接」**：
   - 自动验证 Arcadia 连通性并同步 `BARK_URL`
   - 自动在 Arcadia 维护 **1 条定时任务**（无需手动 `git clone`/`git pull`，也无需手动加 cron）：
     - `多平台每日自动签到（loon-quark-sync）`（默认每天 08:15，可在 Loon 参数里改 Cron；每次执行前自动 `git clone` 或 `git pull --ff-only`，拉取失败仍继续执行本地脚本，随后运行 `checkin-all.cjs`）
5. 按需打开想要采集的平台开关（13 个平台均支持独立开关，不用可保持关闭），按下方「[各平台 Cookie / Token 获取指南](#3-各平台-cookie--token-获取指南全-13-平台)」打开对应网页或小程序一次即可。**无需手动填写任何环境变量名**——每台手机会自动生成并持久化一个唯一槽位后缀（如 `THERMO_TOKEN_A3F91C`、`QUARK_COOKIE_A3F91C`），多台手机天然隔离不冲突；服务端 `checkin-all.cjs` 会自动扫描所有平台的前缀多账号槽位并去重执行（如需在面板方便认设备，也可填写可选的「设备标识」）。

## 包含文件

| 文件 | 放在哪里 | 用途 |
| --- | --- | --- |
| `arcadia-sync.plugin` | Loon（**推荐主插件**） | 一体化配置：只填一次地址和令牌，管理 13 大平台采集与自动建定时任务 |
| `arcadia-sync.js` | Loon 本地脚本或静态托管 | 一体化凭据验证同步、Bark 同步与 Arcadia 定时任务自动托管 |
| `quark-sync.plugin` / `quark-sync.js` | Loon（单平台兼容版） | 夸克独立采集同步插件 |
| `thermo-sync.plugin` / `thermo-sync.js` | Loon（单平台兼容版） | 赛默飞独立采集同步插件 |
| `quark-checkin.cjs` | Arcadia | 夸克网盘容量签到（零依赖，可单文件独立运行） |
| `scripts/thermo-checkin.cjs` | Arcadia | 赛默飞图书馆多账号每日积分签到 + 持久化 ID 去重（零依赖） |
| `scripts/alipan-checkin.cjs` | Arcadia | 阿里云盘每日签到与奖励领取（零依赖，可单文件独立运行） |
| `scripts/cloud189-checkin.cjs` | Arcadia | 天翼云盘 189 每日签到领空间（零依赖，可单文件独立运行） |
| `scripts/netease-checkin.cjs` | Arcadia | 网易云音乐移动+网页端签到，纯内置 `node:crypto` weapi（零依赖） |
| `scripts/sf-checkin.cjs` | Arcadia | 顺丰速运每日签到，内置 MD5 签名（零依赖，可单文件独立运行） |
| `scripts/oppo-checkin.cjs` | Arcadia | OPPO 商城（欢太 / 一加）每日积分签到，支持活动 ID 自动发现（零依赖） |
| `scripts/youth-checkin.cjs` | Arcadia | 中青看点主签到、时段宝箱、计时红包、任务中心、转盘（零依赖，去混淆重构） |
| `scripts/youth-read.cjs` | Arcadia | 中青看点安全分批文章/视频阅读器，带游标持久化与失效包自动过滤（零依赖） |
| `scripts/bilibili-checkin.cjs` | Arcadia | B 站直播 + 漫画签到（零依赖，可单文件独立运行） |
| `scripts/tieba-checkin.cjs` | Arcadia | 百度贴吧关注贴吧错峰签到（零依赖，可单文件独立运行） |
| `scripts/skland-checkin.cjs` | Arcadia | 森空岛（明日方舟）HMAC 签名签到（零依赖，可单文件独立运行） |
| `scripts/v2ex-checkin.cjs` | Arcadia | V2EX 每日登录奖励领取与复核（零依赖，可单文件独立运行） |
| `checkin-all.cjs` | Arcadia | 统一聚合签到入口：自动发现已配置平台、错峰执行、失败自动推送通知 |
| `tools/build-plugin.cjs` | 电脑，可选 | 生成远程托管或本地测试版插件（支持 `--plugin arcadia\|quark\|thermo\|all`） |

## 1. 准备 Arcadia

1. 需要一个手机可访问、TLS 证书有效的 **HTTPS** 面板地址。填写自己的实例，不是 `arcadia.cool` 官网。不支持明文 HTTP 或忽略证书校验。
2. 在「个人设置 → 令牌管理」创建专用令牌，只授予 `env:query`、`env:manage`。这两个权限属于环境变量类别，**不是只限定某个变量的权限**。
3. 默认环境变量为 `QUARK_COOKIE`。如果不存在，插件会创建一个启用的普通变量。
4. 已有同名变量时，插件默认拒绝接管。确认它只存放你要同步的这一个账号后，在面板将它的**描述**改为精确文本 `loon-quark-sync:v1`，保持启用。即使该变量原值为占位文本或已过期的不完整 Cookie，只要不包含多账号拼接，也可正常更新。不要对多账号变量或复合变量这样操作。

插件只更新匹配名称、属于自己管理的单账号普通变量。不会删除变量、启用已禁用变量或覆盖复合变量。此版是一个账号槽位：**切换夸克账号后重新采集，会替换这个槽位里的原账号**，不会自动追加账号。

注意：核对到的 Arcadia 当前主分支在环境变量创建/更新时，将数据写入服务端日志，其中可能含变量值。插件本身不打印凭据，但不能控制面板日志；限制面板日志和备份的访问，分享日志前脱敏。

## 2. 安装到 Loon

要求 Loon 3.5.1 (983) 或更新版本，使用新版 Script 参数语法（带显式参数类型）。

### 从 GitHub 安装

仓库公开并推送后，使用以下链接：

- [在 iPhone 中打开 Loon 并导入](https://www.nsloon.com/openloon/import?plugin=https%3A%2F%2Fraw.githubusercontent.com%2Fjclime4p%2Floon-quark-sync%2Fmain%2Fquark-sync.plugin)
- [插件原始地址（可复制到 Loon 导入）](https://raw.githubusercontent.com/jclime4p/loon-quark-sync/main/quark-sync.plugin)
- [项目仓库](https://github.com/jclime4p/loon-quark-sync)

插件已引用同一仓库中的远程 JS，不需要另外导入脚本。导入后填写自己的 HTTPS 面板地址和令牌，先运行手动脚本「夸克：测试 Arcadia 连接与状态」确认配置可用，再开启采集；令牌只保存在你自己的 Loon 参数中。

### 本地测试

在电脑直接生成本地测试版配置（无需手动修改插件中的脚本路径）：

```powershell
node tools/build-plugin.cjs --local
```

若本地脚本放在子目录，可指定相对路径，例如 `node tools/build-plugin.cjs --local scripts/quark-sync.js`。

1. 将生成的 `dist/quark-sync.js` 导入/保存到 Loon 可引用的本地脚本目录，路径与构建参数保持一致。
2. 将生成的 `dist/quark-sync.plugin` 导入 Loon。
3. 在插件参数中填写面板地址和令牌，点击运行「夸克：测试 Arcadia 连接与状态」验证连通性与目标变量状态，确认无误后再打开「开启夸克采集」（默认关闭）。
4. 确保 Loon 脚本功能和 MITM 已启用，并已在 iOS 安装、信任 Loon 的 MITM 证书。

本地路径解析和导入界面需要在你的 Loon 上确认。如果本地脚本路径无法解析，可使用下面的远程地址方式。

### 远程订阅方式

将插件和 JS 放到你自己的 GitHub 仓库或 HTTPS 静态文件目录。公开文件只能含代码，令牌在 Loon 参数里填写。

在电脑运行下面的命令，将地址替换成你的真实静态文件目录（不含文件名）：

```powershell
node tools/build-plugin.cjs https://你的静态文件地址/目录
```

把生成的 `dist/quark-sync.plugin`、`dist/quark-sync.js` 放到该目录，再在 Loon 导入插件的 HTTPS 链接。生成工具会校验脚本引用替换结果且只写本地文件，不发布、不创建 GitHub 仓库。此方法也适用于迁移到自己的其他静态托管地址。

## 3. 各平台 Cookie / Token 获取指南（全 13 平台）

所有平台都提供 **Loon 自动抓取（推荐，免复制）** 和 **电脑浏览器手动获取** 两种方式。

### 通用前提（使用 Loon 自动抓取前检查）
1. 在 iOS 已安装并信任 Loon 的 MITM 根证书（设置 → 通用 → 关于本机 → 证书信任设置），并在 Loon 中开启 **MITM** 与 **脚本** 开关。
2. 在 `arcadia-sync.plugin` 参数里填好 **Arcadia 地址**、**Arcadia 令牌**，并打开你要抓取的那个平台开关。
3. **关于 App 与网页版**：大多数 App 会使用私有协议或证书固定（SSL Pinning），**优先用手机 Safari 打开网页版**（如果页面一直跳 App，点地址栏「大小 / 菜单 → 请求桌面网站」）；微信小程序类（赛默飞、顺丰）直接在微信里打开对应小程序即可。
4. **凭据失效后怎么更新**：不需要在 Arcadia 删旧变量，直接在原来那台手机上重新登录对应网页或小程序触发一次，Loon 会自动**原地覆盖**原槽位变量（若需 24 小时内强制重传，先点一次「Arcadia：清除本机全部去重记录」）。

---

### 3.1 夸克网盘（`QUARK_COOKIE`）
- **核心字段**：新版移动端 `kps` / `sign` / `vcode`（**2026 推荐**；同时兼容旧版网页 Cookie `__pus` + `__puus`）
- **Loon 自动抓取（推荐走夸克 App）**：
  1. 开启 `开启夸克采集`。
  2. 打开手机 **夸克 App** → 进入 **「网盘 → 领空间 / 每日签到」** 页面（命中 `drive-m.quark.cn/1/clouddrive/capacity/growth/info` 或 `sign` 时，插件会自动提取 `kps`、`sign`、`vcode`，验证存在 `cap_sign` 后自动同步到 `QUARK_COOKIE_*`）。
  3. 说明：夸克近年已将大部分账号的网盘容量签到迁移至移动端接口，网页版 `pan.quark.cn` 的接口常常返回 `code=0` 但不含 `cap_sign` 字段（因此优先用 App 签到页抓包）。
- **手动获取**：
  - 使用抓包工具抓取夸克 App 进入「领空间/签到」时发往 `drive-m.quark.cn/1/clouddrive/capacity/growth/info` 的完整链接（含 `kps`、`sign`、`vcode`），直接整条粘贴到 Arcadia `QUARK_COOKIE`（或填 `kps=...; sign=...; vcode=...`）即可。

### 3.2 赛默飞图书馆（`THERMO_TOKEN`）
- **核心字段**：请求头 `Authorization`（格式为 `Bearer eyJ...`）
- **Loon 自动抓取**：
  1. 开启 `开启赛默飞采集`。
  2. 打开微信，进入 **「色谱质谱应用图书馆」** 小程序并登录。
  3. 点击底部 **「我的」** 页面（触发 `cmdebook.thermofisher.com.cn/weixin/member`），收到同步通知即完成。
- **手动获取**：
  - 使用抓包工具抓取该小程序发往 `cmdebook.thermofisher.com.cn/weixin/` 的任意请求，复制请求头中的 `Authorization` 完整值（含 `Bearer ` 前缀）填入 `THERMO_TOKEN`。

### 3.3 京东（`JD_COOKIE`，仅 Loon 同步，供第三方库使用）
- **核心字段**：`pt_key=...; pt_pin=...;`
- **Loon 自动抓取**：
  1. 开启 `开启京东采集`。
  2. 用手机 Safari 访问 <https://m.jd.com> 或 <https://home.m.jd.com> 登录并点「我的」，或者直接打开 **京东 App** 进入「我的 / 领京豆」即可（覆盖 `m.jd.com`、`home.m.jd.com`、`wq.jd.com`、`me-api.jd.com`、`api.m.jd.com/client.action`）。
  3. 插件会自动精简提取 `pt_key` 和 `pt_pin`，并优先写入标准变量名 `JD_COOKIE`（方便直接在 Arcadia 配合 `6dylan6/jdpro`、`KingRan/KR` 等第三方库使用；多账号自动加后缀隔离）。
- **电脑手动获取**：
  1. Chrome/Edge 打开 <https://m.jd.com>，按 `F12` 切换到手机仿真视图并登录。
  2. 切换到 **Application（应用）→ Cookies → `https://m.jd.com`**。
  3. 分别复制 `pt_key` 和 `pt_pin` 的值，按格式 `pt_key=你的值; pt_pin=你的值;` 填入 Arcadia `JD_COOKIE`。
- **提示**：`pt_key` 有效期通常为 15–30 天，失效后重新打开 <https://home.m.jd.com> 即可自动覆盖更新；建议在第三方京东库中只开启少量低频签到任务以降低风控概率。

### 3.4 阿里云盘（`ALIPAN_REFRESH_TOKEN`）
- **核心字段**：`refresh_token`（纯字符串，不是 Cookie）
- **Loon 自动抓取**：
  1. 开启 `开启阿里云盘采集`。
  2. 用手机 Safari 打开一个 **无痕/私密浏览标签页**，先在浏览器菜单点 **「请求桌面网站」**，再访问 **`https://www.alipan.com/sign/in`** 完成登录（直接打开 `www.alipan.com` 移动页会只显示下载 App 页面而没有登录入口；如果原本已登录，单纯刷新不会重新请求令牌接口）。
- **电脑手动获取（最简单）**：
  1. Chrome/Edge 登录 <https://www.alipan.com/sign/in>。
  2. 按 `F12` → 切到 **Console（控制台）**，粘贴回车：
     ```js
     JSON.parse(localStorage.getItem('token')).refresh_token
     ```
  3. 复制输出的纯字符串（不含引号）填入 Arcadia `ALIPAN_REFRESH_TOKEN`。

### 3.5 天翼云盘（`CLOUD189_COOKIE`）
- **核心字段**：完整 Cookie（必须包含 `COOKIE_LOGIN_USER`）
- **Loon 自动抓取**：
  1. 开启 `开启天翼云盘采集`。
  2. 用手机 Safari 访问 <https://cloud.189.cn> 并登录（若跳转 App，点 **「请求桌面网站」**）。
  3. 进入网盘首页刷新（触发 `cloud.189.cn/api/portal/v2/getUserBriefInfo.action` 或 `api.cloud.189.cn/mkt/userSign`），验证通过即自动同步。
- **电脑手动获取**：
  1. Chrome/Edge 登录 <https://cloud.189.cn>。
  2. 按 `F12` → **Network** → 刷新页面 → 搜索 `getUserBriefInfo.action`。
  3. 复制请求头中完整的 `Cookie`（确认内含 `COOKIE_LOGIN_USER=`）填入 Arcadia `CLOUD189_COOKIE`。

### 3.6 网易云音乐（`NETEASE_COOKIE`）
- **核心字段**：`MUSIC_U`（推荐同时带上 `__csrf`）
- **Loon 自动抓取**：
  1. 开启 `开启网易云音乐采集`。
  2. 用手机 Safari 访问 <https://y.music.163.com/m/> 或 <https://music.163.com> 登录账号并刷新一次首页即可（无需切桌面版；已改为直接读取请求头 `MUSIC_U` 并主动调用账号接口验证后同步）。
- **电脑手动获取**：
  1. Chrome/Edge 登录 <https://music.163.com>。
  2. 按 `F12` → **Application → Cookies → `https://music.163.com`**。
  3. 复制 `MUSIC_U`（以及可选的 `__csrf`），填入 `MUSIC_U=你的值; __csrf=你的值`（只填 `MUSIC_U=你的值` 也可正常运行）到 Arcadia `NETEASE_COOKIE`。

### 3.7 顺丰速运（`SF_COOKIE`）
- **核心字段**：**优先抓顺丰官方长效重定向链接**（`https://mcs-mimp-web.sf-express.com/mcs-mimp/share/weChat|app/activityRedirect|shareRedirect...`，每天签到时会自动用该链接换取全新 `sessionId`，不会 1 小时过期）；同时兼容短效 `sessionId` Cookie
- **Loon 自动抓取**：
  1. 开启 `开启顺丰速运采集`。
  2. 打开 **顺丰速运 App** 或微信 **「顺丰速运+」** 小程序 → 进入 **「我的 → 会员 / 积分 / 每日签到 / 分享活动」** 页面，命中 `mcs-mimp-web.sf-express.com/mcs-mimp/share/.../(activityRedirect|shareRedirect|shareGiftReceiveRedirect)` 后会自动保存长效链接（并自动防止后续短效 `sessionId` 覆盖它）。
  3. 说明：顺丰单独的 `sessionId` Cookie 通常只有 1–2 小时有效期（过期会报 `code=100111`），所以建议优先触发一次「我的 → 积分/会员活动页」让插件抓到长效链接。
- **手动获取**：
  - 抓包顺丰小程序上述接口请求头里的完整 `Cookie`（必须包含 `sessionId=...`），或抓取顺丰会员页跳转时带参数的官方 `https://mcs-mimp-web.sf-express.com/mcs-mimp/...` 链接，直接填入 Arcadia `SF_COOKIE`。

### 3.8 森空岛 / 明日方舟（`SKLAND_TOKEN`）
- **核心字段**：鹰角通行证 `token`（纯字符串，即接口返回的 `data.content`）
- **Loon 自动抓取**：
  1. 开启 `开启森空岛采集`。
  2. 用手机 Safari 访问 <https://www.skland.com> 登录鹰角通行证。
  3. 登录成功后，在**同一个 Safari** 打开 <https://web-api.skland.com/account/info/hg> 一次，脚本会自动读取响应 JSON 里的 `data.content`、校验可用性并同步。
- **电脑手动获取（最简单）**：
  1. 浏览器登录 <https://www.skland.com>。
  2. 在同浏览器地址栏直接访问 <https://web-api.skland.com/account/info/hg>。
  3. 页面会显示一段 JSON，复制 `"content": "..."` 引号里的字符串填入 Arcadia `SKLAND_TOKEN`。

### 3.9 哔哩哔哩（`BILIBILI_COOKIE`）
- **核心字段**：完整 Cookie（必须包含 `SESSDATA`、`bili_jct`）
- **Loon 自动抓取**：
  1. 开启 `开启 B 站采集`。
  2. 用手机 Safari 访问 <https://www.bilibili.com>（点 **「请求桌面网站」**），登录并刷新首页。
  3. 命中 `api.bilibili.com/x/web-interface/nav` 后验证登录态并自动同步。
- **电脑手动获取**：
  1. Chrome/Edge 登录 <https://www.bilibili.com>。
  2. 按 `F12` → **Network** → 刷新页面 → 搜索 `nav`（找到 `api.bilibili.com/x/web-interface/nav`）。
  3. 复制请求头中的完整 `Cookie`（确认包含 `SESSDATA` 和 `bili_jct`）填入 Arcadia `BILIBILI_COOKIE`。

### 3.10 百度贴吧（`TIEBA_COOKIE`）
- **核心字段**：`BDUSS`（支持完整 Cookie，也支持只填裸 `BDUSS` 值）
- **Loon 自动抓取**：
  1. 开启 `开启贴吧采集`。
  2. 用手机 Safari 访问 <https://tieba.baidu.com> 登录账号并刷新首页（触发 `tieba.baidu.com/dc/common/tbs` 或 `tieba.baidu.com/mo/q/newmoindex`）。
- **电脑手动获取**：
  1. Chrome/Edge 登录 <https://tieba.baidu.com>。
  2. 按 `F12` → **Application → Cookies → `https://tieba.baidu.com`**。
  3. 复制 `BDUSS` 的值，直接填入 `BDUSS=你的值`（或直接填裸 `BDUSS` 字符串、或整条 Cookie）到 Arcadia `TIEBA_COOKIE`。

### 3.11 V2EX（`V2EX_COOKIE`）
- **核心字段**：完整 Cookie（必须包含 `A2`）
- **Loon 自动抓取**：
  1. 开启 `开启 V2EX 采集`。
  2. 用手机 Safari 登录 <https://www.v2ex.com>。
  3. 直接访问每日登录奖励页 <https://www.v2ex.com/mission/daily> 一次，验证通过即自动同步。
- **电脑手动获取**：
  1. 浏览器登录 <https://www.v2ex.com> 后访问 <https://www.v2ex.com/mission/daily>。
  2. 按 `F12` → **Network** → 点选 `daily` 文档请求 → 复制请求头中的完整 `Cookie`（确认包含 `A2=`）填入 Arcadia `V2EX_COOKIE`。
- **提示**：若 Arcadia 所在服务器 IP 触发 Cloudflare 盾或人机校验，脚本会主动报错停止而不会尝试绕过。

### 3.12 OPPO 商城 / 一加（`OPPO_COOKIE`）
- **核心字段**：`NEWOPPOSID`（或 `TOKENSID`）+ `openid` + `activityId`（自动从小程序签到页采集；活动换期时支持自动从活动页重新发现 `activityId`）
- **Loon 自动抓取**：
  1. 开启 `开启 OPPO 商城采集`。
  2. 打开微信 **「OPPO 商城」** 小程序（或 OPPO 商城 App），登录欢太账号并进入 **「每日签到 / 领积分」** 页面。
  3. 命中 `hd.opposhop.cn/api/cn/oapi/marketing/cumulativeSignIn/getSignInDetail`（或 `msec.opposhop.cn`）后，自动提取 `NEWOPPOSID`、`openid`、`activityId` 并验证同步到 `OPPO_COOKIE_*`。
- **手动获取**：
  - 抓包「OPPO 商城」小程序进入签到页的 `getSignInDetail?activityId=...` 请求，将请求头里的 `NEWOPPOSID`、`openid` 与 URL 中的 `activityId` 按格式填入 Arcadia `OPPO_COOKIE`：`NEWOPPOSID=xxx; openid=xxx; activityId=xxx; s_channel=program_wx`。

### 3.13 中青看点（`YOUTH_HEADER` + 可选 `YOUTH_READ` / `YOUTH_TIME` / `YOUTH_EGG`）
- **核心字段**：
  - `YOUTH_HEADER`（必需）：`&uid=...&cookie=...&cookie_id=...`
  - `YOUTH_READ`（可选，多篇自动 `&` 拼接）：阅读文章/视频的 `zqkd_param=` 或 `p=` 参数（抓越多篇阅读收益越高）
  - `YOUTH_TIME`（可选）：阅读时长 `user/stay.json` 的请求体
  - `YOUTH_EGG` / `YOUTH_REWARD`（可选，多个自动 `&` 拼接）：新版 App 通用任务领奖接口 `V5/CommonReward/toGetReward.json` 的 `zqkd_param=` 请求体（如 `抽奖赚 100/100 +200` 等任务页「领取」按钮）
- **Loon 自动抓取（一键开关全自动）**：
  1. 打开 `开启中青看点采集`。
  2. 打开手机 **中青看点 App** → 点底栏 **「我的」** → 点一下顶部的 **「总青豆 / 收益明细 / 提现」** 或 **「阅读时长」**（命中 `kd.youth.cn/html/income/index.html`、`wap/user/balance`、`user/read_timer` 即刻自动校验并同步 `YOUTH_HEADER_*`）。
  3. 再随意点开 **3–10 篇文章或小视频**（每篇停留到倒计时转圈进豆，命中 `kandian.wkandian.com/v5/article/complete.json` 或 `info.json` 时会自动去重追加到同后缀的 `YOUTH_READ_*`）。
  4. （可选）在 App 任务页手动点一次已完成的 **「领取」** 按钮（如 `抽奖赚 100/100 +200`），命中 `kandian.wkandian.com/V5/CommonReward/toGetReward.json` 后会自动去重追加到同后缀的 `YOUTH_EGG_*`（脚本每轮转盘后自动重放，可用 `YOUTH_EGG_COUNT=0` 关闭）。
- **从 `elecV2P` 直接迁移（免重新抓包）**：
  - 打开 `elecV2P` 后台「STORE」页（或群晖映射目录 `elecV2P/script/Store/`），把原 `youthheader_zq` 填入 Arcadia `YOUTH_HEADER`、`youth_autoread`（或 `zqgetbody_body`）填入 `YOUTH_READ`、`autotime_zq`（或 `readtime_zq`）填入 `YOUTH_TIME` 即可无缝接管。
- **Arcadia 全自动满收益定时任务（免手动建任务）**：
  - 打开 `开启中青看点采集` 后，在 Loon 点一次 **「Arcadia：一键初始化任务并测试连接」**，会自动帮你建好 2 条多账号中青定时任务（自动扫描所有 `YOUTH_HEADER*` / `YOUTH_READ*` / `YOUTH_TIME*` / `YOUTH_EGG*` 槽位）：
    - `中青看点多账号定时任务（宝箱/转盘/领奖）`（Cron `5 0,2,4,6,7,9,11,13,15,17,19,21,23 * * *`）：每天 13 轮 × 10 次转盘 = 稳稳跑满 **抽奖赚 100/100 +200**、4 个转盘宝箱、时段宝箱、**看福利视频 5/5 +150**、**打卡赚钱**（每晚 23:05 自动报名，次日 06:05 / 07:05 双保险自动早起打卡并分享；如不想参与可在 Arcadia 设 `YOUTH_PUNCH_CARD=false`）、**砸小视频金蛋**（若已抓 `YOUTH_EGG`，每轮自动重放 2 次并在满 6/6 后自动领取 `+200` 任务奖，可用 `YOUTH_EGG_COUNT=0` 关闭），并自动领取阅读 20 篇/5 分钟/60 分钟完成奖励
    - `中青看点多账号定时阅读（刷满60分钟+20篇）`（Cron `*/15 7-23 * * *`）：早 7 点至晚 11 点每 15 分钟分批读 3 篇并上报阅读时长（自动跑满 **阅读文章 20/20 +200** 与 **阅读 5 分钟/60 分钟 +450**，满 65 分钟后自动停止多余时长上报；同时支持采集小视频 `article/complete.json`）

> 隐私说明：Loon 插件仅读取上述特定认证接口的最小必要凭据，不读取其他站点、请求体或网盘文件内容，也不在日志或本地持久化中保存明文 Cookie/Token。Cookie/Token 本身拥有账号登录权限，请勿泄露给他人，分享 Arcadia 面板日志前也请先脱敏。

## 4. 配置服务器签到

1. 把 `quark-checkin.cjs` 导入 Arcadia 的代码文件目录。
2. 使用 **Node.js 18+** 运行。第一次在 Arcadia 的代码运行入口带参数 `--check` 执行，只查询凭据、今日签到状态及容量摘要。
3. 检查成功后，运行同一个文件且不带参数，执行一次签到。已经签到的账号不会重复提交。
4. 在 Arcadia 定时任务界面选择该代码文件、Node.js 运行方式，设为每天一次，例如 `15 8 * * *`。确认面板时区符合你的预期。

运行命令的等价形式如下，但应通过 **会加载面板环境变量的 Arcadia 运行入口** 执行；单独在容器终端执行 `node` 不一定继承面板环境变量：

```text
node quark-checkin.cjs --check
node quark-checkin.cjs
node quark-checkin.cjs --env MY_QUARK_COOKIE
node quark-checkin.cjs --check --json
```

默认读取 `QUARK_COOKIE`。如在插件里改了变量名，可通过 `--env 变量名` 参数或设置环境变量 `QUARK_ENV_NAME` 指定读取目标，无需手动映射变量。不要把凭据直接放进命令行参数或脚本源码。

签到脚本执行：查询状态 → 未签到则提交一次 → 再查状态确认。成功后会输出今日签到结果、容量奖励、周期进度、已用/总容量与会员等级摘要（支持 `--json` 结构化输出，不含 Cookie 原文）。网络错误、业务错误和响应结构变化会以非零退出码结束。没有自动高频重试、抽奖、广告任务或文件操作。结果写到任务日志，可在 Arcadia 配置你已有的任务通知。

## 5. 赛默飞图书馆（Loon 抓 Token → Arcadia 多账号签到）

### 在 iPhone Loon 安装赛默飞同步插件

- [在 iPhone 中打开 Loon 并导入赛默飞同步插件](https://www.nsloon.com/openloon/import?plugin=https%3A%2F%2Fraw.githubusercontent.com%2Fjclime4p%2Floon-quark-sync%2Fmain%2Fthermo-sync.plugin)
- [赛默飞插件原始地址](https://raw.githubusercontent.com/jclime4p/loon-quark-sync/main/thermo-sync.plugin)

配置步骤：
1. 填写与夸克相同的 **Arcadia 地址**（HTTPS）和 **Arcadia 令牌**（`env:query`、`env:manage`）。
2. **多账号配置**：
   - 第 1 台手机 / 主号：环境变量名填 `THERMO_TOKEN`（默认）。
   - 第 2 台手机 / 副号：环境变量名填 `THERMO_TOKEN_2`（可继续 `THERMO_TOKEN_3`、`THERMO_TOKEN_B` 等）。
   - 若手动管理，也可在同一个 `THERMO_TOKEN` 变量中用换行或 `&&` 分隔多个 Token，支持 `备注#Bearer xxx` 格式。
3. 运行插件内 **「赛默飞：测试 Arcadia 连接与状态」** 确认无误后，开启 **「开启赛默飞采集」**。
4. 打开微信「色谱质谱应用图书馆」小程序进入「我的」页面，收到同步成功通知即可（插件同时含 `/weixin/member` 响应补记规则）。

### 在 Arcadia 运行多账号赛默飞签到

```text
node scripts/thermo-checkin.cjs --check
node scripts/thermo-checkin.cjs
node scripts/thermo-checkin.cjs --env THERMO_TOKEN_2 --check
```

- 默认自动扫描 `THERMO_TOKEN` 及所有 `THERMO_TOKEN_*` 环境变量，按序独立执行，单个账号过期不阻断其余账号。
- 每周自动刷新一次全量应用/产品 ID 池，并将目录池与**按账号哈希隔离的已用 ID 记录**持久化到 `scripts/.thermo-state.json`（不写入任何明文 Token，可通过 `--state-file` 或 `THERMO_STATE_FILE` 自定义路径）。
- 完整保留 9 项每日积分场景（登录、分享 7 天窗口去重、浏览 PDF、收藏、5 次浏览）、重复提示自动换 ID 重试（最多 8 次）与防风控随机延时。

## 6. 其他内置自动签到脚本（Arcadia Node.js 18+）

项目同时收录了 2025–2026 社区中协议清晰、收益稳定、无需验证码绕过、零 npm 依赖的多个高价值自动签到脚本。每个脚本均可**单文件复制到 Arcadia 独立运行**，也可整库订阅后用 `checkin-all.cjs` 一条定时任务统一调度。

| 平台 | 脚本文件 | 默认环境变量 | 关键凭据与获取方式 | 支持参数 |
| --- | --- | --- | --- | --- |
| 夸克网盘 | `quark-checkin.cjs` | `QUARK_COOKIE` | Loon 自动同步或网页 Cookie（含 `__pus`、`__puus`） | `--check` `--env` `--json` |
| 赛默飞图书馆 | `scripts/thermo-checkin.cjs` | `THERMO_TOKEN` / `THERMO_TOKEN_*` | Loon 自动同步或小程序 Bearer Token（支持多账号） | `--check` `--env` `--no-scan` `--state-file` `--delay-ms` `--json` |
| 阿里云盘 | `scripts/alipan-checkin.cjs` | `ALIPAN_REFRESH_TOKEN` | Loon 响应自动采集，或网页控制台 `JSON.parse(localStorage.token).refresh_token` | `--check` `--claim-all` `--env` `--json` |
| 天翼云盘 | `scripts/cloud189-checkin.cjs` | `CLOUD189_COOKIE` | Loon 自动采集或网页 Cookie（含 `COOKIE_LOGIN_USER`） | `--check` `--env` `--json` |
| 网易云音乐 | `scripts/netease-checkin.cjs` | `NETEASE_COOKIE` | Loon 响应自动采集或网页 Cookie（含 `MUSIC_U`） | `--check` `--env` `--json` |
| 顺丰速运 | `scripts/sf-checkin.cjs` | `SF_COOKIE` | Loon 优先自动采集长效重定向链接（兼容短效 `sessionId` Cookie） | `--check` `--env` `--json` |
| OPPO 商城 | `scripts/oppo-checkin.cjs` | `OPPO_COOKIE` | Loon 自动采集微信小程序 `NEWOPPOSID` + `openid` + `activityId`（兼容 `TOKENSID`） | `--check` `--env` `--json` |
| 中青看点 | `scripts/youth-checkin.cjs` / `scripts/youth-read.cjs` | `YOUTH_HEADER`（配对 `YOUTH_READ`、`YOUTH_TIME`） | Loon 自动采集任务中心 Header、多篇阅读包（自动去重追加）与阅读时长 | `--check` `--rotary` `--batch` `--env` `--json` |
| 哔哩哔哩 | `scripts/bilibili-checkin.cjs` | `BILIBILI_COOKIE` | Loon 自动采集或网页 Cookie（含 `SESSDATA`、`bili_jct`），覆盖直播与漫画 | `--check` `--no-live` `--no-manga` `--env` `--json` |
| 百度贴吧 | `scripts/tieba-checkin.cjs` | `TIEBA_COOKIE` | Loon 自动采集或网页完整 Cookie / 裸 `BDUSS` | `--check` `--max 50` `--delay-ms 800` `--env` `--json` |
| 森空岛（明日方舟） | `scripts/skland-checkin.cjs` | `SKLAND_TOKEN` | Loon 响应自动采集，或访问 `https://web-api.skland.com/account/info/hg` 取得的 token | `--check` `--env` `--json` |
| V2EX | `scripts/v2ex-checkin.cjs` | `V2EX_COOKIE` | Loon 自动采集或网页 Cookie（含 `A2`） | `--check` `--env` `--json` |
| 京东（仅 Loon 同步） | 配合 Arcadia 第三方库 | `JD_COOKIE` | Loon 采集 `pt_key` + `pt_pin` 自动同步，供 `6dylan6/jdpro` 等库使用（建议只开少量低频签到防黑号） | — |

### 统一聚合运行与异常通知

在 Arcadia 配置好需要的环境变量（或通过 `arcadia-sync.plugin` 自动同步），每天由自动创建的定时任务运行 `checkin-all.cjs`：

```text
node checkin-all.cjs --list
node checkin-all.cjs --check
node checkin-all.cjs
node checkin-all.cjs --only quark,thermo,bilibili
node checkin-all.cjs --skip v2ex --delay-ms 2000 --json
```

异常推送通知（零依赖，默认仅在有平台/账号失败时推送；设置 `NOTIFY_ON_SUCCESS=true` 或传 `--notify-always` 可每日推送汇总）：
- **Bark（推荐 iPhone）**：设置 `BARK_URL`（如 `https://api.day.app/你的Key`，可直接在 Loon 一体化插件参数里填写自动同步）
- **Arcadia 消息中心**：设置 `ARCADIA_NOTIFY_TOKEN`（自动发往本地 `http://127.0.0.1:5678/api/open/message/v1/create`，按 Arcadia 后台告警规则转发至企微/钉钉/Telegram）
- **Telegram Bot**：设置 `TG_BOT_TOKEN` + `TG_CHAT_ID`
- **通用 Webhook**：设置 `NOTIFY_WEBHOOK_URL`（HTTPS POST JSON）

安全与风控约定：
- 所有脚本均使用内置 `fetch` / `node:crypto`，零第三方依赖、强制 HTTPS，不打印任何 Cookie/Token/响应原文。
- 遇到验证码、Cloudflare 拦截（如 V2EX）或风控状态码（如 B 站 HTTP 412、贴吧 `code=2150040`）会立即停止并报错，绝不尝试绕过或死循环重试。
- 强风控/依赖动态逆向签名或人机验证的站点（如掘金 `a_bogus`、什么值得买动态 APK 密钥等）未直接纳入纯 HTTP 脚本，避免高失效率和账号风险。

## 参数与运行行为

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| 开启夸克采集 | 关闭 | 控制请求脚本是否运行 |
| Arcadia 地址 | 空 | `https://你的面板` 或以 `/api/open` 结尾的完整基址；支持反向代理路径前缀与端口校验 |
| Arcadia 令牌 | 空 | 通过 `api-token` 请求头发送，不拼入 URL |
| 环境变量名 | `QUARK_COOKIE` | 一个账号槽位 |
| 同步结果通知 | 开启 | 成功或失败通知，不显示 Cookie 原文 |
| 尝试间隔 | 60 秒 | 最小 30、最大 3600；相邻尝试限频 |

- 去重摘要基于核心网页鉴权凭据（`__pus`、`__puus`），避免浏览器追踪类非鉴权 Cookie 频繁变化引发重复上传；相同凭据成功同步后 24 小时内不重复访问服务器，24 小时后在下次命中时核对。
- 核心凭据变化或切换账号时按尝试间隔同步。失败后不写成功记录，下次打开页面再试。服务恢复后需要再次触发采集。
- 本地仅保存凭据摘要、时间和短期运行标记；不另存 Cookie 原文。上传令牌仍保存在 Loon 插件参数里。
- 「夸克：测试 Arcadia 连接与状态」仅向 Arcadia 发起只读查询，验证 HTTPS 连通性、令牌权限、目标变量托管状态与本地最近同步时间，不修改面板变量。
- 「夸克：清除去重记录后重新采集」清除当前目的地的本地成功/尝试与通知限频记录；然后重新打开夸克页面。它不会删除面板变量，也不会上传旧凭据。
- 上传请求启用证书验证并禁止自动重定向，避免把令牌转发到其他地址。
- 拦截脚本会等待验证与上传，正常请求可能短暂延迟；单次 HTTP 超时按剩余预算动态限制在 1 至 4 秒内，整体 13 秒保护退出，原请求原样放行。此版没有可在 `$done` 后可靠继续工作的后台上传队列。
- 开关关闭只停止脚本，MITM 域名仍在插件配置中；若要停止这几个域名的解密，禁用整个插件，并检查其他插件是否仍包含这些域名。
- Loon 的同阶段脚本只执行第一条匹配规则；若别的插件也匹配这些接口，需要调整冲突规则。
- 此版面向一台手机、一个账号；本地短期标记不是跨设备事务锁，不支持多设备并发更新同一变量。

## 常见问题

| 现象 | 检查 |
| --- | --- |
| 一直没有通知 | 开关、MITM 信任、脚本文件路径、是否触发列出的接口、是否被其他脚本优先匹配 |
| 不确定面板配置是否正确 | 先在 Loon 手动运行「夸克：测试 Arcadia 连接与状态」检查地址、证书、令牌与变量状态 |
| 缺少网页版凭据 | 登录网页版；App 的 Token 不能直接作为网页版 Cookie |
| Arcadia 鉴权或业务失败 | 地址、令牌权限（`env:query`、`env:manage`）、面板版本和 JSON 响应类型；不要仅看 HTTP 200 |
| 已有同名变量未交由插件管理 | 确认是单账号普通变量后按第 1 节设置描述标记 |
| 同步成功但签到失败 | 先用 `--check` 检查服务器端凭据和错误码；服务器 IP/接口变化仍可能导致失败 |
| 手机刚切换账号没有立刻同步 | 等待尝试间隔后重新打开页面，或手动清除去重记录 |

## 开发与验证

```powershell
node --test tests/*.test.cjs
```

测试使用虚构 Cookie/Token、内存存储和模拟 HTTP，不需要真实账号。覆盖 11 平台一体化 Loon 同步与自动建任务、每机永久槽位与失效重登原地覆盖、6 路并发防重、10 平台服务端签到（含赛默飞多账号持久化 ID 去重、网易云纯内置 weapi、顺丰 MD5 签名、森空岛 HMAC-SHA256+MD5 签名）、统一聚合调度与多通道异常通知、构建工具和插件/脚本正则一致性（共 76 项测试）。测试通过不能证明手机抓取接口或真实各平台服务可用。

协议参考（核对日期 2026-09-17）：

- [Loon Script 与参数语法](https://nsloon.app/docs/Script/script_v2/)
- [Loon Script API](https://nsloon.app/docs/Script/script_api/)
- [Arcadia OpenAPI](https://arcadia.cool/docs/openapi)
- [Arcadia 环境变量接口实现](https://github.com/SuperManito/Arcadia/blob/main/backend/api/routes/env.ts)
- [Arcadia 响应码定义](https://github.com/SuperManito/Arcadia/blob/main/backend/utils/statusCode.ts)
- [夸克签到接口参考](https://github.com/agluo/ql-script-hub/blob/master/quark_signin.py)

Arcadia OpenAPI 文档写成功码 `0`，当前源码写 `1`；本项目要求 `type === "success"`、成功码为 `0` 或 `1` 且存在 `result`，再对写入值做读回核对。其查询文档与源码的 `data` 数组/对象差异也均作了兼容。来源仅用于协议核对，本包没有打包或自动执行第三方远程脚本。
