/* Run on Arcadia with Node.js >= 18. No npm dependencies. */
"use strict";
const BRIEF_URL = "https://cloud.189.cn/api/portal/v2/getUserBriefInfo.action";
const SIGN_URL = "https://api.cloud.189.cn/mkt/userSign.action";
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const UA = "Mozilla/5.0 (Linux; Android 13; SM-G930K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36";

function credential(raw, envName = "CLOUD189_COOKIE") {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 16384 || /[\r\n\x00]|&&/.test(raw)) {
    throw new Error(`请配置单账号 ${envName}，不支持多账号拼接`);
  }
  const trimmed = raw.trim();
  if (!trimmed.includes("=") && !trimmed.includes(";")) {
    if (/\s/.test(trimmed) || trimmed.length < 12) {
      throw new Error(`${envName} 格式不正确，请填写包含 COOKIE_LOGIN_USER 的 Cookie`);
    }
    return "COOKIE_LOGIN_USER=" + trimmed;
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
      if (name === "COOKIE_LOGIN_USER") throw new Error("Cookie 字段不合法或重复");
      continue;
    }
    fields.set(name, value);
  }
  if (!fields.get("COOKIE_LOGIN_USER")) {
    throw new Error("缺少天翼云盘 COOKIE_LOGIN_USER，请重新登录网页版采集");
  }
  return Array.from(fields, ([key, value]) => key + "=" + value).join("; ");
}

function parseCliArgs(argv, env = process.env) {
  let checkOnly = false;
  let json = false;
  let help = false;
  let envName = (env && typeof env.CLOUD189_ENV_NAME === "string" && env.CLOUD189_ENV_NAME.trim())
    ? env.CLOUD189_ENV_NAME.trim()
    : "CLOUD189_COOKIE";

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

async function checkin({ cookie, checkOnly = false, fetchImpl = globalThis.fetch, nowImpl = Date.now, timeoutMs = 15000, envName = "CLOUD189_COOKIE" }) {
  const cookieHeader = credential(cookie, envName);

  async function callJson(url, referer) {
    let response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Cookie: cookieHeader,
          Accept: "application/json;charset=UTF-8",
          Referer: referer,
          "User-Agent": UA
        }
      });
    } catch (error) {
      if (error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new Error("天翼云盘请求超时，请检查网络连接");
      }
      throw new Error("天翼云盘请求失败：检查网络、TLS 或接口是否重定向");
    }

    if (!response.ok) {
      const status = Number(response.status) || 0;
      if (status === 401 || status === 403) {
        throw new Error(`天翼云盘鉴权失败（HTTP ${status}）：Cookie 可能已过期，请重新采集`);
      }
      if (status === 429) throw new Error("天翼云盘请求过于频繁（HTTP 429），请稍后再试");
      throw new Error("天翼云盘请求失败：HTTP " + status);
    }

    let data;
    try { data = await response.json(); } catch (_) { throw new Error("天翼云盘响应不是 JSON"); }
    return data;
  }

  const brief = await callJson(`${BRIEF_URL}?noCache=${nowImpl()}`, "https://cloud.189.cn/");
  if (!brief || typeof brief.sessionKey !== "string" || !brief.sessionKey.trim()) {
    throw new Error("天翼云盘登录态已失效，请重新登录网页版采集");
  }
  if (checkOnly) {
    return { state: "checked", signed: null, bonusMb: null };
  }

  const signUrl = `${SIGN_URL}?rand=${nowImpl()}&clientType=TELEANDROID&version=8.6.3&model=SM-G930K`;
  const signRes = await callJson(signUrl, "https://m.cloud.189.cn/");
  if (!signRes || typeof signRes !== "object" || (signRes.errorCode && signRes.errorCode !== "0")) {
    throw new Error("天翼云盘签到接口响应失败，Cookie 可能已失效或接口已变更");
  }

  const already = signRes.isSign === true || signRes.isSign === "true";
  const bonusMb = Number.isFinite(Number(signRes.netdiskBonus)) ? Number(signRes.netdiskBonus) : null;
  return {
    state: already ? "already-signed" : "signed",
    signed: true,
    bonusMb
  };
}

function formatSummaryLine(result) {
  if (result.state === "checked") {
    return "天翼云盘凭据有效（仅检查，未触发签到）";
  }
  const bonus = result.bonusMb !== null ? `；获得空间 ${result.bonusMb} MB` : "";
  if (result.state === "already-signed") {
    return `天翼云盘今日已签到，未重复领取${bonus}`;
  }
  return `天翼云盘签到成功${bonus}`;
}

const USAGE = "用法：node scripts/cloud189-checkin.cjs [--check] [--env 变量名] [--json]";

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
