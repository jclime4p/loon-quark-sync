/* Run on Arcadia with Node.js >= 18. No npm dependencies. */
"use strict";
const DAILY_URL = "https://www.v2ex.com/mission/daily";
const REDEEM_PREFIX = "https://www.v2ex.com/mission/daily/redeem?once=";
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

function credential(raw, envName = "V2EX_COOKIE") {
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
      if (name === "A2") throw new Error("Cookie 字段不合法或重复");
      continue;
    }
    fields.set(name, value);
  }
  if (!fields.get("A2")) {
    throw new Error("缺少 V2EX A2 登录凭据，请重新获取网页 Cookie");
  }
  return Array.from(fields, ([key, value]) => key + "=" + value).join("; ");
}

function parseDailyHtml(html) {
  if (typeof html !== "string") throw new Error("V2EX 响应内容异常");
  if (/Just a moment|cf-browser-verification|challenge-platform/i.test(html)) {
    throw new Error("V2EX 触发安全验证或 Cloudflare 拦截，停止执行");
  }
  if (/\/signin\?next=\/mission\/daily|需要先登录|Sign In/i.test(html) && !/每日登录奖励已领取|mission\/daily\/redeem\?once=/.test(html)) {
    throw new Error("V2EX 登录态已失效，请重新获取 Cookie");
  }
  const signed = html.includes("每日登录奖励已领取");
  const onceMatch = html.match(/\/mission\/daily\/redeem\?once=(\d+)/);
  const daysMatch = html.match(/已连续登录\s*(\d+)\s*天/);
  return {
    signed,
    once: onceMatch ? onceMatch[1] : null,
    consecutiveDays: daysMatch ? Number(daysMatch[1]) : null
  };
}

function parseCliArgs(argv, env = process.env) {
  let checkOnly = false;
  let json = false;
  let help = false;
  let envName = (env && typeof env.V2EX_ENV_NAME === "string" && env.V2EX_ENV_NAME.trim())
    ? env.V2EX_ENV_NAME.trim()
    : "V2EX_COOKIE";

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

async function checkin({ cookie, checkOnly = false, fetchImpl = globalThis.fetch, timeoutMs = 15000, envName = "V2EX_COOKIE" }) {
  const cookieHeader = credential(cookie, envName);

  async function fetchPage(url, referer, allowDailyRedirect = false) {
    let response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Cookie: cookieHeader,
          Accept: "text/html,application/xhtml+xml",
          Referer: referer,
          "User-Agent": UA
        }
      });
    } catch (error) {
      if (error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new Error("V2EX 请求超时，请检查网络连接");
      }
      throw new Error("V2EX 请求失败：检查网络或 TLS 连接");
    }

    const status = Number(response.status) || 0;
    const cfMitigated = response.headers?.get?.("cf-mitigated");
    if (cfMitigated || status === 403 || status === 503) {
      throw new Error(`V2EX 触发安全验证或拦截（HTTP ${status}），停止执行`);
    }
    if (status >= 300 && status < 400) {
      const location = String(response.headers?.get?.("location") || "");
      if (location.includes("/signin")) {
        throw new Error("V2EX 登录态已失效，请重新获取 Cookie");
      }
      if (allowDailyRedirect && (location === "/mission/daily" || location === DAILY_URL)) {
        return { redirectedToDaily: true, html: "" };
      }
      throw new Error(`V2EX 返回非预期重定向（HTTP ${status}），停止执行`);
    }
    if (status < 200 || status >= 300) {
      throw new Error("V2EX 请求失败：HTTP " + status);
    }
    const html = await response.text();
    return { redirectedToDaily: false, html };
  }

  const beforePage = await fetchPage(DAILY_URL, "https://www.v2ex.com/");
  const before = parseDailyHtml(beforePage.html);

  if (checkOnly) {
    return { state: "checked", signed: before.signed, consecutiveDays: before.consecutiveDays };
  }
  if (before.signed) {
    return { state: "already-signed", signed: true, consecutiveDays: before.consecutiveDays };
  }
  if (!before.once) {
    throw new Error("V2EX 页面未找到领取令牌（once），页面结构可能已变更");
  }

  await fetchPage(REDEEM_PREFIX + before.once, DAILY_URL, true);
  const afterPage = await fetchPage(DAILY_URL, DAILY_URL);
  const after = parseDailyHtml(afterPage.html);
  if (!after.signed) {
    throw new Error("V2EX 领取提交后未确认已签到，请检查账号页面，不自动重复提交");
  }
  return { state: "signed", signed: true, consecutiveDays: after.consecutiveDays };
}

function formatSummaryLine(result) {
  const days = result.consecutiveDays !== null ? `；已连续登录 ${result.consecutiveDays} 天` : "";
  if (result.state === "checked") {
    return `V2EX 凭据有效；今日${result.signed ? "已领取" : "未领取"}（仅检查）${days}`;
  }
  if (result.state === "already-signed") {
    return `V2EX 今日奖励已领取，未重复提交${days}`;
  }
  return `V2EX 每日登录奖励领取成功，已复核确认${days}`;
}

const USAGE = "用法：node scripts/v2ex-checkin.cjs [--check] [--env 变量名] [--json]";

module.exports = { checkin, credential, parseDailyHtml, parseCliArgs, formatSummaryLine };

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
