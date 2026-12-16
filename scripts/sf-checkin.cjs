/* Run on Arcadia with Node.js >= 18. No npm dependencies. */
"use strict";
const crypto = require("node:crypto");

const SF_HOST = "mcs-mimp-web.sf-express.com";
const SF_ORIGIN = "https://" + SF_HOST;
const SIGN_INFO_URL = SF_ORIGIN + "/mcs-mimp/commonPost/~memberNonactivity~integralTaskSignPlusService~getSignInfo";
const SIGN_DO_URL = SF_ORIGIN + "/mcs-mimp/commonPost/~memberNonactivity~integralTaskSignPlusService~automaticSignFetchPackage";
const SIGN_TOKEN = "wwesldfs29aniversaryvdld29";
const SYS_CODE = "MCS-MIMP-CORE";
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50 NetType/WIFI Language/zh_CN";

function makeSignHeaders(timestamp = Date.now()) {
  const ts = String(timestamp);
  const raw = `token=${SIGN_TOKEN}&timestamp=${ts}&sysCode=${SYS_CODE}`;
  const signature = crypto.createHash("md5").update(raw).digest("hex");
  return {
    sysCode: SYS_CODE,
    timestamp: ts,
    signature
  };
}

function parseCredential(raw, envName = "SF_COOKIE") {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 16384 || /[\r\n\x00]|&&/.test(raw)) {
    throw new Error(`请配置单账号 ${envName}，不支持多账号拼接`);
  }
  const trimmed = raw.trim();
  if (/^https:\/\//i.test(trimmed)) {
    let url;
    try { url = new URL(trimmed); } catch (_) { throw new Error(`${envName} 链接格式不正确`); }
    if (url.hostname !== SF_HOST || !url.pathname.startsWith("/mcs-mimp/")) {
      throw new Error(`${envName} 必须是顺丰官方 ${SF_HOST} 链接`);
    }
    return { kind: "url", url: trimmed };
  }

  const fields = new Map();
  for (const part of trimmed.split(";")) {
    if (!part.trim()) continue;
    const at = part.indexOf("=");
    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (at < 1 || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) {
      throw new Error("Cookie 字段不合法或重复");
    }
    if (fields.has(name)) {
      if (name === "sessionId") throw new Error("Cookie 字段不合法或重复");
      continue;
    }
    fields.set(name, value);
  }
  if (!fields.get("sessionId")) {
    throw new Error("缺少顺丰 sessionId，请重新打开顺丰小程序采集 Cookie 或配置授权链接");
  }
  return {
    kind: "cookie",
    cookieHeader: Array.from(fields, ([key, value]) => key + "=" + value).join("; ")
  };
}

function parseCliArgs(argv, env = process.env) {
  let checkOnly = false;
  let json = false;
  let help = false;
  let envName = (env && typeof env.SF_ENV_NAME === "string" && env.SF_ENV_NAME.trim())
    ? env.SF_ENV_NAME.trim()
    : "SF_COOKIE";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") checkOnly = true;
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
  return { checkOnly, json, help, envName };
}

async function checkin({
  credential,
  checkOnly = false,
  fetchImpl = globalThis.fetch,
  nowImpl = Date.now,
  timeoutMs = 15000,
  envName = "SF_COOKIE"
}) {
  const parsed = parseCredential(credential, envName);
  let cookieHeader = parsed.kind === "cookie" ? parsed.cookieHeader : "";

  if (parsed.kind === "url") {
    const cookieJar = new Map();
    let currentUrl = parsed.url;
    for (let hop = 0; hop < 4; hop++) {
      let resp;
      try {
        const reqHeaders = { "User-Agent": UA, Accept: "text/html,application/json" };
        if (cookieJar.size) {
          reqHeaders.Cookie = Array.from(cookieJar, ([k, v]) => k + "=" + v).join("; ");
        }
        resp = await fetchImpl(currentUrl, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(timeoutMs),
          headers: reqHeaders
        });
      } catch (error) {
        if (error && (error.name === "TimeoutError" || error.name === "AbortError")) {
          throw new Error("顺丰授权链接请求超时，请检查网络连接");
        }
        throw new Error("顺丰授权链接请求失败，请检查网络或 TLS");
      }
      const setCookies = typeof resp.headers?.getSetCookie === "function"
        ? resp.headers.getSetCookie()
        : (resp.headers?.get("set-cookie") || "").split(/,(?=\s*[!#$%&'*+.^_`|~0-9A-Za-z-]+=)/);
      for (const line of setCookies) {
        const pair = String(line).split(";", 1)[0].trim();
        const at = pair.indexOf("=");
        if (at > 0) {
          const name = pair.slice(0, at).trim();
          const val = pair.slice(at + 1).trim();
          if (name && val && !/[\r\n\x00]/.test(val)) cookieJar.set(name, val);
        }
      }
      const status = Number(resp.status) || 0;
      const loc = resp.headers?.get ? resp.headers.get("location") : "";
      if (status >= 300 && status < 400 && loc) {
        let nextUrl;
        try { nextUrl = new URL(loc, currentUrl); } catch (_) { break; }
        if (nextUrl.protocol !== "https:" || nextUrl.hostname !== SF_HOST) break;
        currentUrl = nextUrl.toString();
        continue;
      }
      break;
    }
    if (!cookieJar.size) {
      throw new Error("顺丰授权链接未返回有效会话 Cookie，链接可能已失效");
    }
    cookieHeader = Array.from(cookieJar, ([k, v]) => k + "=" + v).join("; ");
  }

  async function postSf(url, bodyObj) {
    let response;
    try {
      response = await fetchImpl(url, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/json;charset=utf-8",
          Accept: "application/json",
          Origin: SF_ORIGIN,
          Referer: SF_ORIGIN + "/",
          "User-Agent": UA,
          ...makeSignHeaders(nowImpl())
        },
        body: JSON.stringify(bodyObj)
      });
    } catch (error) {
      if (error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new Error("顺丰请求超时，请检查网络连接");
      }
      throw new Error("顺丰请求失败：检查网络、TLS 或接口是否重定向");
    }

    if (!response.ok) {
      const status = Number(response.status) || 0;
      if (status === 401 || status === 403) throw new Error(`顺丰鉴权失败（HTTP ${status}），请重新打开小程序采集`);
      if (status === 429) throw new Error("顺丰请求过于频繁（HTTP 429），请稍后再试");
      throw new Error("顺丰请求失败：HTTP " + status);
    }

    let data;
    try { data = await response.json(); } catch (_) { throw new Error("顺丰响应不是 JSON"); }
    if (!data || data.success !== true) {
      const codeInfo = data?.errorCode ? `（code=${String(data.errorCode).slice(0, 32)}）` : "";
      throw new Error(`顺丰业务响应失败${codeInfo}：登录态可能已过期，请重新打开小程序采集`);
    }
    return data.obj || {};
  }

  if (checkOnly) {
    const info = await postSf(SIGN_INFO_URL, {});
    const signed = Boolean(info.hasFinishSign === 1 || info.hasFinishSign === true);
    const countDay = Number.isInteger(info.countDay) ? info.countDay : null;
    return { state: "checked", signed, countDay, packetsCount: 0 };
  }

  const res = await postSf(SIGN_DO_URL, { comeFrom: "vioin", channelFrom: "WEIXIN" });
  const already = Boolean(res.hasFinishSign === 1 || res.hasFinishSign === true);
  const countDay = Number.isInteger(res.countDay) ? res.countDay : null;
  const packetsCount = Array.isArray(res.integralTaskSignPackageVOList) ? res.integralTaskSignPackageVOList.length : 0;
  return {
    state: already && packetsCount === 0 ? "already-signed" : "signed",
    signed: true,
    countDay,
    packetsCount
  };
}

function formatSummaryLine(result) {
  const days = result.countDay !== null ? `；累计签到 ${result.countDay} 天` : "";
  if (result.state === "checked") {
    return `顺丰凭据有效；今日${result.signed ? "已签到" : "未签到"}（仅检查）${days}`;
  }
  if (result.state === "already-signed") {
    return `顺丰今日已签到，未重复领取${days}`;
  }
  const reward = result.packetsCount > 0 ? `；获得奖励 ${result.packetsCount} 项` : "";
  return `顺丰自动签到成功${reward}${days}`;
}

const USAGE = "用法：node scripts/sf-checkin.cjs [--check] [--env 变量名] [--json]";

module.exports = { checkin, parseCredential, makeSignHeaders, parseCliArgs, formatSummaryLine };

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
        credential: process.env[options.envName],
        checkOnly: options.checkOnly,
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
