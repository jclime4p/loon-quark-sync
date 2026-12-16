/* Run on Arcadia with Node.js >= 18. No npm dependencies. */
"use strict";
const OPPO_HOST = "hd.opposhop.cn";
const BASE_API = "https://hd.opposhop.cn/api/cn/oapi/marketing/cumulativeSignIn/";
const DETAIL_URL = BASE_API + "getSignInDetail";
const SIGN_URL = BASE_API + "signIn";
const DEFAULT_BP_SLUG = "b371ce270f7509f0";
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const ACTIVITY_ID_RE = /^[0-9]{6,24}$/;
const BP_SLUG_RE = /^[A-Za-z0-9_-]{6,64}$/;
const UA_WX = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50 NetType/WIFI Language/zh_CN";

function sanitizeLabel(value) {
  if (typeof value !== "string") return "";
  return value.replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ").trim().slice(0, 60);
}

function parseCredential(raw, envName = "OPPO_COOKIE") {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 16384 || /[\r\n\x00]|&&/.test(raw)) {
    throw new Error(`请配置单账号 ${envName}，不支持多账号拼接`);
  }
  const fields = new Map();
  for (const part of raw.trim().split(";")) {
    if (!part.trim()) continue;
    const at = part.indexOf("=");
    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (at < 1 || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) {
      throw new Error("OPPO 凭据字段不合法或重复");
    }
    if (fields.has(name)) {
      if (name === "NEWOPPOSID" || name === "TOKENSID" || name === "openid" || name === "activityId") {
        throw new Error("OPPO 凭据字段不合法或重复");
      }
      continue;
    }
    fields.set(name, value);
  }

  const newOppoSid = fields.get("NEWOPPOSID") || "";
  const tokenSid = fields.get("TOKENSID") || "";
  const openid = fields.get("openid") || "";
  const activityId = fields.get("activityId") || "";
  const sChannel = fields.get("s_channel") || "program_wx";
  const bpSlug = fields.get("bp") || "";

  if (!newOppoSid && !tokenSid) {
    throw new Error("缺少 OPPO 商城 NEWOPPOSID 或 TOKENSID，请打开 OPPO 商城小程序签到页重新采集");
  }
  if (activityId && !ACTIVITY_ID_RE.test(activityId)) {
    throw new Error("OPPO 商城 activityId 格式不正确");
  }
  if (bpSlug && !BP_SLUG_RE.test(bpSlug)) {
    throw new Error("OPPO 商城活动页标识 bp 格式不正确");
  }

  const cookieParts = [];
  for (const [k, v] of fields) {
    if (k === "activityId" || k === "bp" || k === "openid" || k === "s_channel") continue;
    cookieParts.push(`${k}=${v}`);
  }

  return {
    newOppoSid,
    tokenSid,
    openid,
    activityId,
    sChannel: /^[A-Za-z0-9_-]{1,32}$/.test(sChannel) ? sChannel : "program_wx",
    bpSlug: bpSlug || DEFAULT_BP_SLUG,
    cookieHeader: cookieParts.join("; ")
  };
}

function extractActivityIdFromHtml(html) {
  if (typeof html !== "string" || !html) return "";
  const patterns = [
    /"activityId"\s*:\s*"?([0-9]{10,24})"?/,
    /activityId=([0-9]{10,24})/,
    /cumulativeSignIn[^0-9]{0,80}([0-9]{15,24})/
  ];
  for (const re of patterns) {
    const m = re.exec(html);
    if (m && ACTIVITY_ID_RE.test(m[1])) return m[1];
  }
  return "";
}

function parseCliArgs(argv, env = process.env) {
  let checkOnly = false;
  let json = false;
  let help = false;
  let envName = (env && typeof env.OPPO_ENV_NAME === "string" && env.OPPO_ENV_NAME.trim())
    ? env.OPPO_ENV_NAME.trim()
    : "OPPO_COOKIE";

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
  timeoutMs = 15000,
  envName = "OPPO_COOKIE"
}) {
  const parsed = parseCredential(credential, envName);
  const referer = `https://${OPPO_HOST}/bp/${parsed.bpSlug}`;

  function buildHeaders(hasBody) {
    const headers = {
      Accept: "application/json, text/plain, */*",
      Referer: referer,
      Origin: `https://${OPPO_HOST}`,
      s_channel: parsed.sChannel,
      "User-Agent": UA_WX
    };
    if (parsed.newOppoSid) headers.NEWOPPOSID = parsed.newOppoSid;
    if (parsed.openid) headers.openid = parsed.openid;
    if (parsed.cookieHeader) headers.Cookie = parsed.cookieHeader;
    if (hasBody) headers["Content-Type"] = "application/json;charset=UTF-8";
    return headers;
  }

  async function discoverActivityId() {
    let response;
    try {
      response = await fetchImpl(referer, {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Accept: "text/html",
          "User-Agent": UA_WX
        }
      });
    } catch (_) {
      return "";
    }
    if (!response.ok) return "";
    let html;
    try { html = await response.text(); } catch (_) { return ""; }
    return extractActivityIdFromHtml(html);
  }

  async function callApi(url, bodyObj, stepLabel) {
    let response;
    try {
      response = await fetchImpl(url, {
        method: bodyObj !== undefined ? "POST" : "GET",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers: buildHeaders(bodyObj !== undefined),
        ...(bodyObj !== undefined ? { body: JSON.stringify(bodyObj) } : {})
      });
    } catch (error) {
      if (error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new Error(`OPPO 商城「${stepLabel}」请求超时，请检查网络连接`);
      }
      throw new Error(`OPPO 商城「${stepLabel}」请求失败：检查网络、TLS 或接口是否重定向`);
    }

    if (!response.ok) {
      const status = Number(response.status) || 0;
      if (status === 401 || status === 403) {
        throw new Error(`OPPO 商城「${stepLabel}」鉴权失败（HTTP ${status}）：登录态已过期，请重新打开 OPPO 商城小程序签到页采集`);
      }
      if (status === 429) throw new Error(`OPPO 商城「${stepLabel}」请求过于频繁（HTTP 429），请稍后再试`);
      throw new Error(`OPPO 商城「${stepLabel}」请求失败：HTTP ${status}`);
    }

    let data;
    try { data = await response.json(); } catch (_) { throw new Error(`OPPO 商城「${stepLabel}」响应不是 JSON`); }
    return data;
  }

  let activityId = parsed.activityId;
  if (!activityId) {
    activityId = await discoverActivityId();
  }
  if (!activityId) {
    throw new Error("缺少 OPPO 商城签到活动 activityId，请重新打开 OPPO 商城小程序签到页采集");
  }

  let detail = await callApi(`${DETAIL_URL}?activityId=${encodeURIComponent(activityId)}`, undefined, "查询签到");
  if (!detail || (detail.code !== 200 && detail.code !== 0)) {
    const code = detail && detail.code !== undefined ? detail.code : null;
    if (code === 401 || code === 403 || code === 1000001 || code === 10001) {
      throw new Error(`OPPO 商城登录态无效或已过期（code=${code}），请重新打开 OPPO 商城小程序签到页采集`);
    }
    const freshId = await discoverActivityId();
    if (freshId && freshId !== activityId) {
      activityId = freshId;
      detail = await callApi(`${DETAIL_URL}?activityId=${encodeURIComponent(activityId)}`, undefined, "查询签到");
    }
  }

  if (!detail || (detail.code !== 200 && detail.code !== 0) || !detail.data || typeof detail.data !== "object") {
    const codeInfo = detail && detail.code !== undefined ? `（code=${String(detail.code).slice(0, 24)}）` : "";
    throw new Error(`OPPO 商城签到状态查询失败${codeInfo}：登录态可能已过期或活动已更新`);
  }

  const d = detail.data;
  const todaySigned = Boolean(d.todaySignIn === true || d.todaySignIn === 1 || d.isSignIn === true);
  const rawDays = d.signInDayNum ?? d.continuousSignInDays ?? d.cumulativeSignInDays ?? d.signDayNum;
  const signDays = Number.isInteger(rawDays) && rawDays >= 0 ? rawDays : null;

  if (checkOnly) {
    return { state: "checked", signed: todaySigned, signDays, activityId, award: "" };
  }
  if (todaySigned) {
    return { state: "already-signed", signed: true, signDays, activityId, award: "" };
  }

  const signRes = await callApi(SIGN_URL, { activityId }, "每日签到");
  if (!signRes || (signRes.code !== 200 && signRes.code !== 0)) {
    const msg = String(signRes?.message || signRes?.msg || "");
    if (/已签到|重复/.test(msg)) {
      return { state: "already-signed", signed: true, signDays, activityId, award: "" };
    }
    const codeInfo = signRes && signRes.code !== undefined ? `（code=${String(signRes.code).slice(0, 24)}）` : "";
    throw new Error(`OPPO 商城每日签到失败${codeInfo}`);
  }

  const sd = signRes.data && typeof signRes.data === "object" ? signRes.data : {};
  const awardValue = sd.awardValue ?? sd.credit ?? sd.point ?? sd.points;
  const awardName = sanitizeLabel(sd.awardName || sd.prizeName || "");
  let award = "";
  if (Number.isFinite(awardValue) && awardValue > 0) {
    award = awardName ? `${awardName} +${awardValue}` : `+${awardValue} 积分`;
  } else if (awardName) {
    award = awardName;
  }

  const afterDays = Number.isInteger(sd.signInDayNum)
    ? sd.signInDayNum
    : (signDays !== null ? signDays + 1 : null);

  return {
    state: "signed",
    signed: true,
    signDays: afterDays,
    activityId,
    award
  };
}

function formatSummaryLine(result) {
  const parts = [];
  if (result.state === "checked") {
    parts.push("OPPO 商城凭据有效；今日" + (result.signed ? "已签到" : "未签到") + "（仅检查）");
  } else if (result.state === "already-signed") {
    parts.push("OPPO 商城今日已签到");
  } else {
    parts.push("OPPO 商城签到成功");
  }
  if (result.award) parts.push("奖励：" + result.award);
  if (result.signDays !== null) parts.push(`累计 ${result.signDays} 天`);
  return parts.join("；");
}

const USAGE = "用法：node scripts/oppo-checkin.cjs [--check] [--env 变量名] [--json]";

module.exports = { checkin, parseCredential, extractActivityIdFromHtml, parseCliArgs, formatSummaryLine };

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
