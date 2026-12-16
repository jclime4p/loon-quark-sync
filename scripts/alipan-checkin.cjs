/* Run on Arcadia with Node.js >= 18. No npm dependencies. */
"use strict";
const TOKEN_URL = "https://auth.alipan.com/v2/account/token";
const TOKEN_FALLBACK_URL = "https://auth.aliyundrive.com/v2/account/token";
const USER_URL = "https://user.alipan.com/v2/user/get";
const SIGN_LIST_URL = "https://member.alipan.com/v1/activity/sign_in_list?_rx-s=mobile";
const SIGN_REWARD_URL = "https://member.alipan.com/v1/activity/sign_in_reward?_rx-s=mobile";
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

function validateRefreshToken(raw, envName = "ALIPAN_REFRESH_TOKEN") {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 2048 || /[\r\n\x00]|&&/.test(raw)) {
    throw new Error(`请配置单账号 ${envName}，不支持多账号拼接`);
  }
  const token = raw.trim().replace(/^['"]+|['"]+$/g, "");
  if (/\s/.test(token) || token.length < 16) {
    throw new Error(`${envName} 格式不正确，请填写有效的阿里云盘 refresh_token`);
  }
  return token;
}

function sanitizeLabel(value) {
  if (typeof value !== "string") return "";
  return value.replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ").trim().slice(0, 60);
}

function parseCliArgs(argv, env = process.env) {
  let checkOnly = false;
  let claimAll = false;
  let json = false;
  let help = false;
  let envName = (env && typeof env.ALIPAN_ENV_NAME === "string" && env.ALIPAN_ENV_NAME.trim())
    ? env.ALIPAN_ENV_NAME.trim()
    : "ALIPAN_REFRESH_TOKEN";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") checkOnly = true;
    else if (arg === "--claim-all") claimAll = true;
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
  return { checkOnly, claimAll, json, help, envName };
}

async function checkin({ refreshToken, checkOnly = false, claimAll = false, fetchImpl = globalThis.fetch, timeoutMs = 15000, envName = "ALIPAN_REFRESH_TOKEN" }) {
  const token = validateRefreshToken(refreshToken, envName);

  async function postJson(url, body, authToken, stepLabel = "请求") {
    let response;
    try {
      const headers = {
        "Content-Type": "application/json",
        Accept: "application/json",
        Origin: "https://www.alipan.com",
        Referer: "https://www.alipan.com/",
        "x-canary": "client=Android,app=adrive,version=v6.10.0",
        "User-Agent": UA
      };
      if (authToken) headers.Authorization = "Bearer " + authToken;
      response = await fetchImpl(url, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers,
        body: JSON.stringify(body)
      });
    } catch (error) {
      if (error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new Error(`阿里云盘「${stepLabel}」请求超时，请检查网络连接`);
      }
      throw new Error(`阿里云盘「${stepLabel}」请求失败：检查网络、TLS 或接口是否重定向`);
    }

    if (!response.ok) {
      const status = Number(response.status) || 0;
      let errCode = "";
      try {
        const errBody = await response.json();
        if (errBody && typeof errBody.code === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(errBody.code)) {
          errCode = `, code=${errBody.code}`;
        }
      } catch (_) {}
      if (status === 400 || status === 401 || status === 403) {
        const err = new Error(`阿里云盘「${stepLabel}」鉴权失败（HTTP ${status}${errCode}）：refresh_token 可能已过期或客户端受限`);
        err.httpStatus = status;
        err.apiCode = errCode ? errCode.replace(/^, code=/, "") : "";
        throw err;
      }
      if (status === 429) throw new Error(`阿里云盘「${stepLabel}」请求过于频繁（HTTP 429），请稍后再试`);
      throw new Error(`阿里云盘「${stepLabel}」请求失败：HTTP ${status}${errCode}`);
    }

    let data;
    try { data = await response.json(); } catch (_) { throw new Error(`阿里云盘「${stepLabel}」响应不是 JSON`); }
    return data;
  }

  let auth;
  try {
    auth = await postJson(TOKEN_URL, { grant_type: "refresh_token", refresh_token: token }, undefined, "刷新令牌");
  } catch (err) {
    if (err && err.httpStatus === 403) {
      auth = await postJson(TOKEN_FALLBACK_URL, { grant_type: "refresh_token", refresh_token: token }, undefined, "刷新令牌");
    } else {
      throw err;
    }
  }
  if (!auth || typeof auth.access_token !== "string" || !auth.access_token.trim()) {
    throw new Error("阿里云盘刷新 access_token 失败：请重新获取 refresh_token");
  }
  const accessToken = auth.access_token.trim();
  const tokenRotated = typeof auth.refresh_token === "string" && auth.refresh_token.trim() !== "" && auth.refresh_token.trim() !== token;

  if (checkOnly) {
    const user = await postJson(USER_URL, {}, accessToken, "用户校验");
    if (!user || typeof user.user_id !== "string" || !user.user_id) {
      throw new Error("阿里云盘用户信息校验失败，请重新获取 refresh_token");
    }
    return { state: "checked", signInCount: null, claimedDays: [], rewards: [], tokenRotated };
  }

  const listRes = await postJson(SIGN_LIST_URL, { "_rx-s": "mobile", isReward: false }, accessToken, "签到列表");
  if (!listRes || listRes.success !== true || !listRes.result || !Number.isInteger(listRes.result.signInCount) || !Array.isArray(listRes.result.signInLogs)) {
    throw new Error("阿里云盘签到接口响应异常，接口可能已变更或需更新客户端");
  }

  const signInCount = listRes.result.signInCount;
  const logs = listRes.result.signInLogs;
  const targetDays = logs
    .filter(item => item && item.status === "normal" && item.isReward === false && Number.isInteger(item.day) && item.day > 0)
    .filter(item => claimAll ? item.day <= signInCount : item.day === signInCount)
    .map(item => item.day);

  const claimedDays = [];
  const rewards = [];
  let rewardClientBlocked = false;
  for (const day of targetDays) {
    let rewardRes;
    try {
      rewardRes = await postJson(SIGN_REWARD_URL, { signInDay: day }, accessToken, "领取奖励");
    } catch (err) {
      if (err && err.httpStatus === 403 && (!err.apiCode || err.apiCode === "Forbidden")) {
        rewardClientBlocked = true;
        break;
      }
      throw err;
    }
    if (!rewardRes || rewardRes.success !== true) {
      throw new Error(`阿里云盘第 ${day} 天签到奖励领取失败`);
    }
    claimedDays.push(day);
    const name = sanitizeLabel(rewardRes.result?.name);
    const desc = sanitizeLabel(rewardRes.result?.description);
    const label = [name, desc].filter(Boolean).join(" ").trim();
    rewards.push(label || `第 ${day} 天奖励`);
  }

  return {
    state: claimedDays.length ? "signed" : (rewardClientBlocked ? "signed-pending-claim" : "already-claimed"),
    signInCount,
    claimedDays,
    rewards,
    rewardClientBlocked,
    tokenRotated
  };
}

function formatSummaryLine(result) {
  const parts = [];
  if (result.state === "checked") {
    parts.push("阿里云盘 refresh_token 有效（仅检查，未触发签到）");
  } else if (result.state === "signed-pending-claim") {
    parts.push(`阿里云盘签到完成（本月累计 ${result.signInCount} 天）；奖励领取受官方客户端限制（403 Forbidden），可月底在 App 签到页统一领取`);
  } else if (result.state === "already-claimed") {
    parts.push(`阿里云盘签到完成（本月累计 ${result.signInCount} 天），今日无待领奖励`);
  } else {
    parts.push(`阿里云盘签到并领奖成功（本月累计 ${result.signInCount} 天）`);
    if (result.rewards.length) parts.push("奖励：" + result.rewards.join("、"));
  }
  if (result.tokenRotated) parts.push("提示：服务端返回了新 refresh_token，若后续失效请及时更新");
  return parts.join("；");
}

const USAGE = "用法：node scripts/alipan-checkin.cjs [--check] [--claim-all] [--env 变量名] [--json]";

module.exports = { checkin, validateRefreshToken, parseCliArgs, formatSummaryLine };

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
        refreshToken: process.env[options.envName],
        checkOnly: options.checkOnly,
        claimAll: options.claimAll,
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
