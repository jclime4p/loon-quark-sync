# 夸克凭据同步：Loon → Arcadia

版本：0.1.0（单账号联调版）。手机获取并同步凭据，Arcadia 定时执行容量签到。

**已完成代码和模拟测试，尚未通过 iPhone Loon、真实 Arcadia 或真实夸克账号联调。** 私有签到接口可能变化；“上传成功”仅表示面板变量已核对，不表示当天签到已经完成。

## 包含文件

| 文件 | 放在哪里 | 用途 |
| --- | --- | --- |
| `quark-sync.plugin` | Loon | 参数界面、采集规则、MITM 域名 |
| `quark-sync.js` | Loon 本地脚本或自己的静态托管 | 验证 Cookie、上传、去重 |
| `quark-checkin.cjs` | Arcadia | 独立 Node.js 签到脚本，不需要 npm 依赖 |
| `tools/build-plugin.cjs` | 电脑，可选 | 生成使用远程脚本地址的插件文件 |

## 1. 准备 Arcadia

1. 需要一个手机可访问、TLS 证书有效的 **HTTPS** 面板地址。填写自己的实例，不是 `arcadia.cool` 官网。不支持明文 HTTP 或忽略证书校验。
2. 在「个人设置 → 令牌管理」创建专用令牌，只授予 `env:query`、`env:manage`。这两个权限属于环境变量类别，**不是只限定某个变量的权限**。
3. 默认环境变量为 `QUARK_COOKIE`。如果不存在，插件会创建一个启用的普通变量。
4. 已有同名变量时，插件默认拒绝接管。确认它只存放你要同步的这一个账号后，在面板将它的**描述**改为精确文本 `loon-quark-sync:v1`，保持启用。不要对多账号变量或复合变量这样操作。

插件只更新匹配名称、属于自己管理的单账号普通变量。不会删除变量、启用已禁用变量或覆盖复合变量。此版是一个账号槽位：**切换夸克账号后重新采集，会替换这个槽位里的原账号**，不会自动追加账号。

注意：核对到的 Arcadia 当前主分支在环境变量创建/更新时，将数据写入服务端日志，其中可能含变量值。插件本身不打印凭据，但不能控制面板日志；限制面板日志和备份的访问，分享日志前脱敏。

## 2. 安装到 Loon

要求 Loon 3.5.1 (983) 或更新版本，使用新版 Script 参数语法。

### 从 GitHub 安装

仓库公开并推送后，使用以下链接：

- [在 iPhone 中打开 Loon 并导入](https://www.nsloon.com/openloon/import?plugin=https%3A%2F%2Fraw.githubusercontent.com%2Fjclime4p%2Floon-quark-sync%2Fmain%2Fquark-sync.plugin)
- [插件原始地址（可复制到 Loon 导入）](https://raw.githubusercontent.com/jclime4p/loon-quark-sync/main/quark-sync.plugin)
- [项目仓库](https://github.com/jclime4p/loon-quark-sync)

插件已引用同一仓库中的远程 JS，不需要另外导入脚本。导入后填写自己的 HTTPS 面板地址和令牌，再开启采集；令牌只保存在你自己的 Loon 参数中。

### 本地测试

1. 将 `quark-sync.js` 导入/保存到 Loon 可引用的本地脚本目录，文件名保持一致。
2. 复制一份 `quark-sync.plugin`，将两处 `script("https://raw.githubusercontent.com/jclime4p/loon-quark-sync/main/quark-sync.js", ...)` 的远程地址改为 `quark-sync.js`，再导入该本地测试配置；若本地保存位置不同，改用对应路径。
3. 在插件参数中填写面板地址和令牌，再打开「开启夸克采集」。默认关闭。
4. 确保 Loon 脚本功能和 MITM 已启用，并已在 iOS 安装、信任 Loon 的 MITM 证书。

本地路径解析和导入界面需要在你的 Loon 上确认。如果本地脚本路径无法解析，可使用下面的远程地址方式。

### 远程订阅方式

将插件和 JS 放到你自己的 GitHub 仓库或 HTTPS 静态文件目录。公开文件只能含代码，令牌在 Loon 参数里填写。

在电脑运行下面的命令，将地址替换成你的真实静态文件目录（不含文件名）：

```powershell
node tools/build-plugin.cjs https://你的静态文件地址/目录
```

把生成的 `dist/quark-sync.plugin`、`dist/quark-sync.js` 放到该目录，再在 Loon 导入插件的 HTTPS 链接。生成工具只写本地文件，不发布、不创建 GitHub 仓库。此方法也适用于迁移到自己的其他静态托管地址。

## 3. 在手机获取夸克凭据

1. 开启采集后，在手机浏览器访问 <https://pan.quark.cn>，登录自己的账号。若移动网页只提示打开 App，可尝试「请求桌面网站」。
2. 进入网盘并刷新，触发账号信息接口；或者在夸克 App 打开网盘容量/签到页面。
3. 命中下列接口，且请求包含网页版 `__pus`、`__puus` 时才处理：
   - `pan.quark.cn/account/info`
   - `drive-pc.quark.cn/1/clouddrive/capacity/growth/info`
   - `drive-m.quark.cn/1/clouddrive/capacity/growth/info`
4. 脚本会先调用夸克容量查询接口验证凭据，再查询/写入 Arcadia，写入后重新查询核对。
5. 收到「Cookie 已验证并同步」通知后，在面板查看 `QUARK_COOKIE` 是否更新。

App 可能使用不同认证字段、证书绑定或不同接口，此版不承诺“打开 App 就一定抓到”。没有匹配请求就不会弹通知；不要把未抓到误判成上传失败。可先用网页版联调。

仅上传上述接口请求所带的 Cookie，不读取请求体、文件内容或其他站点凭据。当前保留该接口 Cookie 的全部字段，以兼容服务端认证；Cookie 本身具有登录权限。

## 4. 配置服务器签到

1. 把 `quark-checkin.cjs` 导入 Arcadia 的代码文件目录。
2. 使用 **Node.js 18+** 运行。第一次在 Arcadia 的代码运行入口带参数 `--check` 执行，只查询凭据和今日签到状态。
3. 检查成功后，运行同一个文件且不带参数，执行一次签到。已经签到的账号不会重复提交。
4. 在 Arcadia 定时任务界面选择该代码文件、Node.js 运行方式，设为每天一次，例如 `15 8 * * *`。确认面板时区符合你的预期。

运行命令的等价形式如下，但应通过 **会加载面板环境变量的 Arcadia 运行入口** 执行；单独在容器终端执行 `node` 不一定继承面板环境变量：

```text
node quark-checkin.cjs --check
node quark-checkin.cjs
```

默认只读取 `QUARK_COOKIE`。如在插件里改了变量名，需要在任务运行环境把对应值映射为 `QUARK_COOKIE`。不要把凭据直接放进命令行参数或脚本源码。

签到脚本执行：查询状态 → 未签到则提交一次 → 再查状态确认。网络错误、业务错误和响应结构变化会以非零退出码结束。没有自动高频重试、抽奖、广告任务或文件操作。结果写到任务日志，可在 Arcadia 配置你已有的任务通知。

## 参数与运行行为

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| 开启夸克采集 | 关闭 | 控制请求脚本是否运行 |
| Arcadia 地址 | 空 | `https://你的面板` 或以 `/api/open` 结尾的完整基址；支持反向代理路径前缀 |
| Arcadia 令牌 | 空 | 通过 `api-token` 请求头发送，不拼入 URL |
| 环境变量名 | `QUARK_COOKIE` | 一个账号槽位 |
| 同步结果通知 | 开启 | 成功或失败通知，不显示 Cookie 原文 |
| 尝试间隔 | 60 秒 | 最小 30、最大 3600；相邻尝试限频 |

- 相同 Cookie 成功同步后，24 小时内不重复访问服务器；24 小时后仅在下次命中时核对，不定时唤醒手机。
- Cookie 变化时按尝试间隔同步。失败后不写成功记录，下次打开页面再试。服务恢复后需要再次触发采集。
- 本地仅保存凭据摘要、时间和短期运行标记；不另存 Cookie 原文。上传令牌仍保存在 Loon 插件参数里。
- 「夸克：清除去重记录后重新采集」只清除当前目的地的本地成功/尝试记录；然后重新打开夸克页面。它不会删除面板变量，也不会上传旧凭据。
- 上传请求启用证书验证并禁止自动重定向，避免把令牌转发到其他地址。
- 拦截脚本会等待验证与上传，正常请求可能短暂延迟；单次 HTTP 超时 2.5 秒，整体 13 秒保护退出，原请求原样放行。此版没有可在 `$done` 后可靠继续工作的后台上传队列。
- 开关关闭只停止脚本，MITM 域名仍在插件配置中；若要停止这几个域名的解密，禁用整个插件，并检查其他插件是否仍包含这些域名。
- Loon 的同阶段脚本只执行第一条匹配规则；若别的插件也匹配这些接口，需要调整冲突规则。
- 此版面向一台手机、一个账号；本地短期标记不是跨设备事务锁，不支持多设备并发更新同一变量。

## 常见问题

| 现象 | 检查 |
| --- | --- |
| 一直没有通知 | 开关、MITM 信任、脚本文件路径、是否触发列出的接口、是否被其他脚本优先匹配 |
| 缺少网页版凭据 | 登录网页版；App 的 Token 不能直接作为网页版 Cookie |
| Arcadia 业务失败 | 地址、令牌权限、面板版本和 JSON 响应类型；不要仅看 HTTP 200 |
| 已有同名变量未交由插件管理 | 确认是单账号普通变量后按第 1 节设置描述标记 |
| 同步成功但签到失败 | 先用 `--check` 检查服务器端凭据；服务器 IP/接口变化仍可能导致失败 |
| 手机刚切换账号没有立刻同步 | 等待尝试间隔后重新打开页面，或手动清除去重记录 |

## 开发与验证

```powershell
node --test tests/sync.test.cjs tests/checkin.test.cjs
```

测试使用虚构 Cookie、内存存储和模拟 HTTP，不需要真实账号。覆盖新建/更新与读回、两个已知成功码、鉴权/HTTP/业务错误、Cookie 规范化、失败限频、目的地隔离、变量保护、超时结束、仅检查模式、签到后验证和 Cookie 轮换。测试通过不能证明手机抓取接口或真实签到服务可用。

协议参考（核对日期 2026-09-17）：

- [Loon Script 与参数语法](https://nsloon.app/docs/Script/script_v2/)
- [Loon Script API](https://nsloon.app/docs/Script/script_api/)
- [Arcadia OpenAPI](https://arcadia.cool/docs/openapi)
- [Arcadia 环境变量接口实现](https://github.com/SuperManito/Arcadia/blob/main/backend/api/routes/env.ts)
- [Arcadia 响应码定义](https://github.com/SuperManito/Arcadia/blob/main/backend/utils/statusCode.ts)
- [夸克签到接口参考](https://github.com/agluo/ql-script-hub/blob/master/quark_signin.py)

Arcadia OpenAPI 文档写成功码 `0`，当前源码写 `1`；本项目要求 `type === "success"`、成功码为 `0` 或 `1` 且存在 `result`，再对写入值做读回核对。其查询文档与源码的 `data` 数组/对象差异也均作了兼容。来源仅用于协议核对，本包没有打包或自动执行第三方远程脚本。
