/* Run on Arcadia with Node.js >= 18. No npm dependencies. */
"use strict";
const NAV_URL = "https://api.bilibili.com/x/web-interface/nav";
const REWARD_URL = "https://api.bilibili.com/x/member/web/exp/reward";
const LIVE_INFO_URL = "https://api.live.bilibili.com/xlive/web-ucenter/v1/sign/WebGetSignInfo";
const LIVE_SIGN_URL = "https://api.live.bilibili.com/xlive/web-ucenter/v1/sign/DoSign";
const MANGA_INFO_URL = "https://manga.bilibili.com/twirp/activity.v1.Activity/GetClockInInfo";
const MANGA_SIGN_URL = "https://manga.bilibili.com/twirp/activity.v1.Activity/ClockIn";
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

function credential(raw, envName = "BILIBILI_COOKIE") {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 16384 || /[\r\n\x00]|&&/.test(raw)) {
    throw new Error(`请配置单账号 ${envName}，不支持多账号拼接`);
  }
  const fields = new Map();
  for (const part of raw.split(";")) {
    if (!part.trim()) continue;
    const at = part.indexOf("=");
    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (at < 1 || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) {
      throw new Error("Cookie 字段不合法或重复");
    }
    if (fields.has(name)) {
      if (name === "SESSDATA" || name === "bili_jct") throw new Error("Cookie 字段不合法或重复");
      continue;
    }
    fields.set(name, value);
  }
  if (!fields.get("SESSDATA") || !fields.get("bili_jct")) {
    throw new Error("缺少 B 站 SESSDATA 或 bili_jct，请重新获取网页 Cookie");
  }
  return Array.from(fields, ([key, value]) => key + "=" + value).join("; ");
}

function parseCliArgs(argv, env = process.env) {
  let checkOnly = false;
  let live = false;
  let manga = true;
  let json = false;
  let help = false;
  let envName = (env && typeof env.BILIBILI_ENV_NAME === "string" && env.BILIBILI_ENV_NAME.trim())
    ? env.BILIBILI_ENV_NAME.trim()
    : "BILIBILI_COOKIE";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") checkOnly = true;
    else if (arg === "--live") live = true;
    else if (arg === "--no-live") live = false;
    else if (arg === "--no-manga") manga = false;
    else if (arg === "--json") json = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--env") {
      if (i + 1 >= argv.length) throw new Error("参数 --env 缺少环境变量名");
      envName = argv[++i].trim();
    } else if (arg.startsWith("--env=")) {
      envName = arg.slice("--env=".length).trim();
    } else {
      throw new Error("未知参数：" + arg);
    }
  }
  if (!ENV_NAME_RE.test(envName)) throw new Error("环境变量名不合法，仅允许字母、数字和下划线");
  return { checkOnly, live, manga, json, help, envName };
}

async function checkin({ cookie, checkOnly = false, live = false, manga = true, fetchImpl = globalThis.fetch, timeoutMs = 15000, envName = "BILIBILI_COOKIE" }) {
  const cookieHeader = credential(cookie, envName);

  async function callJson(url, { method = "GET", referer = "https://www.bilibili.com/", origin, body, allowStatus = [] } = {}) {
    let response;
    try {
      const headers = {
        Cookie: cookieHeader,
        Accept: "application/json",
        Referer: referer,
        "User-Agent": UA
      };
      if (origin) headers.Origin = origin;
      if (body !== undefined) headers["Content-Type"] = "application/json";
      response = await fetchImpl(url, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      });
    } catch (error) {
      if (error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new Error("B 站请求超时，请检查网络连接");
      }
      throw new Error("B 站请求失败：检查网络、TLS 或接口是否重定向");
    }

    const status = Number(response.status) || 0;
    if (!response.ok && !allowStatus.includes(status)) {
      if (status === 412) throw new Error("B 站触发风控拦截（HTTP 412），停止执行，请稍后再试");
      if (status === 401 || status === 403) throw new Error(`B 站鉴权失败（HTTP ${status}），请重新获取 Cookie`);
      if (status === 429) throw new Error("B 站请求过于频繁（HTTP 429），请稍后再试");
      throw new Error("B 站请求失败：HTTP " + status);
    }

    let data;
    try { data = await response.json(); } catch (_) { throw new Error("B 站响应不是 JSON"); }
    return data;
  }

  const nav = await callJson(NAV_URL);
  if (!nav || nav.code !== 0 || !nav.data || nav.data.isLogin !== true) {
    throw new Error("B 站登录态无效或已过期，请重新获取 Cookie");
  }
  const account = {
    level: Number.isInteger(nav.data.level_info?.current_level) ? nav.data.level_info.current_level : null,
    coins: Number.isFinite(nav.data.money) ? nav.data.money : null,
    vip: nav.data.vipStatus === 1
  };

  let dailyLogin = null;
  try {
    const reward = await callJson(REWARD_URL);
    if (reward && reward.code === 0 && reward.data && typeof reward.data.login === "boolean") {
      dailyLogin = reward.data.login;
    }
  } catch (_) {}

  let liveResult = null;
  if (live) {
    const info = await callJson(LIVE_INFO_URL, { referer: "https://live.bilibili.com/" });
    if (!info || info.code !== 0 || !info.data || typeof info.data.status !== "number") {
      throw new Error("B 站直播签到状态查询失败（官方直播签到接口可能已下线，建议移除 --live）");
    }
    const already = info.data.status === 1;
    if (checkOnly) {
      liveResult = {
        state: "checked",
        signed: already,
        hadSignDays: Number.isInteger(info.data.hadSignDays) ? info.data.hadSignDays : null,
        allDays: Number.isInteger(info.data.allDays) ? info.data.allDays : null
      };
    } else if (already) {
      liveResult = {
        state: "already-signed",
        signed: true,
        hadSignDays: Number.isInteger(info.data.hadSignDays) ? info.data.hadSignDays : null,
        allDays: Number.isInteger(info.data.allDays) ? info.data.allDays : null
      };
    } else {
      const sign = await callJson(LIVE_SIGN_URL, { referer: "https://live.bilibili.com/" });
      if (!sign || (sign.code !== 0 && sign.code !== 1011040)) {
        const codeInfo = Number.isFinite(sign?.code) ? `（code=${sign.code}）` : "";
        throw new Error(`B 站直播签到失败${codeInfo}`);
      }
      liveResult = {
        state: sign.code === 1011040 ? "already-signed" : "signed",
        signed: true,
        hadSignDays: Number.isInteger(sign.data?.hadSignDays) ? sign.data.hadSignDays : (Number.isInteger(info.data.hadSignDays) ? info.data.hadSignDays + 1 : null),
        allDays: Number.isInteger(sign.data?.allDays) ? sign.data.allDays : (Number.isInteger(info.data.allDays) ? info.data.allDays : null)
      };
    }
  }

  let mangaResult = null;
  if (manga) {
    const info = await callJson(MANGA_INFO_URL, {
      method: "POST",
      referer: "https://manga.bilibili.com/",
      origin: "https://manga.bilibili.com",
      body: {}
    });
    if (!info || info.code !== 0 || !info.data || typeof info.data.status !== "number") {
      throw new Error("B 站漫画签到状态查询失败");
    }
    const already = info.data.status === 1;
    if (checkOnly) {
      mangaResult = {
        state: "checked",
        signed: already,
        dayCount: Number.isInteger(info.data.day_count) ? info.data.day_count : null
      };
    } else if (already) {
      mangaResult = {
        state: "already-signed",
        signed: true,
        dayCount: Number.isInteger(info.data.day_count) ? info.data.day_count : null
      };
    } else {
      const sign = await callJson(MANGA_SIGN_URL, {
        method: "POST",
        referer: "https://manga.bilibili.com/",
        origin: "https://manga.bilibili.com",
        body: { platform: "android" },
        allowStatus: [400]
      });
      if (!sign || sign.code !== 0) {
        const isDuplicate = Boolean(sign && (sign.code === "invalid_argument" || /duplicate/i.test(String(sign.msg || ""))));
        if (!isDuplicate) {
          const codeInfo = sign && (typeof sign.code === "number" || typeof sign.code === "string") ? `（code=${sign.code}）` : "";
          throw new Error(`B 站漫画签到失败${codeInfo}`);
        }
        mangaResult = {
          state: "already-signed",
          signed: true,
          dayCount: Number.isInteger(info.data.day_count) ? info.data.day_count : null
        };
      } else {
        mangaResult = {
          state: "signed",
          signed: true,
          dayCount: Number.isInteger(info.data.day_count) ? info.data.day_count + 1 : null
        };
      }
    }
  }

  const states = [liveResult, mangaResult].filter(Boolean).map(x => x.state);
  const overallState = checkOnly
    ? "checked"
    : (states.includes("signed") ? "signed" : (states.length ? "already-signed" : "signed"));

  return { state: overallState, account, dailyLogin, live: liveResult, manga: mangaResult };
}

function formatSummaryLine(result) {
  const parts = [];
  const meta = [];
  if (result.account.level !== null) meta.push("LV" + result.account.level);
  if (result.account.coins !== null) meta.push("硬币 " + result.account.coins);
  if (result.account.vip) meta.push("大会员");
  parts.push("B 站账号有效" + (meta.length ? `（${meta.join(" / ")}）` : ""));
  if (result.dailyLogin === true) parts.push("主站每日登录 +5 经验");

  if (result.live) {
    const label = result.live.state === "checked"
      ? (result.live.signed ? "已签" : "未签")
      : (result.live.state === "signed" ? "签到成功" : "今日已签");
    const days = result.live.hadSignDays !== null && result.live.allDays !== null
      ? ` ${result.live.hadSignDays}/${result.live.allDays}`
      : "";
    parts.push("直播：" + label + days);
  }
  if (result.manga) {
    const label = result.manga.state === "checked"
      ? (result.manga.signed ? "已签" : "未签")
      : (result.manga.state === "signed" ? "签到成功" : "今日已签");
    const days = result.manga.dayCount !== null ? ` 累计 ${result.manga.dayCount} 天` : "";
    parts.push("漫画：" + label + days);
  }
  if (result.state === "checked") parts.push("仅检查");
  return parts.join("；");
}

const USAGE = "用法：node scripts/bilibili-checkin.cjs [--check] [--live] [--no-manga] [--env 变量名] [--json]";

module.exports = { checkin, credential, parseCliArgs, formatSummaryLine };

if (require.main === module) {
  let options;
  try {
    options = parseCliArgs(process.argv.slice(2), process.env);
  } catch (error) {
    console.error(error.message + "\n" + USAGE);
    process.exitCode = 1;
  }
  if (options) {
    if (options.help) {
      console.log(USAGE);
    } else {
      checkin({
        cookie: process.env[options.envName],
        checkOnly: options.checkOnly,
        live: options.live,
        manga: options.manga,
        envName: options.envName
      }).then(result => {
        if (options.json) console.log(JSON.stringify({ envName: options.envName, ...result }));
        else console.log(formatSummaryLine(result));
      }).catch(error => {
        if (options.json) console.error(JSON.stringify({ error: error.message, envName: options.envName }));
        else console.error(error.message);
        process.exitCode = 1;
      });
    }
  }
}
